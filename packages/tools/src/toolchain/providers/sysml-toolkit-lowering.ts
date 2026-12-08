// ─── sysml-toolkit (Rust / @sysml/wasm) as a stage 1 compiler ────────────────
//
// The lowering half of `toolchain.compiler: sysml-toolkit`. Runs in-process
// via Open-MBEE/sysml-toolkit's Rust WebAssembly runtime (`@sysml/wasm`):
//   1. Loads the bundled OMG standard library once from its prepared snapshot.
//   2. Compiles the project's library roots once into an immutable
//      `PreparedLibrary` and caches their `memo-stage1/1` export per library
//      content hash.
//   3. Compiles only the project documents over that frozen `PreparedLibrary`
//      (reusing `settledOutcomes` across edits), validates them via `check()`,
//      and converts `toCompactJson()` + `rows(...)` into `memo-stage1/1` for
//      Stage 2 (`stage2FromHandoff`).
//
// Two small representation normalizations live here (none in Stage 2):
//   - Prefix metadata on a `Dependency` (`#refinement dependency a to b;`) is
//     emitted under an `OwningMembership` rather than an `Annotation`; this
//     adapter normalizes that membership's `@type` to `Annotation`.
//   - A `VariantMembership` referencing an existing usage (`variant x;`) emits
//     a `ReferenceUsage` with `declaredName` and no `ReferenceSubsetting`; this
//     adapter resolves the target in the enclosing namespace and attaches the
//     standard `ReferenceSubsetting`.
// ─────────────────────────────────────────────────────────────────────────────

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { MEMOConfig } from '../../model/config.js';
import { discoverProjectSources } from '../../model/native-project.js';
import { modelToDTO } from '../../model/semantic.js';
import { findSysmlFiles } from '../../model/sysml-files.js';
import { SYSML_IR_VERSION } from '../../model/sysml-ir.js';
import { ApiModel, STAGE1_FORMAT, type ApiElement, type ApiIndexEntry, type Stage1Output } from '../../stage2/api-model.js';
import { stage2FromHandoff } from '../../stage2/stage2-from-handoff.js';
import type { Diagnostic } from '../diagnostic.js';
import { SYSMLC_IR_VERSION } from '../protocol.js';
import type {
    Availability,
    CompileModelOptions,
    CompileModelResult,
    LoweringDescriptor,
    LoweringRunResult,
    ProviderContext,
} from '../registry.js';
import {
    SYSML_TOOLKIT_PROVIDER_ID,
    getPreparedLibrary,
    loadSysmlToolkitRuntime,
    parseToolkitCheckFindings,
    probeSysmlToolkit,
    sysmlToolkitLibraryKey,
    sysmlToolkitSettingsKey,
    type SysmlToolkitRuntime,
    type WasmSession,
    type WasmSettledOutcomes,
} from './sysml-toolkit.js';

export type SysmlToolkitCompileResult = CompileModelResult;

interface ToolkitRow {
    qualifiedName?: string | null;
    declarationSite?: { start?: number; end?: number; unit?: number } | null;
    memberExtent?: { start?: number; end?: number; unit?: number } | null;
}

interface DocumentPlace {
    file: string;
    role: 'project' | 'library';
    root: string;
}

interface CachedLibraryExport {
    documents: NonNullable<Stage1Output['documents']>;
    index: Record<string, ApiIndexEntry>;
}

interface WarmSessionState {
    libraryKey: string;
    settled?: WasmSettledOutcomes;
}

const libraryExports = new Map<string, CachedLibraryExport>();
const warmSessions = new Map<string, WarmSessionState>();

const STORED_HANDOFF = `${SYSML_TOOLKIT_PROVIDER_ID}.stage1.json.gz`;
const STORED_KEY = `${SYSML_TOOLKIT_PROVIDER_ID}.json.key`;

function refId(value: unknown): string | undefined {
    return typeof value === 'object' && value !== null && typeof (value as { '@id'?: unknown })['@id'] === 'string'
        ? (value as { '@id': string })['@id']
        : undefined;
}

