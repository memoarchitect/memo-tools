// ─── sysml-toolkit (Rust / @sysml/wasm) as a validator ───────────────────────
//
// `toolchain.validator: sysml-toolkit` checks the project in-process using
// Open-MBEE/sysml-toolkit's Rust WebAssembly runtime (`@sysml/wasm`). The OMG
// standard library is loaded once from the package's bundled prepared snapshot,
// and project library roots are compiled once into an immutable
// `PreparedLibrary` keyed by content hash.
// ─────────────────────────────────────────────────────────────────────────────

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type { MEMOConfig } from '../../model/config.js';
import { findSysmlFiles } from '../../model/sysml-files.js';
import type { Diagnostic, DiagnosticSeverity } from '../diagnostic.js';
import { providerSettings } from '../effective.js';
import type {
    Availability,
    ProviderContext,
    ProviderRunResult,
    ToolchainSchemaLeaf,
    ValidatorDescriptor,
} from '../registry.js';
import {
    SYSML_TOOLKIT_DISPLAY_NAME,
    SYSML_TOOLKIT_ENV,
    SYSML_TOOLKIT_NPM_PACKAGE,
    SYSML_TOOLKIT_PROVIDER_ID,
} from './sysml-toolkit-names.js';

export { SYSML_TOOLKIT_PROVIDER_ID };

export interface SysmlToolkitConfig {
    wasm?: string;
}

const SETTINGS_SCHEMA: readonly ToolchainSchemaLeaf[] = [
    {
        path: `${SYSML_TOOLKIT_PROVIDER_ID}.wasm`,
        type: 'string',
        scope: 'user',
        advanced: true,
        description: `Directory or module path of \`${SYSML_TOOLKIT_NPM_PACKAGE}\` (containing \`sysmlv2.js\`, \`sysmlv2_bg.wasm\`, and \`stdlib/\`). Defaults to \`$${SYSML_TOOLKIT_ENV.wasm}\` or the installed package.`,
    },
];

function settings(config: MEMOConfig): SysmlToolkitConfig {
    return providerSettings<SysmlToolkitConfig>(config, SYSML_TOOLKIT_PROVIDER_ID) ?? {};
}

export function sysmlToolkitSettingsKey(config: MEMOConfig): string {
    return JSON.stringify({ wasm: wasmSetting(config) ?? null });
}

function wasmSetting(config: MEMOConfig): string | undefined {
    return settings(config).wasm ?? process.env[SYSML_TOOLKIT_ENV.wasm];
}

/** Resolve the `@sysml/wasm` package directory containing `sysmlv2.js` and `sysmlv2_bg.wasm`. */
export function resolveSysmlToolkitWasmDir(config: MEMOConfig): string | undefined {
    const explicit = wasmSetting(config);
    if (explicit) {
        const abs = resolve(explicit);
        if (!existsSync(abs)) return undefined;
        const dir = statSync(abs).isDirectory() ? abs : dirname(abs);
        return existsSync(join(dir, 'sysmlv2.js')) && existsSync(join(dir, 'sysmlv2_bg.wasm')) ? dir : undefined;
    }
    try {
        const req = createRequire(import.meta.url);
        const pkgJson = req.resolve(`${SYSML_TOOLKIT_NPM_PACKAGE}/package.json`);
        const dir = dirname(pkgJson);
        if (existsSync(join(dir, 'sysmlv2.js')) && existsSync(join(dir, 'sysmlv2_bg.wasm'))) return dir;
    } catch {
        // Package not installed in node_modules.
    }
    return undefined;
}

function readPackageVersion(wasmDir: string): string | undefined {
    try {
        const pkg = JSON.parse(readFileSync(join(wasmDir, 'package.json'), 'utf8')) as { version?: string };
        return typeof pkg.version === 'string' ? pkg.version : undefined;
    } catch {
        return undefined;
    }
}

export interface WasmPreparedLibrary {
    free(): void;
}

export interface WasmSettledOutcomes {
    free?(): void;
}

export interface WasmSession {
    check(): string;
    toCompactJson(): string;
    rows(idsJson: string, fieldsJson: string): string;
    settledOutcomes(): WasmSettledOutcomes | undefined;
    free(): void;
}

export interface SysmlToolkitRuntime {
    version?: string;
    wasmDir: string;
    PreparedLibrary: {
        new (sourcesJson: string, snapshot?: Uint8Array | null): WasmPreparedLibrary;
        fromSnapshot(snapshot: Uint8Array, sourcesJson: string, recording?: Uint8Array | null, keepHostParts?: boolean | null): WasmPreparedLibrary;
    };
    Session: {
        fromSourcesWithPreparedLibrary(sourcesJson: string, library: WasmPreparedLibrary): WasmSession;
        fromSourcesSettled(sourcesJson: string, library: WasmPreparedLibrary, settled: WasmSettledOutcomes): WasmSession;
    };
    omgLib: WasmPreparedLibrary;
    omgUnits: readonly { name: string; text: string }[];
}

