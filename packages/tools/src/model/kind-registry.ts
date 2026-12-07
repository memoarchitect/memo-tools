// ─── Kind Registry ───────────────────────────────────────────────────────────
//
// The kinds a compiled project declares: its definitions, with the layer taken
// from the file's directory path. Populated from a stage 1 handoff
// (`populateFromApi`); a kind is a part, requirement, verification, state, use
// case, action, item, port, interface, flow, attribute or enumeration definition.
//
// Usage:
//   const registry = new KindRegistry();
//   registry.populateFromApi(api, fileOf, 'ontology');
//   const kind = registry.getKind("Hazard");
// ─────────────────────────────────────────────────────────────────────────────

import type { SysMLConstruct } from './config.js';

/**
 * A kind as the registry reports it.
 *
 * This shape used to live in `config.ts`, where a YAML `kinds:` block could
 * declare one. Kinds come from the ontology's own `part def` / `item def`
 * declarations now, so the shape belongs to the registry that derives it.
 */
export interface KindDefinition {
    /** Human-readable label */
    label: string;
    /** Architecture layer this kind belongs to */
    layer?: string;
    /** SysML v2 construct this kind maps to */
    sysmlConstruct: SysMLConstruct;
    /** Icon identifier for the palette/diagram */
    icon?: string;
    /** Template file for new instances */
    template?: string;
    /** Default attributes for new instances */
    defaultAttributes?: Record<string, string>;
}
import type { ApiElement, ApiModel } from '../stage2/api-model.js';
import { apiKindEntries } from '../stage2/registries-from-api.js';
import type { DirectionWordsDTO, KindAttributeDTO, KindDefinitionDTO, KindItemDTO } from './relationship-legality.js';

/** Entry in the KindRegistry, matching KindDefinition shape */
export interface KindRegistryEntry {
    /** Kind name (e.g. "Hazard") */
    name: string;
    /** Human-readable label */
    label: string;
    /** Architecture layer derived from directory path */
    layer: string;
    /** SysML v2 construct type */
    sysmlConstruct: SysMLConstruct;
    /** Supertype name if the definition specializes another */
    superType?: string;
    /**
     * The rest of a multiple specialization.
     *
     * `interface def Interface specializes MemoInterface, Interfaces::Interface`
     * declares two, and only the first fits in `superType`. Dropping the rest
     * broke every check that walks the chain: when UIElement still declared
     * `specializes SoftwareElement, InteractionElement`, 314 well-formed
     * `elementTriggersAction` links were reported as malformed because the
     * second supertype was invisible. The grammar has always captured these
     * (`additionalSpecializations`); the registry simply dropped them.
     */
    additionalSuperTypes?: string[];
    /** Description extracted from SysML doc comment */
    description?: string;
    /** The attributes the kind declares, as a form offers them (see KindAttributeDTO). */
    attributes?: KindAttributeDTO[];
    /** Kinds that specialize this kind (reverse of superType) */
    derivedBy?: string[];
    /** Compliance standard (e.g. "iso-14971"), set for kinds under compliance/<standard>/ */
    standard?: string;
    /** Standard clause reference (e.g. "4.5"), extracted from SysML attribute if present */
    clause?: string;
    /** Abstract definitions (e.g. MemoPart) classify but are never instantiated */
    isAbstract?: boolean;
    /** Namespace segments mirrored by the ontology source folders. */
    namespace?: string[];
    /**
     * Fully qualified name, e.g. `memo::ontology::assurance::safety_risk::Hazard`.
     *
     * This is the registry's real identity. `name` is a short index into it,
     * which resolves only while it is unambiguous — see `getCollisions`.
     */
    qualifiedName?: string;
    /** Source file this definition was declared in. */
    sourceFile?: string;
    /** `project` for a definition the project itself declares (see `withProjectExtensionsFromApi`); the ontology's own are unmarked. */
    origin?: 'project';
    /**
     * The extension that declares the kind, for a kind an extension adds (`RosNode`): the extension's folder name
     * (`ros`) and the label its package's `@MemoIdentity` states (`ROS 2`), else the folder name. Absent for the
     * ontology's own kinds.
     */
    extension?: { name: string; label: string };
    /** The colour a `KindRendering` gives this kind itself; `colorOf` resolves the one it is drawn in. */
    color?: string;
    /**
     * Names of the attributes the definition's own body declares.
     *
     * Not the inherited ones: the chain is walked by `declaresAttribute` when a
     * caller needs the closure. This is the vocabulary a selector naming an
     * attribute — a legend's `attributeName`, say — has to be checked against,
     * because a name no definition declares reads back as an absent value and
     * is indistinguishable from an unset one.
     */
    attributeNames?: string[];
    /** The item features the definition's own body declares (see KindDefinitionDTO.items). */
    items?: KindItemDTO[];
    /** Its own `@MemoDirectionWords` (see KindDefinitionDTO.directionWords). */
    directionWords?: DirectionWordsDTO;
}