function refIds(value: unknown): string[] {
    if (Array.isArray(value)) return value.map(refId).filter((id): id is string => id !== undefined);
    const one = refId(value);
    return one !== undefined ? [one] : [];
}

function lineStartsOf(bytes: Buffer): number[] {
    const starts = [0];
    for (let i = 0; i < bytes.length; i++) if (bytes[i] === 0x0a) starts.push(i + 1);
    return starts;
}

function lineAndColumnOf(lineStarts: readonly number[], byteOffset: number): { line: number; column: number } {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (lineStarts[mid] <= byteOffset) lo = mid; else hi = mid - 1;
    }
    return { line: lo + 1, column: byteOffset - lineStarts[lo] + 1 };
}

/**
 * Normalize two `sysml-toolkit` compact-JSON shapes to match standard OMG
 * metaclasses expected by Stage 2:
 *  1. `Dependency` -> `OwningMembership` -> `MetadataUsage` becomes `Annotation`.
 *  2. `VariantMembership` -> `ReferenceUsage` with `declaredName` and no
 *     `ReferenceSubsetting` gains a synthetic `ReferenceSubsetting` pointing to
 *     the referenced sibling/member in the enclosing namespace.
 */
function normalizeToolkitElements(
    elements: ApiElement[],
    rows: readonly (ToolkitRow | null)[],
    qualifiedToId: ReadonlyMap<string, string>,
): void {
    const byId = new Map<string, ApiElement>();
    const rowById = new Map<string, ToolkitRow | null>();
    for (let i = 0; i < elements.length; i++) {
        byId.set(elements[i]['@id'], elements[i]);
        rowById.set(elements[i]['@id'], rows[i] ?? null);
    }

    const extra: ApiElement[] = [];

    for (const element of elements) {
        if (element['@type'] === 'Dependency') {
            for (const relId of refIds(element.ownedRelationship)) {
                const rel = byId.get(relId);
                if (!rel || rel['@type'] !== 'OwningMembership') continue;
                const kids = refIds(rel.ownedRelatedElement).map(id => byId.get(id)).filter((e): e is ApiElement => e !== undefined);
                if (kids.length > 0 && kids.every(k => k['@type'] === 'MetadataUsage')) {
                    rel['@type'] = 'Annotation';
                }
            }
        } else if (element['@type'] === 'VariantMembership') {
            const variantId = refIds(element.ownedRelatedElement)[0];
            const variant = variantId ? byId.get(variantId) : undefined;
            if (!variant || variant['@type'] !== 'ReferenceUsage' || typeof variant.declaredName !== 'string') continue;
            const hasSubsetting = refIds(variant.ownedRelationship).some(id => byId.get(id)?.['@type'] === 'ReferenceSubsetting');
            if (hasSubsetting) continue;

            // Resolve `variant <name>;` against the enclosing namespace chain.
            const ownerRel = refId(element.owningRelatedElement);
            const ownerQn = ownerRel ? rowById.get(ownerRel)?.qualifiedName : undefined;
            let targetId: string | undefined;
            if (typeof ownerQn === 'string') {
                let scope = ownerQn;
                while (scope.includes('::')) {
                    scope = scope.slice(0, scope.lastIndexOf('::'));
                    const candidate = qualifiedToId.get(`${scope}::${variant.declaredName}`);
                    if (candidate && candidate !== variant['@id']) {
                        targetId = candidate;
                        break;
                    }
                }
            }
            if (!targetId) targetId = qualifiedToId.get(variant.declaredName);
            if (!targetId) continue;

            const subId = `${variant['@id']}#variant-ref`;
            const subsetting: ApiElement = {
                '@type': 'ReferenceSubsetting',
                '@id': subId,
                elementId: subId,
                owningRelatedElement: { '@id': variant['@id'] },
                referencingFeature: { '@id': variant['@id'] },
                referencedFeature: { '@id': targetId },
                general: { '@id': targetId },
                specific: { '@id': variant['@id'] },
            };
            const existing = Array.isArray(variant.ownedRelationship) ? [...(variant.ownedRelationship as unknown[])] : [];
            existing.push({ '@id': subId });
            variant.ownedRelationship = existing;
            extra.push(subsetting);
        }
    }

    for (const synthetic of extra) {
        elements.push(synthetic);
    }
}