const loadedRuntimes = new Map<string, Promise<SysmlToolkitRuntime>>();

/** Load and initialize `@sysml/wasm` once per package directory, including the bundled OMG stdlib snapshot. */
export async function loadSysmlToolkitRuntime(config: MEMOConfig): Promise<SysmlToolkitRuntime> {
    const wasmDir = resolveSysmlToolkitWasmDir(config);
    if (!wasmDir) {
        throw new Error(
            `${SYSML_TOOLKIT_DISPLAY_NAME} WebAssembly runtime (${SYSML_TOOLKIT_NPM_PACKAGE}) was not found. `
            + `Install ${SYSML_TOOLKIT_NPM_PACKAGE}, set $${SYSML_TOOLKIT_ENV.wasm}, or set toolchain.${SYSML_TOOLKIT_PROVIDER_ID}.wasm.`,
        );
    }
    let pending = loadedRuntimes.get(wasmDir);
    if (!pending) {
        pending = (async () => {
            const mod = await import(pathToFileURL(join(wasmDir, 'sysmlv2.js')).href) as {
                initSync?: (arg: { module: Uint8Array }) => void;
                default?: (bytes: Uint8Array) => Promise<void>;
                PreparedLibrary: SysmlToolkitRuntime['PreparedLibrary'];
                Session: SysmlToolkitRuntime['Session'];
            };
            const wasmBytes = readFileSync(join(wasmDir, 'sysmlv2_bg.wasm'));
            if (typeof mod.initSync === 'function') {
                mod.initSync({ module: wasmBytes });
            } else if (typeof mod.default === 'function') {
                await mod.default(wasmBytes);
            }
            const stdlibDir = join(wasmDir, 'stdlib');
            const stdlibText = gunzipSync(readFileSync(join(stdlibDir, 'sysml-library.json.gz'))).toString('utf8');
            const stdlibPrepared = gunzipSync(readFileSync(join(stdlibDir, 'sysml-library.prepared.gz')));
            const stdlibRecording = gunzipSync(readFileSync(join(stdlibDir, 'sysml-library.libcache.gz')));
            const omgLib = mod.PreparedLibrary.fromSnapshot(stdlibPrepared, stdlibText, stdlibRecording, false);
            const omgUnits = JSON.parse(stdlibText) as { name: string; text: string }[];
            return {
                version: readPackageVersion(wasmDir),
                wasmDir,
                PreparedLibrary: mod.PreparedLibrary,
                Session: mod.Session,
                omgLib,
                omgUnits,
            };
        })();
        loadedRuntimes.set(wasmDir, pending);
        pending.catch(() => {
            if (loadedRuntimes.get(wasmDir) === pending) loadedRuntimes.delete(wasmDir);
        });
    }
    return pending;
}

const preparedLibraries = new Map<string, WasmPreparedLibrary>();

export function sysmlToolkitLibraryKey(config: MEMOConfig, libraryFiles: readonly string[]): string {
    const hash = createHash('sha256');
    hash.update(`${SYSML_TOOLKIT_PROVIDER_ID}-library\0${sysmlToolkitSettingsKey(config)}\0`);
    for (const file of [...new Set(libraryFiles)].sort()) {
        hash.update(`\0${file}\0`);
        hash.update(readFileSync(file));
    }
    return hash.digest('hex');
}

/** Build or reuse an immutable `PreparedLibrary` holding the OMG stdlib plus the given MEMO library files. */
export function getPreparedLibrary(
    runtime: SysmlToolkitRuntime,
    libraryKey: string,
    libraryFiles: readonly string[],
): WasmPreparedLibrary {
    if (libraryFiles.length === 0) return runtime.omgLib;
    let prepared = preparedLibraries.get(libraryKey);
    if (!prepared) {
        const memoUnits = libraryFiles.map(file => ({ name: file, text: readFileSync(file, 'utf8') }));
        const combinedJson = JSON.stringify([...runtime.omgUnits, ...memoUnits]);
        prepared = new runtime.PreparedLibrary(combinedJson, null);
        // Keep the cache bounded to the two most recent library sets.
        if (preparedLibraries.size >= 2) {
            const oldestKey = preparedLibraries.keys().next().value;
            if (oldestKey !== undefined) {
                preparedLibraries.get(oldestKey)?.free();
                preparedLibraries.delete(oldestKey);
            }
        }
        preparedLibraries.set(libraryKey, prepared);
    }
    return prepared;
}

export interface ToolkitFinding {
    severity?: string;
    stage?: string;
    code?: string;
    message?: string;
    unit?: string | number;
    file?: string;
    line?: number;
    column?: number;
    col?: number;
}

function severityOf(raw: string | undefined): DiagnosticSeverity {
    switch ((raw ?? '').toLowerCase()) {
        case 'error': return 'error';
        case 'warn':
        case 'warning': return 'warning';
        default: return 'info';
    }
}