/**
 * Two definitions sharing a short name.
 *
 * Previously the second silently replaced the first in a `Map` keyed by short
 * name, so which one survived depended on file iteration order and the loss was
 * invisible. Collisions are now recorded and surfaced as load diagnostics.
 */
export interface KindNameCollision {
    shortName: string;
    /** Qualified names competing for the short name, in discovery order. */
    qualifiedNames: string[];
    /** Files declaring them, aligned with `qualifiedNames`. */
    sourceFiles: string[];
}

/** The kinds a compiled project declares, found from the definitions in its handoff. */
export class KindRegistry {
    private readonly kinds = new Map<string, KindRegistryEntry>();
    /**
     * Attribute values bound by a `view def`, keyed by definition name, with the
     * definition's own supertype chain already merged in.
     *
     * A view usage inherits these — `view mainScreenLayout : MemoScreenLayoutView`
     * gets that definition's `viewKind` without restating it, and a SysML v2
     * compiler in fact REJECTS restating it (a binding feature value cannot be
     * overridden). So the
     * definition is the only place the value can live, and consumers resolve a
     * usage's presentation by falling back here.
     *
     * View definitions are not registered as kinds: they classify views, not
     * model elements, and adding them to the kind extent would put them in the
     * Explorer and in kind counts where they do not belong.
     */
    private readonly viewDefaults = new Map<string, Record<string, string>>();
    private readonly viewSuperTypes = new Map<string, string>();
    /** Library `viewpoint` usage name → the stakeholders it names (see `ApiViewpointUsage`). */
    private readonly viewpointStakeholders = new Map<string, string[]>();
    /** short name → the qualified name it currently resolves to. */
    private readonly byQualifiedName = new Map<string, string>();
    /** qualified name → declaring file, for collision diagnostics. */
    private readonly sourceFiles = new Map<string, string>();
    private readonly collisions = new Map<string, KindNameCollision>();

    /** Number of registered kinds */
    get size(): number {
        return this.kinds.size;
    }

    /**
     * Look up a kind by name.
     * Returns undefined if the kind is not registered.
     */
    getKind(name: string): KindRegistryEntry | undefined {
        return this.kinds.get(name);
    }

    /**
     * Attribute values a view usage inherits from its `view def`, resolved up
     * the definition's specialization chain (nearest declaration wins).
     */
    getViewDefaults(viewDefName: string | undefined): Record<string, string> | undefined {
        if (!viewDefName) return undefined;
        const merged: Record<string, string> = {};
        const seen = new Set<string>();
        let name: string | undefined = viewDefName;
        while (name && !seen.has(name)) {
            seen.add(name);
            for (const [k, v] of Object.entries(this.viewDefaults.get(name) ?? {})) {
                if (!(k in merged)) merged[k] = v;   // nearest declaration wins
            }
            name = this.viewSuperTypes.get(name);
        }
        return Object.keys(merged).length > 0 ? merged : undefined;
    }