function placeOf(filePath: string, projectDir: string, libraryRoots: readonly string[]): DocumentPlace {
    const abs = resolve(filePath);
    const root = libraryRoots.find(dir => abs === dir || abs.startsWith(dir + sep));
    return root
        ? { file: relative(root, abs), role: 'library', root }
        : { file: relative(projectDir, abs), role: 'project', root: projectDir };
}

function buildDocumentsAndIndex(
    elements: ApiElement[],
    rows: readonly (ToolkitRow | null)[],
    unitFiles: readonly string[],
    projectDir: string,
    libraryRoots: readonly string[],
    allQualifiedToId: ReadonlyMap<string, string>,
): { documents: NonNullable<Stage1Output['documents']>; index: Record<string, ApiIndexEntry> } {
    normalizeToolkitElements(elements, rows, allQualifiedToId);

    // Build ownership map to map every element to its source file.
    const ownerOf = new Map<string, string>();
    for (const element of elements) {
        const id = element['@id'];
        for (const childId of refIds(element.ownedRelationship)) ownerOf.set(childId, id);
        for (const childId of refIds(element.ownedRelatedElement)) ownerOf.set(childId, id);
        const parentRel = refId(element.owningRelationship);
        if (parentRel) ownerOf.set(id, parentRel);
        const parentElem = refId(element.owningRelatedElement);
        if (parentElem) ownerOf.set(id, parentElem);
    }

    const rootNamespaces = elements.filter(e => e['@type'] === 'Namespace' && !refId(e.owningRelationship));
    const docOf = new Map<string, string | undefined>();
    for (let i = 0; i < rootNamespaces.length && i < unitFiles.length; i++) {
        docOf.set(rootNamespaces[i]['@id'], unitFiles[i]);
    }

    const findDoc = (id: string): string | undefined => {
        if (docOf.has(id)) return docOf.get(id);
        const trail: string[] = [];
        let cur: string | undefined = id;
        while (cur && !docOf.has(cur)) {
            trail.push(cur);
            cur = ownerOf.get(cur);
        }
        const found = cur ? docOf.get(cur) : undefined;
        for (const step of trail) docOf.set(step, found);
        return found;
    };

    const lineStartsCache = new Map<string, number[]>();
    const lineStartsFor = (filePath: string): number[] | undefined => {
        let starts = lineStartsCache.get(filePath);
        if (!starts && existsSync(filePath)) {
            starts = lineStartsOf(readFileSync(filePath));
            lineStartsCache.set(filePath, starts);
        }
        return starts;
    };

    const grouped = new Map<string, { place: DocumentPlace; absPath: string; elements: ApiElement[] }>();
    const index: Record<string, ApiIndexEntry> = {};

    for (let i = 0; i < elements.length; i++) {
        const element = elements[i];
        const row = i < rows.length ? rows[i] : null;
        const absPath = findDoc(element['@id']) ?? unitFiles[0];
        if (!absPath) continue;
        const place = placeOf(absPath, projectDir, libraryRoots);
        const groupKey = `${place.role}\0${place.root}\0${place.file}`;
        let group = grouped.get(groupKey);
        if (!group) {
            group = { place, absPath, elements: [] };
            grouped.set(groupKey, group);
        }
        group.elements.push(element);

        const entry: ApiIndexEntry = { file: place.file, role: place.role, root: place.root };
        if (typeof row?.qualifiedName === 'string') entry.qualifiedName = row.qualifiedName;
        const span = row?.memberExtent ?? row?.declarationSite;
        if (span && typeof span.start === 'number' && typeof span.end === 'number' && span.end >= span.start) {
            entry.startByte = span.start;
            entry.endByte = span.end;
            const starts = lineStartsFor(absPath);
            if (starts) {
                const pos = lineAndColumnOf(starts, span.start);
                entry.line = pos.line;
                entry.column = pos.column;
            }
        }
        index[element['@id']] = entry;
    }

    const documents = [...grouped.values()].map(g => ({
        file: g.place.file,
        role: g.place.role,
        root: g.place.root,
        elements: g.elements,
    }));
    return { documents, index };
}