/** Convert a `sysml-toolkit` JSON finding into a MEMO `Diagnostic`. */
export function toToolkitDiagnostic(
    finding: ToolkitFinding,
    unitFiles: readonly string[],
    libraryUnitCount: number,
    version?: string,
): Diagnostic {
    let file = finding.file;
    if (!file && typeof finding.unit === 'string') {
        file = finding.unit;
    } else if (!file && typeof finding.unit === 'number') {
        const idx = finding.unit - libraryUnitCount;
        if (idx >= 0 && idx < unitFiles.length) file = unitFiles[idx];
    }
    const line = typeof finding.line === 'number' && finding.line > 0 ? finding.line : undefined;
    const col = typeof (finding.column ?? finding.col) === 'number' && (finding.column ?? finding.col)! > 0
        ? (finding.column ?? finding.col)
        : 1;
    const code = finding.code ?? (finding.stage ? `${finding.stage}` : undefined);
    return {
        domain: 'sysml',
        provider: SYSML_TOOLKIT_PROVIDER_ID,
        providerVersion: version,
        severity: severityOf(finding.severity),
        message: finding.message ?? 'sysml-toolkit diagnostic',
        ...(file ? { file } : {}),
        ...(line !== undefined ? { range: { start: { line, column: col! } } } : {}),
        ...(code ? { code } : {}),
    };
}

/** Parse findings from `session.check()` JSON output. */
export function parseToolkitCheckFindings(
    rawJson: string,
    unitFiles: readonly string[],
    libraryUnitCount: number,
    version?: string,
): Diagnostic[] {
    const parsed = JSON.parse(rawJson) as { findings?: ToolkitFinding[] } | ToolkitFinding[];
    const list = Array.isArray(parsed) ? parsed : (parsed.findings ?? []);
    return list.map(item => toToolkitDiagnostic(item, unitFiles, libraryUnitCount, version));
}

export function probeSysmlToolkit(config: MEMOConfig): Availability {
    const wasmDir = resolveSysmlToolkitWasmDir(config);
    if (!wasmDir) {
        return {
            available: false,
            transport: 'in-process',
            detail: `${SYSML_TOOLKIT_NPM_PACKAGE} not found (install ${SYSML_TOOLKIT_NPM_PACKAGE}, set $${SYSML_TOOLKIT_ENV.wasm}, or set toolchain.${SYSML_TOOLKIT_PROVIDER_ID}.wasm)`,
        };
    }
    return {
        available: true,
        transport: 'in-process',
        version: readPackageVersion(wasmDir),
        detail: `${SYSML_TOOLKIT_DISPLAY_NAME} (${wasmDir})`,
    };
}

export const sysmlToolkitValidatorDescriptor: ValidatorDescriptor = {
    id: SYSML_TOOLKIT_PROVIDER_ID,
    label: SYSML_TOOLKIT_DISPLAY_NAME,
    role: 'validator',
    capabilities: ['check'],
    settingsSchema: SETTINGS_SCHEMA,
    probe(context: ProviderContext): Availability {
        return probeSysmlToolkit(context.config);
    },
    create(context: ProviderContext) {
        return {
            id: SYSML_TOOLKIT_PROVIDER_ID,
            role: 'validator' as const,
            transport: 'in-process' as const,
            invocation: () => undefined,
            async run(): Promise<ProviderRunResult> {
                const runtime = await loadSysmlToolkitRuntime(context.config);
                const libraryFiles = [...new Set((context.includeDirs ?? []).flatMap(dir => findSysmlFiles(dir)).map(f => resolve(f)))];
                const librarySet = new Set(libraryFiles);
                const projectFiles = (context.files && context.files.length > 0
                    ? context.files.map(file => resolve(context.projectDir, file))
                    : findSysmlFiles(context.projectDir).map(file => resolve(file))
                ).filter(file => !librarySet.has(file));

                const libraryKey = sysmlToolkitLibraryKey(context.config, libraryFiles);
                const prepared = getPreparedLibrary(runtime, libraryKey, libraryFiles);
                const projectUnits = projectFiles.map(file => ({ name: file, text: readFileSync(file, 'utf8') }));
                const session = runtime.Session.fromSourcesWithPreparedLibrary(JSON.stringify(projectUnits), prepared);
                try {
                    const libUnitCount = runtime.omgUnits.length + libraryFiles.length;
                    const diagnostics = parseToolkitCheckFindings(session.check(), projectFiles, libUnitCount, runtime.version);
                    const accepted = !diagnostics.some(d => d.severity === 'error');
                    return {
                        provider: SYSML_TOOLKIT_PROVIDER_ID,
                        providerVersion: runtime.version,
                        transport: 'in-process',
                        accepted,
                        diagnostics,
                    };
                } finally {
                    session.free();
                }
            },
        };
    },
};
