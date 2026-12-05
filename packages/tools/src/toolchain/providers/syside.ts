// ─── Adapter: Syside CLI ─────────────────────────────────────────────────────
//
// Two editions, one adapter. SysIDE Pro (`syside`) is the licensed CLI that
// ships with SysIDE's Python API, so it also lowers (`syside-lowering.ts`).
// SysIDE Free (`syside-free`) is the executable the free Syside Editor installs
// (on macOS, `/Applications/Syside.app`): the same `check`, no Python API, so
// the model is built by the edition's `lowering` (OpenSysML).
//
// The best validator available today: full semantic validation, 151 stable
// rule codes, absolute paths and full ranges. It cannot emit IR (`syside` 0.10 and 1.0
// exposes only check/format/rule/viz/table), so it fills the validator role and
// nothing else — which is precisely why the validator and lowering roles are
// separate. Requiring one tool to do both would delete the only external
// provider that works.
//
// Everything Syside-specific lives here: the ID, the argument shape, the
// settings block, and the parser for its diagnostic format.
// ─────────────────────────────────────────────────────────────────────────────

import { captureToolInvocation, probeVersion, resolveExecutable, resolveProjectPath, whichExecutable } from '../process.js';
import type { Diagnostic, DiagnosticSeverity } from '../diagnostic.js';
import { MissingToolError } from '../registry.js';
import type {
    Availability,
    ProviderContext,
    ProviderRunResult,
    ToolInvocation,
    ToolchainSchemaLeaf,
    ValidatorDescriptor,
} from '../registry.js';
import { providerSettings } from '../effective.js';

import { OPENSYSML_PROVIDER_ID } from './opensysml-names.js';

/** The one place this string is written: SysIDE Pro. */
export const SYSIDE_PROVIDER_ID = 'syside';
/** SysIDE Free, the executable the free Syside Editor installs. */
export const SYSIDE_FREE_PROVIDER_ID = 'syside-free';

/** What differs between the editions; everything else is the one adapter below. */
export interface SysideEdition {
    id: string;
    label: string;
    /**
     * The executable when `toolchain.<id>.executable` is unset. None where the
     * edition has no install location of its own: `syside` on PATH may be the
     * other edition, so the setting must say.
     */
    defaultExecutable?: string;
    /** The lowering a compiler setting naming this edition pairs it with, when it cannot lower itself. */
    lowering?: string;
}

export const SYSIDE_PRO: SysideEdition = {
    id: SYSIDE_PROVIDER_ID,
    label: 'SysIDE Pro',
    defaultExecutable: 'syside',
};

/** Where the free edition's disk image installs it; elsewhere it has no fixed place. */
const FREE_APP_EXECUTABLE = '/Applications/Syside.app/Contents/MacOS/syside';

export const SYSIDE_FREE: SysideEdition = {
    id: SYSIDE_FREE_PROVIDER_ID,
    label: 'SysIDE Free',
    ...(process.platform === 'darwin' ? { defaultExecutable: FREE_APP_EXECUTABLE } : {}),
    lowering: OPENSYSML_PROVIDER_ID,
};

export interface SysideToolConfig {
    /** Executable name or path. Defaults to `syside` on PATH. */
    executable?: string;
    /** Optional syside.toml path, relative to the project directory. */
    configFile?: string;
    /** Treat Syside warnings as errors. Defaults to true. */
    warningsAsErrors?: boolean;
    /** Validation scope. Defaults to `all`. Use `none` for syntax only. */
    diagnose?: 'all' | 'external' | 'project' | 'none';
}

const DIAGNOSE_SCOPES = ['all', 'external', 'project', 'none'] as const;

function settingsSchema(edition: SysideEdition): readonly ToolchainSchemaLeaf[] {
    const id = edition.id;
    return [
        {
            path: `${id}.executable`,
            type: 'string',
            scope: 'user',
            advanced: true,
            description: edition.defaultExecutable === undefined
                ? 'Executable path. Required on this platform.'
                : `Executable name or path. Defaults to \`${edition.defaultExecutable}\`${edition.defaultExecutable.includes('/') ? '' : ' on PATH'}.`,
        },
        {
            path: `${id}.configFile`,
            type: 'string',
            description: `Path to a syside.toml, relative to the project directory.`,
        },
        {
            path: `${id}.warningsAsErrors`,
            type: 'boolean',
            description: 'Treat warnings as errors. Defaults to true.',
        },
        {
            path: `${id}.diagnose`,
            type: 'enum',
            values: DIAGNOSE_SCOPES,
            description: 'Validation scope. Defaults to all, and to project for SysIDE 1.0 and later, whose `all` also fails its own bundled standard library.',
        },
    ];
}