function getOrExportLibraries(
    runtime: SysmlToolkitRuntime,
    libraryKey: string,
    libraryFiles: readonly string[],
    projectDir: string,
    libraryRoots: readonly string[],
): CachedLibraryExport {
    if (libraryFiles.length === 0) return { documents: [], index: {} };
    let cached = libraryExports.get(libraryKey);
    if (cached) return cached;

    const memoUnits = libraryFiles.map(file => ({ name: file, text: readFileSync(file, 'utf8') }));
    const session = runtime.Session.fromSourcesWithPreparedLibrary(JSON.stringify(memoUnits), runtime.omgLib);
    try {
        const elements = JSON.parse(session.toCompactJson()) as ApiElement[];
        const ids = elements.map(e => e['@id']);
        const rows = JSON.parse(
            session.rows(JSON.stringify(ids), JSON.stringify(['qualifiedName', 'declarationSite', 'memberExtent'])),
        ) as (ToolkitRow | null)[];
        const qnMap = new Map<string, string>();
        for (let i = 0; i < elements.length; i++) {
            const qn = rows[i]?.qualifiedName;
            if (typeof qn === 'string' && !qnMap.has(qn)) qnMap.set(qn, elements[i]['@id']);
        }
        cached = buildDocumentsAndIndex(elements, rows, libraryFiles, projectDir, libraryRoots, qnMap);
        if (libraryExports.size >= 2) {
            const oldest = libraryExports.keys().next().value;
            if (oldest !== undefined) libraryExports.delete(oldest);
        }
        libraryExports.set(libraryKey, cached);
        return cached;
    } finally {
        session.free();
    }
}

function resolveExternalReferences(
    session: WasmSession,
    documents: readonly { elements: ApiElement[] }[],
    index: Record<string, ApiIndexEntry>,
): void {
    const missing = new Set<string>();
    const walk = (value: unknown): void => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) {
            for (const item of value) walk(item);
            return;
        }
        const record = value as Record<string, unknown>;
        if (typeof record['@id'] === 'string' && Object.keys(record).length === 1) {
            if (!index[record['@id']]) missing.add(record['@id']);
            return;
        }
        for (const key in record) walk(record[key]);
    };
    for (const doc of documents) {
        for (const elem of doc.elements) walk(elem);
    }
    if (missing.size === 0) return;
    const ids = [...missing];
    const rows = JSON.parse(session.rows(JSON.stringify(ids), JSON.stringify(['qualifiedName']))) as (ToolkitRow | null)[];
    for (let i = 0; i < ids.length; i++) {
        const qn = rows[i]?.qualifiedName;
        if (typeof qn === 'string') index[ids[i]] = { role: 'standard', qualifiedName: qn };
    }
}

function inputCacheKey(config: MEMOConfig, files: readonly string[]): string {
    const hash = createHash('sha256');
    hash.update(`${SYSML_TOOLKIT_PROVIDER_ID}\0${sysmlToolkitSettingsKey(config)}\0`);
    for (const file of [...new Set(files)].sort()) {
        hash.update(`\0${file}\0`);
        if (existsSync(file)) hash.update(readFileSync(file));
    }
    return hash.digest('hex');
}

interface StoredStage1 {
    handoff: Stage1Output;
    diagnostics: Diagnostic[];
}

function readCachedStage1(cacheDir: string, key: string): StoredStage1 | undefined {
    const keyFile = join(cacheDir, STORED_KEY);
    const dataFile = join(cacheDir, STORED_HANDOFF);
    if (!existsSync(keyFile) || !existsSync(dataFile)) return undefined;
    try {
        if (readFileSync(keyFile, 'utf8').trim() !== key) return undefined;
        return JSON.parse(gunzipSync(readFileSync(dataFile)).toString('utf8')) as StoredStage1;
    } catch {
        return undefined;
    }
}

function writeCachedStage1(cacheDir: string, key: string, stored: StoredStage1): void {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(cacheDir, STORED_HANDOFF), gzipSync(Buffer.from(JSON.stringify(stored), 'utf8'), { level: 1 }));
    writeFileSync(join(cacheDir, STORED_KEY), `${key}\n`, 'utf8');
}