    /**
     * Convert a registry entry to a KindDefinition (for backward compat with builder).
     */
    toKindDefinition(name: string): KindDefinition | undefined {
        const entry = this.kinds.get(name);
        if (!entry) return undefined;
        return {
            label: entry.label,
            layer: entry.layer,
            sysmlConstruct: entry.sysmlConstruct,
        };
    }

    /**
     * Get all registered kinds as a Record<string, KindDefinition>,
     * matching the shape of config.kinds for backward compatibility.
     */
    toKindsRecord(): Record<string, KindDefinition> {
        const result: Record<string, KindDefinition> = {};
        for (const [name, entry] of this.kinds) {
            result[name] = {
                label: entry.label,
                layer: entry.layer,
                sysmlConstruct: entry.sysmlConstruct,
            };
        }
        return result;
    }

    /** Check if a kind is registered */
    has(name: string): boolean {
        return this.kinds.has(name);
    }

    /**
     * Record a `view def` and the attribute values its body binds.
     *
     * Separate from `register` because a view definition is not a kind: it
     * carries no layer and no construct, and nothing instantiates it as model
     * content. What it does carry is a name a selection query may reference and
     * defaults a view usage inherits.
     */
    registerViewDefinition(name: string, defaults: Record<string, string>, superType?: string): void {
        this.viewDefaults.set(name, defaults);
        if (superType) this.viewSuperTypes.set(name, superType);
    }

    /** Record the stakeholders a library `viewpoint` usage is written for. */
    registerViewpoint(name: string, stakeholders: string[]): void {
        this.viewpointStakeholders.set(name, stakeholders);
    }

    /** The stakeholders a library viewpoint names, or undefined for one the library does not declare. */
    getViewpointStakeholders(name: string): string[] | undefined {
        return this.viewpointStakeholders.get(name);
    }

    /**
     * Whether a `view def` of this name was declared.
     *
     * View definitions are not registered as kinds — they are a view mechanism,
     * not an ontology type — but a selection query legitimately names one when
     * a view selects other views, as a DHF index does. Anything checking a
     * selector's vocabulary has to ask both.
     */
    hasViewDefinition(name: string): boolean {
        return this.viewDefaults.has(name);
    }

    /** Every declared `view def` name. */
    viewDefinitionNames(): string[] {
        return [...this.viewDefaults.keys()];
    }

    /**
     * Whether any registered definition declares an attribute of this name.
     *
     * Deliberately model-wide rather than per-kind: a legend names an attribute
     * without naming the kind that carries it, so the only question the
     * registry can answer is whether the ontology declares that name at all.
     */
    declaresAttribute(name: string): boolean {
        for (const entry of this.kinds.values()) {
            if (entry.attributeNames?.includes(name)) return true;
        }
        return false;
    }

    /** Every attribute name any registered definition declares. */
    attributeNames(): string[] {
        const names = new Set<string>();
        for (const entry of this.kinds.values()) {
            for (const name of entry.attributeNames ?? []) names.add(name);
        }
        return [...names];
    }

    /** Get all kind names */
    kindNames(): string[] {
        return Array.from(this.kinds.keys());
    }

    /** Get all entries */
    entries(): KindRegistryEntry[] {
        return Array.from(this.kinds.values());
    }

    /**
     * This registry extended with the project's own definitions (its `project`
     * documents of a stage 1 handoff). Local extension kinds inherit their
     * ontology parent's placement while retaining their own name and construct,
     * so a project can declare `FirmwareComponent specializes SoftwareComponent`
     * and use it wherever the ontology accepts SoftwareComponent. The ontology
     * registry itself stays frozen for the lifetime of an Architect session.
     */
    withProjectExtensionsFromApi(api: ApiModel, fileOf: (element: ApiElement) => string): KindRegistry {
        const discovered = new KindRegistry();
        const { kinds, views, colors } = apiKindEntries(api, fileOf, 'project');
        for (const view of views) discovered.registerViewDefinition(view.name, view.defaults, view.superType);
        for (const kind of kinds) discovered.register({ ...kind, origin: 'project' });
        const extended = this.extendedWith(discovered);
        // A project's `KindRendering` recolours a kind the ontology declares as well as its own.
        for (const [name, color] of colors) {
            const entry = extended.kinds.get(name);
            if (entry) extended.kinds.set(name, { ...entry, color });
        }
        return extended;
    }