function settings(context: ProviderContext, edition: SysideEdition): SysideToolConfig {
    return providerSettings<SysideToolConfig>(context.config, edition.id) ?? {};
}

function command(context: ProviderContext, edition: SysideEdition): string {
    const configured = settings(context, edition).executable;
    if (configured === undefined && edition.defaultExecutable === undefined) {
        throw new MissingToolError(edition.id, 'syside',
            `${edition.label} has no install location on ${process.platform}; set toolchain.${edition.id}.executable to its path`);
    }
    return resolveExecutable(configured, edition.defaultExecutable ?? '', context.projectDir);
}

/**
 * `all` adds the diagnostics of SysIDE's bundled standard library to the
 * project's. 1.0.0 reports 22 errors and 10 warnings there (Geometry and
 * Systems Library files nobody here owns), so a clean project would fail every
 * check. `project` still diagnoses each file the project ships, including
 * namespace shadowing and reserved-keyword misuse. 0.10.x is clean under both,
 * so it keeps the stricter default.
 */
export function defaultDiagnoseScope(version: string | undefined): 'all' | 'project' {
    const major = version ? Number(version.split('.')[0]) : NaN;
    return major >= 1 ? 'project' : 'all';
}

/** `version` is the installed SysIDE's, read from the executable when not given. */
export function buildSysideInvocation(
    context: ProviderContext,
    version: string | undefined = cachedVersion(command(context, SYSIDE_PRO)),
    edition: SysideEdition = SYSIDE_PRO,
): ToolInvocation {
    const tool = settings(context, edition);
    const scope = tool.diagnose ?? defaultDiagnoseScope(version);
    const args = ['check', '--colour', 'no', '--diagnose', scope];
    if (tool.configFile) args.push('--config', resolveProjectPath(tool.configFile, context.projectDir));
    if (tool.warningsAsErrors ?? true) args.push('--warnings-as-errors');
    // Every resolvable library root is offered as an include path. Which of
    // them the model actually uses is decided by the project's imports, not by
    // this list — an include path a file never imports contributes nothing.
    for (const includeDir of [...new Set(context.includeDirs ?? [])]) args.push('--include', includeDir);
    // `syside check` takes paths, so an explicit source list is passed through
    // as the paths rather than approximated by the directory that contains
    // them. A caller that named its files gets exactly those checked — which is
    // what makes a conformance count comparable across providers.
    if (context.files && context.files.length > 0) args.push(...[...context.files].sort());
    else args.push(context.projectDir);
    return { command: command(context, edition), args, provider: edition.id };
}

/**
 * `syside --version` prints `syside 1.0.0 <commit>` (0.10 prints the same shape); the commit is noise for a
 * probe listing. Reduce to the version number when the shape is recognisable,
 * and otherwise report whatever it said rather than nothing.
 */
export function normalizeSysideVersion(raw: string | undefined): string | undefined {
    if (!raw) return undefined;
    const match = /\b(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/.exec(raw);
    return match ? match[1] : raw;
}

/**
 * Asking the tool its version is a second process spawn, and a validation run
 * already pays for one. Cache per resolved command for the life of the process.
 */
const versionCache = new Map<string, string | undefined>();

function cachedVersion(command: string): string | undefined {
    if (!versionCache.has(command)) {
        versionCache.set(command, normalizeSysideVersion(probeVersion(command)));
    }
    return versionCache.get(command);
}

/**
 * Parse Syside's diagnostic lines.
 *
 *   /abs/path/file.sysml:3:14: error (reference-error): No Type named 'X' found.
 *       3 |     part w : X;
 *         |              ^^^^
 *
 * The code in parentheses is one of the 151 published rule codes and is carried
 * through verbatim: suppression and configuration are by code, never by
 * matching message text, and a project's suppressions have to survive both a
 * Syside upgrade and an eventual engine swap.
 *
 * The caret line gives the span's width, so an end position is recoverable and
 * worth keeping — the canvas badges a range, not a point.
 */
const DIAGNOSTIC_LINE =
    /^(?<file>.+?):(?<line>\d+):(?<column>\d+):\s+(?<severity>error|warning|info|note|help)(?:\s+\((?<code>[^)]+)\))?:\s+(?<message>.*)$/;