/**
 * Compile a MEMO project using `sysml-toolkit` (`@sysml/wasm`) as Stage 1 and
 * build the MEMO semantic model via Stage 2 (`stage2FromHandoff`).
 */
export async function compileWithSysmlToolkit(options: CompileModelOptions): Promise<SysmlToolkitCompileResult> {
    const projectDir = resolve(options.projectDir);
    const libraryRoots = options.libraryDirs.map(dir => resolve(dir));
    const libraryFiles = [...new Set(libraryRoots.flatMap(dir => findSysmlFiles(dir)).map(file => resolve(file)))];
    const librarySet = new Set(libraryFiles);
    const ownFiles = [...options.projectFiles]
        .map(file => resolve(projectDir, file))
        .filter(file => !librarySet.has(file))
        .sort();
    const allFiles = [...new Set([...libraryFiles, ...ownFiles])];

    const key = options.cacheDir ? inputCacheKey(options.config, allFiles) : undefined;
    if (options.cacheDir && key && !options.force) {
        const cached = readCachedStage1(options.cacheDir, key);
        if (cached) {
            if (!cached.handoff.clean) {
                return {
                    accepted: false,
                    diagnostics: cached.diagnostics,
                    providerVersion: cached.handoff.providerVersion,
                    cached: true,
                };
            }
            const api = new ApiModel(cached.handoff);
            const built = stage2FromHandoff(api, {
                config: options.config,
                projectDir,
                projectFiles: options.projectFiles,
                resolveProject: options.resolveProject,
                provenance: options.provenance,
                registries: options.registries,
                filePackages: options.filePackages,
            });
            return {
                accepted: true,
                diagnostics: cached.diagnostics,
                providerVersion: cached.handoff.providerVersion,
                model: built.model,
                api,
                registries: built.registries,
                resolution: built.resolution,
                cached: true,
            };
        }
    }

    const runtime = await loadSysmlToolkitRuntime(options.config);
    const libraryKey = sysmlToolkitLibraryKey(options.config, libraryFiles);
    const prepared = getPreparedLibrary(runtime, libraryKey, libraryFiles);
    const libExport = getOrExportLibraries(runtime, libraryKey, libraryFiles, projectDir, libraryRoots);

    const projectUnits = ownFiles.map(file => ({ name: file, text: readFileSync(file, 'utf8') }));
    const sessionKey = `${sysmlToolkitSettingsKey(options.config)}\0${projectDir}`;
    const prevWarm = warmSessions.get(sessionKey);

    let session: WasmSession;
    try {
        session = prevWarm && prevWarm.libraryKey === libraryKey && prevWarm.settled
            ? runtime.Session.fromSourcesSettled(JSON.stringify(projectUnits), prepared, prevWarm.settled)
            : runtime.Session.fromSourcesWithPreparedLibrary(JSON.stringify(projectUnits), prepared);
    } catch (error) {
        const diagnostics: Diagnostic[] = [{
            domain: 'sysml',
            provider: SYSML_TOOLKIT_PROVIDER_ID,
            providerVersion: runtime.version,
            severity: 'error',
            message: error instanceof Error ? error.message : String(error),
        }];
        return { accepted: false, diagnostics, providerVersion: runtime.version, cached: false };
    }

    try {
        const libUnitCount = runtime.omgUnits.length + libraryFiles.length;
        const diagnostics = parseToolkitCheckFindings(session.check(), ownFiles, libUnitCount, runtime.version);
        if (diagnostics.some(d => d.severity === 'error')) {
            const failedHandoff: Stage1Output = {
                format: STAGE1_FORMAT,
                provider: SYSML_TOOLKIT_PROVIDER_ID,
                providerVersion: runtime.version,
                clean: false,
            };
            if (options.cacheDir && key) writeCachedStage1(options.cacheDir, key, { handoff: failedHandoff, diagnostics });
            return { accepted: false, diagnostics, providerVersion: runtime.version, cached: false };
        }

        const projElements = JSON.parse(session.toCompactJson()) as ApiElement[];
        const projIds = projElements.map(e => e['@id']);
        const projRows = projIds.length > 0
            ? JSON.parse(session.rows(JSON.stringify(projIds), JSON.stringify(['qualifiedName', 'declarationSite', 'memberExtent']))) as (ToolkitRow | null)[]
            : [];

        const qnMap = new Map<string, string>();
        for (const [id, entry] of Object.entries(libExport.index)) {
            if (entry.qualifiedName && !qnMap.has(entry.qualifiedName)) qnMap.set(entry.qualifiedName, id);
        }
        for (let i = 0; i < projElements.length; i++) {
            const qn = projRows[i]?.qualifiedName;
            if (typeof qn === 'string' && !qnMap.has(qn)) qnMap.set(qn, projElements[i]['@id']);
        }

        const projExport = buildDocumentsAndIndex(projElements, projRows, ownFiles, projectDir, libraryRoots, qnMap);
        const documents = [...libExport.documents, ...projExport.documents];
        const index: Record<string, ApiIndexEntry> = { ...libExport.index, ...projExport.index };
        resolveExternalReferences(session, documents, index);

        // Retain settledOutcomes for fast warm edits.
        const nextSettled = session.settledOutcomes();
        if (nextSettled) {
            prevWarm?.settled?.free?.();
            warmSessions.set(sessionKey, { libraryKey, settled: nextSettled });
        }

        const handoff: Stage1Output = {
            format: STAGE1_FORMAT,
            provider: SYSML_TOOLKIT_PROVIDER_ID,
            providerVersion: runtime.version,
            clean: true,
            documents,
            index,
        };
        if (options.cacheDir && key) writeCachedStage1(options.cacheDir, key, { handoff, diagnostics });

        const api = new ApiModel(handoff);
        const built = stage2FromHandoff(api, {
            config: options.config,
            projectDir,
            projectFiles: options.projectFiles,
            resolveProject: options.resolveProject,
            provenance: options.provenance,
            registries: options.registries,
            filePackages: options.filePackages,
        });
        return {
            accepted: true,
            diagnostics,
            providerVersion: runtime.version,
            model: built.model,
            api,
            registries: built.registries,
            resolution: built.resolution,
            cached: false,
        };
    } finally {
        session.free();
    }
}