    /** A copy of this registry extended with the kinds a project discovered. */
    private extendedWith(discovered: KindRegistry): KindRegistry {
        const result = new KindRegistry();
        for (const entry of this.kinds.values()) {
            result.register({
                ...entry,
                namespace: entry.namespace ? [...entry.namespace] : undefined,
                derivedBy: entry.derivedBy ? [...entry.derivedBy] : undefined,
            });
        }
        for (const [name, defaults] of this.viewDefaults) {
            result.viewDefaults.set(name, { ...defaults });
        }
        for (const [name, superType] of this.viewSuperTypes) {
            result.viewSuperTypes.set(name, superType);
        }
        for (const [name, stakeholders] of this.viewpointStakeholders) {
            result.viewpointStakeholders.set(name, [...stakeholders]);
        }

        let pending = discovered.entries().filter(entry => !result.has(entry.name));

        // Resolve repeatedly so chains of local extensions work regardless of
        // source-file order (e.g. DeviceFirmware -> FirmwareComponent ->
        // SoftwareComponent).
        while (pending.length > 0) {
            let added = 0;
            const unresolved: KindRegistryEntry[] = [];
            for (const entry of pending) {
                const declaredSuperType = entry.superType;
                const superType = declaredSuperType?.split('::').pop();
                const parent = superType ? result.getKind(superType) : undefined;
                if (!parent || parent.layer === 'unknown') {
                    unresolved.push(entry);
                    continue;
                }
                result.register({
                    ...entry,
                    superType,
                    layer: parent.layer,
                    namespace: parent.namespace ? [...parent.namespace] : undefined,
                    standard: entry.standard ?? parent.standard,
                });
                added++;
            }
            if (added === 0) break;
            pending = unresolved;
        }

        // A definition does not have to extend MEMO to be valid SysML. Keep
        // independent project types visible and usable, but do not pretend
        // they conform to a MEMO ontology kind.
        for (const entry of pending) {
            result.register({
                ...entry,
                superType: entry.superType?.split('::').pop(),
                layer: 'sysml',
                namespace: ['sysml'],
            });
        }

        result.computeDerivedBy();
        return result;
    }

    /**
     * Project the registry into serializable definitions for the web client.
     * Only the fields relationship legality needs — chiefly superType, which
     * carries the specialization chain that conformance walks.
     */
    /**
     * The colour a kind is drawn in: its own `KindRendering`, else the nearest supertype's along the primary
     * specialization chain. Undefined when nothing up the chain declares one.
     */
    colorOf(name: string): string | undefined {
        const seen = new Set<string>();
        for (let current = this.kinds.get(name); current && !seen.has(current.name);
            current = current.superType ? this.kinds.get(current.superType.split('::').pop()!) : undefined) {
            seen.add(current.name);
            if (current.color) return current.color;
        }
        return undefined;
    }

    /**
     * The extension a kind belongs to: its own, else the nearest supertype's along the primary
     * specialization chain. A project's `PumpEdgePublisher specializes PumpRosPublisher specializes
     * RosPublisher` is a ROS 2 kind, though only `RosPublisher` is declared in the extension.
     */
    extensionOf(name: string): { name: string; label: string } | undefined {
        const seen = new Set<string>();
        for (let current = this.kinds.get(name); current && !seen.has(current.name);
            current = current.superType ? this.kinds.get(current.superType.split('::').pop()!) : undefined) {
            seen.add(current.name);
            if (current.extension) return current.extension;
        }
        return undefined;
    }