const CARET_LINE = /^\s*\|\s*(?<carets>\^+)/;

function toSeverity(raw: string): DiagnosticSeverity {
    switch (raw) {
        case 'error': return 'error';
        case 'warning': return 'warning';
        default: return 'info';
    }
}

export function parseSysideDiagnostics(output: string, version?: string, provider: string = SYSIDE_PROVIDER_ID): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const lines = output.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
        const match = DIAGNOSTIC_LINE.exec(lines[i]);
        if (!match?.groups) continue;
        const { file, line, column, severity, code, message } = match.groups;
        const start = { line: Number(line), column: Number(column) };
        // The snippet under the message carries the span width. Look no further
        // than the next two lines so a following diagnostic is never absorbed.
        let end: { line: number; column: number } | undefined;
        for (let j = i + 1; j <= Math.min(i + 2, lines.length - 1); j += 1) {
            if (DIAGNOSTIC_LINE.test(lines[j])) break;
            const caret = CARET_LINE.exec(lines[j]);
            if (caret?.groups) {
                end = { line: start.line, column: start.column + caret.groups.carets.length };
                break;
            }
        }
        diagnostics.push({
            domain: 'sysml',
            provider,
            providerVersion: version,
            severity: toSeverity(severity),
            message,
            file,
            range: { start, end },
            code,
        });
    }
    return diagnostics;
}

function sysideValidator(edition: SysideEdition): ValidatorDescriptor {
    return {
    id: edition.id,
    role: 'validator',
    // No `emit-ir`: neither `syside` 0.10 nor 1.0 has an AST, semantic-model or IR export.
    capabilities: ['check', 'format'],
    label: edition.label,
    ...(edition.lowering ? { lowering: edition.lowering } : {}),
    settingsSchema: settingsSchema(edition),
    probe(context: ProviderContext): Availability {
        let named: string;
        try {
            named = command(context, edition);
        } catch (error) {
            return { available: false, transport: 'process', detail: error instanceof Error ? error.message : String(error) };
        }
        const executable = whichExecutable(named);
        if (!executable) {
            return {
                available: false,
                transport: 'process',
                detail: `"${command(context, edition)}" was not found on PATH.`,
            };
        }
        return {
            available: true,
            transport: 'process',
            executable,
            version: cachedVersion(executable),
        };
    },
    create(context: ProviderContext) {
        return {
            id: edition.id,
            role: 'validator' as const,
            transport: 'process' as const,
            invocation: () => buildSysideInvocation(context, cachedVersion(command(context, edition)), edition),
            async run(): Promise<ProviderRunResult> {
                const invocation = buildSysideInvocation(context, cachedVersion(command(context, edition)), edition);
                const result = captureToolInvocation(invocation, context.projectDir);
                const version = cachedVersion(invocation.command);
                const diagnostics = parseSysideDiagnostics(`${result.stdout}\n${result.stderr}`, version, edition.id);
                // A non-zero exit that parsed into nothing is a refusal we do
                // not understand — a licence check, an unreadable path. Report
                // it rather than record a rejection with no stated reason.
                if (result.status !== 0 && diagnostics.length === 0) {
                    const detail = `${result.stderr}\n${result.stdout}`.trim();
                    diagnostics.push({
                        domain: 'sysml',
                        provider: edition.id,
                        providerVersion: version,
                        severity: 'error',
                        message:
                            `${edition.id} exited with status ${result.status ?? 'unknown'} `
                            + `and reported no diagnostics.${detail ? ` Output: ${detail}` : ''}`,
                    });
                }
                return {
                    provider: edition.id,
                    providerVersion: version,
                    transport: 'process',
                    accepted: result.status === 0,
                    diagnostics,
                    exitCode: result.status ?? undefined,
                };
            },
        };
    },
};
}

export const sysideValidatorDescriptor: ValidatorDescriptor = sysideValidator(SYSIDE_PRO);
export const sysideFreeValidatorDescriptor: ValidatorDescriptor = sysideValidator(SYSIDE_FREE);