export const sysmlToolkitLoweringDescriptor: LoweringDescriptor = {
    id: SYSML_TOOLKIT_PROVIDER_ID,
    role: 'lowering',
    capabilities: ['lower'],
    compileModel: compileWithSysmlToolkit,
    compileServesValidator(): boolean {
        return true;
    },
    probe(context: ProviderContext): Availability {
        return probeSysmlToolkit(context.config);
    },
    create(context: ProviderContext) {
        return {
            id: SYSML_TOOLKIT_PROVIDER_ID,
            role: 'lowering' as const,
            transport: 'in-process' as const,
            invocation: () => undefined,
            async run(): Promise<LoweringRunResult> {
                const sources = discoverProjectSources(context.projectDir);
                const result = await compileWithSysmlToolkit({
                    config: context.config,
                    projectDir: context.projectDir,
                    libraryDirs: [...new Set(sources.libraryRoots.map(root => root.sysmlDir))],
                    projectFiles: new Set(sources.projectFiles.map(file => relative(context.projectDir, file))),
                    resolveProject: true,
                    cacheDir: join(context.projectDir, '.memo', 'stage1'),
                });
                const model = result.model
                    ? modelToDTO(result.model)
                    : { elements: {}, relationships: [], errors: [], packages: [] } as unknown as ReturnType<typeof modelToDTO>;
                return {
                    provider: SYSML_TOOLKIT_PROVIDER_ID,
                    providerVersion: result.providerVersion,
                    transport: 'in-process',
                    accepted: result.accepted,
                    diagnostics: result.diagnostics,
                    registries: result.registries,
                    ir: {
                        irVersion: SYSMLC_IR_VERSION,
                        model,
                        parseErrors: [],
                        accepted: result.accepted,
                        sysml: { irVersion: SYSML_IR_VERSION, elements: [], diagnostics: [] },
                    },
                };
            },
        };
    },
};