    toDefinitionDTOs(): KindDefinitionDTO[] {
        return Array.from(this.kinds.values()).map(entry => ({
            name: entry.name,
            label: entry.label,
            layer: entry.layer,
            construct: entry.sysmlConstruct,
            superType: entry.superType,
            additionalSuperTypes: entry.additionalSuperTypes,
            isAbstract: entry.isAbstract,
            namespace: entry.namespace,
            origin: entry.origin ?? 'ontology',
            ...(this.extensionOf(entry.name) ? { extension: this.extensionOf(entry.name) } : {}),
            ...(this.colorOf(entry.name) ? { color: this.colorOf(entry.name) } : {}),
            ...(entry.attributes?.length ? { attributes: entry.attributes } : {}),
            ...(entry.items?.length ? { items: entry.items } : {}),
            ...(entry.directionWords ? { directionWords: entry.directionWords } : {}),
        }));
    }

    /** Get compliance standard groups discovered from the ontology tree. */
    getComplianceGroups(): { standard: string; kinds: KindRegistryEntry[] }[] {
        const groups = new Map<string, KindRegistryEntry[]>();
        for (const entry of this.kinds.values()) {
            if (entry.standard) {
                let list = groups.get(entry.standard);
                if (!list) { list = []; groups.set(entry.standard, list); }
                list.push(entry);
            }
        }
        return Array.from(groups.entries())
            .map(([standard, kinds]) => ({ standard, kinds }))
            .sort((a, b) => a.standard.localeCompare(b.standard));
    }

    /** Register a kind manually (for testing or config fallback) */
    register(entry: KindRegistryEntry): void {
        this.recordIdentity(entry);
        this.kinds.set(entry.name, entry);
    }

    /**
     * Track qualified identity alongside the short-name map.
     *
     * Short-name lookup is kept as-is so every existing caller keeps working;
     * what changes is that a shadowed definition is no longer lost silently.
     * A re-registration of the SAME qualified name is not a collision — that
     * happens legitimately when a registry is copied in `withProjectExtensions`.
     */
    private recordIdentity(entry: KindRegistryEntry): void {
        const qualified = entry.qualifiedName ?? entry.name;
        const existing = this.byQualifiedName.get(entry.name);
        if (existing && existing !== qualified) {
            const collision = this.collisions.get(entry.name) ?? {
                shortName: entry.name,
                qualifiedNames: [existing],
                sourceFiles: [this.sourceFiles.get(existing) ?? '(unknown)'],
            };
            if (!collision.qualifiedNames.includes(qualified)) {
                collision.qualifiedNames.push(qualified);
                collision.sourceFiles.push(entry.sourceFile ?? '(unknown)');
            }
            this.collisions.set(entry.name, collision);
        }
        this.byQualifiedName.set(entry.name, qualified);
        if (entry.sourceFile) this.sourceFiles.set(qualified, entry.sourceFile);
    }

    /**
     * Short names claimed by more than one qualified definition.
     *
     * Callers surface these as load diagnostics: a reference to an ambiguous
     * short name cannot be resolved by load order and needs qualifying.
     */
    getCollisions(): KindNameCollision[] {
        return [...this.collisions.values()]
            .sort((a, b) => a.shortName.localeCompare(b.shortName));
    }

    /** Qualified name a short name currently resolves to. */
    getQualifiedName(shortName: string): string | undefined {
        return this.byQualifiedName.get(shortName);
    }

    /**
     * Give a kind the placement of the kind it specializes, wherever its own
     * declaring path could not supply one.
     *
     * Layer, namespace and standard are derived from the declaring file's path
     * under `src/<layer>/`. An EXTENSION declares its types in
     * `extensions/<name>/src/`, which matches no layer — so `RosNode`,
     * `CloudService` and `AadlThread` all landed in `unknown` and a project
     * that included one showed most of its model as unplaced.
     *
     * The placement is read from the specialization, not from any list of
     * names: `RosNode : SoftwareComponent` is implementation because
     * `SoftwareComponent` is. Resolution repeats so a chain works regardless
     * of source-file order (`RosContainerImage -> ContainerImage ->
     * DeploymentUnit`), and a kind that specializes nothing placed stays
     * `unknown`, which is the honest answer.
     *
     * Must be called after populateFromDocuments() is complete.
     */
    inheritPlacementFromSuperTypes(): void {
        let progressed = true;
        while (progressed) {
            progressed = false;
            for (const entry of this.kinds.values()) {
                if (entry.layer !== 'unknown' || !entry.superType) continue;
                const parent = this.kinds.get(entry.superType.split('::').pop() ?? '');
                if (!parent || parent === entry || parent.layer === 'unknown') continue;
                entry.layer = parent.layer;
                if (!entry.namespace?.length && parent.namespace) entry.namespace = [...parent.namespace];
                if (!entry.standard && parent.standard) entry.standard = parent.standard;
                progressed = true;
            }
        }
    }

    /**
     * Compute the derivedBy reverse-lookup for all kinds.
     * Must be called after populateFromDocuments() is complete.
     */
    computeDerivedBy(): void {
        // Clear existing
        for (const entry of this.kinds.values()) {
            entry.derivedBy = [];
        }
        // Build reverse map
        for (const entry of this.kinds.values()) {
            if (entry.superType) {
                const parent = this.kinds.get(entry.superType);
                if (parent) {
                    if (!parent.derivedBy) parent.derivedBy = [];
                    parent.derivedBy.push(entry.name);
                }
            }
        }
    }

    /**
     * Populate the registry from parsed SysML documents.
     * Walks all Definition nodes in each document's AST and registers them.
     */
    /**
     * Discover kinds from a stage 1 handoff instead of MEMO's parse: the same
     * definitions and fields (`apiKindEntries`), each file resolved absolute by
     * `fileOf` so its layer and standard come from the same path.
     */
    populateFromApi(
        api: ApiModel,
        fileOf: (element: ApiElement) => string,
        include?: (namespace: ApiElement) => boolean,
        role: 'library' | 'project' = 'library',
    ): void {
        const { kinds, views, viewpoints } = apiKindEntries(api, fileOf, role, include);
        for (const view of views) this.registerViewDefinition(view.name, view.defaults, view.superType);
        for (const viewpoint of viewpoints) this.registerViewpoint(viewpoint.name, viewpoint.stakeholders);
        // What the project itself declares is marked as such, so a picker can offer the ontology's own types.
        for (const kind of kinds) this.register(role === 'project' ? { ...kind, origin: 'project' } : kind);
    }

}

/**
 * The ontology facts a formatter or importer needs, derived from the registries.
 *
 * Consumers used to take a `MEMOConfig` and read `config.kinds` and
 * `config.relationshipTypes` off it, which meant a settings file could declare
 * a kind the ontology never defined. They take this instead: it can only be
 * built from what the resolved SysML declares.
 */
export interface OntologyView {
    kinds: Record<string, KindDefinition>;
    relationshipTypes: Array<{ name: string; label: string; layer: string; color: string }>;
}

/** An empty view — what a caller has before any ontology is resolved. */
export const EMPTY_ONTOLOGY_VIEW: OntologyView = { kinds: {}, relationshipTypes: [] };

/** Build a view from populated registries. */
export function ontologyViewFrom(
    kindRegistry?: { toKindsRecord(): Record<string, KindDefinition> },
    relationshipRegistry?: { toRelationshipTypesArray(): OntologyView['relationshipTypes'] },
): OntologyView {
    return {
        kinds: kindRegistry?.toKindsRecord() ?? {},
        relationshipTypes: relationshipRegistry?.toRelationshipTypesArray() ?? [],
    };
}
