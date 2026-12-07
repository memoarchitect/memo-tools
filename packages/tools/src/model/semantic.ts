// ─── MEMO Semantic Model ──────────────────────────────────────────────────────
//
// Serializable model types produced by the builder from parsed AST.
// These types are what the CLI and web app work with — they are
// decoupled from Langium's AST nodes so they can be sent over WebSocket.
// ─────────────────────────────────────────────────────────────────────────────

import type { ViewpointCategoryDTO } from './viewpoint-identity.js';
import type { OntologyRegistriesDTO } from './relationship-legality.js';
import type { SemanticElementProvenance } from './source-provenance.js';
import { ElementIndex } from './element-index.js';

/** Direction of a port or action parameter */
export type ParameterDirection = 'in' | 'out' | 'inout';

/** Port specification on a port usage element */
export interface PortSpec {
    /** Port type name (qualified); absent for an untyped port (`port p;`), which SysML allows */
    type?: string;
    /** Direction: in, out, or inout (undefined = undirected) */
    direction?: ParameterDirection;
    /** True if conjugated (~) */
    isConjugated: boolean;
}

/** A typed parameter on an action definition */
export interface ActionParameter {
    /** Parameter name */
    name: string;
    /** Direction: in, out, or inout */
    direction: ParameterDirection;
    /** Type name (qualified) */
    type: string;
}

/** A model element (part, requirement, action, port, item, etc.) */
/**
 * Every construct the builder extracts, in the language's own vocabulary.
 *
 * A definition and a usage of the same construct share a value here — `part
 * def Pump` and `part pump : Pump` are both `'part'` — and `isDefinition`
 * separates them. That pairing is what replaced looking a metaclass name up as
 * though it were a MEMO kind.
 */
export const MEMO_CONSTRUCTS = [
    'part', 'item', 'port', 'interface', 'connection',
    // A `flow def` is a definition like any other and a named flow usage is
    // its instance. The usage reaches the model as a relationship, not an
    // element — an edge is not a part — so this value appears on the
    // read-only rule subject projected from that edge, and on the definition.
    'flow',
    'action', 'state', 'transition', 'use case',
    'requirement', 'verification', 'concern',
    'actor', 'stakeholder',
    'attribute', 'enumeration',
    // A native `constraint`: a `constraint def`, a `constraint` or `assert constraint` usage, or the
    // `assume`/`require constraint` of a requirement. Not a MEMO rule (`MemoConsistencyRule`), which
    // checks the model and is loaded separately.
    'constraint',
    'view', 'viewpoint', 'package',
    // The synthetic subject a `Model`-scoped rule is evaluated against. Not a
    // declaration in any file; listed so every value this codebase produces is
    // in the type, rather than one sentinel forcing a cast.
    'model',
] as const;

export type MemoConstruct = typeof MEMO_CONSTRUCTS[number];

/**
 * The usage keyword for a declaration construct: `part def` → `part`.
 *
 * Two vocabularies meet here and used to be assigned across each other. The
 * kind registry records how a kind is DECLARED (`sysmlConstruct: 'part def'`);
 * an element records what it IS (`construct: 'part'`). Passing the first where
 * the second belongs made the element writer emit `part def pump1 :
 * LogicalComponent` — a new type where an instance was asked for — from both
 * the assistant's create-element path and the MCP tool.
 */
export function usageKeyword(construct: string | undefined): MemoConstruct {
    const base = (construct ?? 'part').replace(/\s*(def|usage)$/, '').trim();
    // An enumeration is used as a typed attribute; there is no `enum` usage.
    if (base === 'enum' || base === 'enumeration') return 'attribute';
    return (MEMO_CONSTRUCTS as readonly string[]).includes(base) ? base as MemoConstruct : 'part';
}

export interface MemoElement {
    /**
     * Unique element identifier: the QUALIFIED name, owner chain and all,
     * rooted at the declaring package —
     * `memo_examples_ros_mobile_robot::nodeSafetyMonitor::scanSubscriber`.
     *
     * It was the short name alone, which is not unique: SysML scopes a name to
     * its owner, so two parts may each own a port called `scanSubscriber` and
     * one of them used to silently win the map entry. Anything holding an id
     * from outside the model — a `.viewlayout`, `memo.identity.yaml`, a
     * reference a person typed — resolves it through `ElementIndex.lookup`,
     * which accepts a trailing part of a qualified name or an unambiguous
     * short name.
     */
    id: string;
    /**
     * The name as DECLARED, the last segment of `id`.
     *
     * What a reader should be shown, and what the source says. Distinct from
     * `name`, which is the human label an `attribute redefines name` may
     * override, and from `id`, which is for identity alone.
     */
    shortName?: string;
    /** Stable short ID for deep-linking, e.g. "SW-REQ-4291" (set by builder) */
    shortId?: string;
    /**
     * The id a reader sees and quotes, decided at compile time so no client chooses one: the authored
     * `providedId` when there is one, else the short id. A usage typed by a project definition reads as
     * that definition's id plus its own number (`EXT-PUMP-06:1`).
     */
    displayId?: string;
    /** On a view: its number in its view kind's family (`INT-7`), the id its permalink carries. */
    viewShortId?: string;
    /** The family of `shortId` (`SYS` for `SYS-7:1`), for grouping and addresses. */
    idFamily?: string;
    /** Stable technical UUID assigned during compilation; never used as a display label. */
    uuid?: string;
    /** Human-readable name (from 'attribute redefines name = ...' or id) */
    name: string;
    /** The kind key matching config.kinds, e.g. "Hazard", "Requirement" */
    kind: string;
    /**
     * The SysML v2 construct this element is, paired with `isDefinition`.
     *
     * Closed, unlike `kind`: the builder is the only thing that produces one,
     * and the set is the language's, not the ontology's. `kind` stays a string
     * for the opposite reason — it names an ontology type resolved at runtime,
     * and a union there would freeze what an ontology is allowed to declare.
     * That is also why no TypeScript in this package should compare `kind` to
     * a literal: ask the registry, or ask these two fields.
     */
    construct: MemoConstruct;
    /** Architecture layer from config, e.g. "risk", "requirements" */
    layer: string;
    /** Source file path (relative) */
    file: string;
    /** Containing package qualified name, e.g. "InfusionPump" */
    package?: string;
    /** All attributes as key-value pairs */
    attributes: Record<string, string>;
    /** Doc comment if present */
    doc?: string;
    /**
     * True for a DEFINITION — `part def Pump`, not `part pump : Pump`.
     *
     * A definition carries the kind it specializes, so every view and filter
     * that admits `LogicalComponent` admits the definition of one. This is what
     * tells the two apart: a definition is a type, and anything counting
     * instances of a type must not count it as one.
     */
    isDefinition?: boolean;
    /** Declared multiplicities of this element's attributes, by attribute name (`0..1`, `2..*`). Only those written. */
    attributeMultiplicity?: Record<string, string>;
    /** An enumeration's members, in declared order. */
    enumMembers?: string[];
    /** Action parameters (for ActionDefinition elements) */
    parameters?: ActionParameter[];
    /** Parent action ID (for nested action usages) */
    parentAction?: string;
    /** Structural part this action is allocated to (from allocate statements) */
    allocatedTo?: string;
    /** Owner element ID (for ports nested inside a definition) */
    owner?: string;
    /** IDs of owned port elements (populated on the owner definition element) */
    ownedPorts?: string[];
    /** Port specification (for port usage elements) */
    portSpec?: PortSpec;
    /** Authoritative declaration and classifier provenance. */
    provenance?: SemanticElementProvenance;
}

/**
 * A package declared by project source.
 *
 * Containment in MEMO is package membership — an element's `package` names the
 * package that declares it. The packages themselves are carried separately
 * because a package that declares nothing yet is still a package: deriving the
 * list from element membership alone would make an empty one invisible, and a
 * container that disappears when you empty it is not a container.
 */
export interface MemoPackageDTO {
    /** Fully qualified name, `Parent::Child`. */
    qualifiedName: string;
    /** Declared name — the last segment of `qualifiedName`. */
    name: string;
    /** Qualified name of the declaring package, absent at file top level. */
    parent?: string;
    /** Project-relative file declaring it. */
    file: string;
    /** Metadata the package carries, such as `@ImportSource` (absent when it carries none). */
    attributes?: Record<string, string>;
}

/** A typed relationship between two elements */
export interface MemoRelationship {
    /**
     * Unique relationship id.
     *
     * For a NAMED declaration this is the QUALIFIED name, owner chain and all,
     * exactly as an element's is — `gpca_pump::exDoseCommand`. It used to be
     * the bare declared name, which is not unique: two packages may each
     * declare a flow `exDose`, and one of them would silently answer to a
     * reference meant for the other. Anonymous declarations still get a
     * positional `rel-N`, which addresses nothing and is not meant to.
     *
     * This is also the id a relationship is TARGETED by. A named flow is a
     * referenceable identity, not only an edge, so an `allocate`, `satisfy`
     * or `verify` naming it resolves here.
     */
    id: string;
    /**
     * The name as DECLARED, the last segment of `id`, on a named declaration.
     *
     * What the source says, and therefore what a writer editing or deleting
     * the declaration must match on — the qualified `id` is a model address
     * and appears nowhere in the file.
     */
    shortName?: string;
    /** Relationship type name (lowercase), e.g. "mitigates", "traceTo", "flow", "succession" */
    type: string;
    /** Source element id */
    sourceId: string;
    /** Source end name from connection usage, e.g. "control" */
    sourceEnd: string;
    /** Target element id */
    targetId: string;
    /** Target end name from connection usage, e.g. "hazard" */
    targetEnd: string;
    /** Source file path (relative) */
    file: string;
    /** Exact declaration range in the owning source revision. */
    sourceRange?: { offset: number; length: number };
    /**
     * True when `id` is the connection usage's declared name in SysML, so it
     * addresses exactly one declaration and survives a rebuild. Anonymous
     * connections get a positional id instead and cannot be edited by id.
     */
    named?: boolean;
    /**
     * The DECLARED domain type of a named relationship — the `flow def` or
     * `interface def` a typed usage names, as in
     * `flow lfDose : FunctionalExchange from … to …`.
     *
     * Distinct from `type`, which stays the native relationship keyword
     * (`flow`, `bind`, `connect`). The two answer different questions: `type`
     * says what kind of link this is in the language, `kind` says what
     * contract the model declares it honours. A typed `connection : Mitigates`
     * has no `kind`, because a connection definition IS a relation definition
     * and its name becomes the `type`; a flow definition is not — it is an
     * occurrence definition classifying a transfer that is a flow either way.
     *
     * This is what lets a rule say `appliesTo = "FunctionalExchange"` and
     * reach the edge, through the read-only subject projection in
     * `relationship-subjects.ts`, without a proxy part beside it.
     */
    kind?: string;
    /** Item type being transported (for flow relationships) */
    flowItem?: string;
    /** Source port element ID (when connection endpoint is a port) */
    sourcePortId?: string;
    /** Target port element ID (when connection endpoint is a port) */
    targetPortId?: string;
    /** Attributes authored on the connection usage. */
    attributes?: Record<string, string>;
    /** The connection usage's own documentation (its `doc` comment), when it has one. */
    doc?: string;
    /** Authoritative provenance of the connection declaration. */
    provenance?: SemanticElementProvenance;
}

/** A parse error from a specific file */
export interface ParseError {
    /** File path */
    file: string;
    /** Error message */
    message: string;
    /**
     * A stable identifier for the KIND of diagnostic, for the readers that have
     * to tell them apart without matching on prose. Absent on a parse error
     * proper — the parser's complaints are one kind and need no code.
     */
    code?: string;
    /** Line number (1-based) */
    line?: number;
    /** Column number (1-based) */
    column?: number;
}

/** A qualified project reference whose named package does not provide its leaf. */
export interface UnresolvedReference {
    elementId: string;
    elementName: string;
    elementKind: string;
    reference: string;
    packageName: string;
    missingName: string;
    file: string;
}

/** The complete semantic model — serializable for WebSocket transport */
export interface MemoModel {
    /**
     * All elements by qualified id.
     *
     * `get` is exact — it takes an id the model itself produced. A name that
     * came from source text or from a person goes through `lookup`, which
     * accepts a trailing part of a qualified name or an unambiguous short one.
     */
    elements: ElementIndex;
    /** All relationships */
    relationships: MemoRelationship[];
    /** Parse errors encountered */
    errors: ParseError[];
    /** Packages declared by project source, including empty ones. */
    packages: MemoPackageDTO[];
    /** Qualified project references that cannot resolve in their named package. */
    unresolvedReferences?: UnresolvedReference[];

    // ─── Derived indexes (computed by builder) ──────────────────────────

    /** Elements grouped by kind */
    elementsByKind: Map<string, MemoElement[]>;
    /** Elements grouped by architecture layer */
    elementsByLayer: Map<string, MemoElement[]>;
    /** Relationships grouped by type */
    relationshipsByType: Map<string, MemoRelationship[]>;
    /**
     * Every relation the ontology declares plus the edges the builder synthesizes, lowercased, whether or
     * not this model holds a link of it. A rule navigating a declared relation reads an empty collection
     * rather than failing to resolve the name. Absent when the model was built without the ontology's registry.
     */
    declaredRelationTypes?: ReadonlySet<string>;
    /** The relations the ontology declares traces (`isTrace`), lowercased. Absent without the registry. */
    traceRelationTypes?: ReadonlySet<string>;
    /** Outgoing relationships from element id */
    outgoing: Map<string, MemoRelationship[]>;
    /** Incoming relationships to element id */
    incoming: Map<string, MemoRelationship[]>;
}

/** Viewpoint definition (serializable subset of config) */
export interface ViewpointDTO {
    id: string;
    /** The name the viewpoint is written with in source (`vpRiskChain`), which a method's role view names it by. */
    name?: string;
    label: string;
    /** Optional ontology-authored grouping used by Memo Architect. */
    group?: string;
    /** The category the viewpoint belongs to (`ref category`, its own or its parent's): Architect shows one section each. */
    category?: ViewpointCategoryDTO;
    /**
     * The viewpoint this one is declared inside, for system-of-systems models.
     *
     * A viewpoint nests natively (`viewpoint vpSoS { viewpoint vpPump; }`), and
     * the id here is the PARENT'S DTO id — the same id the parent entry carries
     * — so a consumer builds the tree without re-resolving anything.
     */
    parentId?: string;
    /**
     * The element that declares this viewpoint, when a document does: the address a delete is made at.
     * Absent for a viewpoint no document declares (one a view merely names).
     */
    elementId?: string;
    /** False when a library declares the viewpoint, which makes it read-only here. */
    writable?: boolean;
    /**
     * Who the viewpoint is written for: the usage names its `stakeholders`
     * binds (`safetyEngineer`), from the project's own viewpoint or, for one the
     * library declares, from the library. Empty when it names none. A role
     * picks its viewpoints through `viewpointsForRole`.
     */
    stakeholders?: string[];
    visibleKinds: string[];
    visibleRelationships: string[];
    visibleLayers: string[];
    /** Ontology-authored V-model lane: architecture or assurance. */
    explorerLane?: string;
    /** Position within the authored Explorer lane. Lower values come first. */
    explorerOrder?: number;
    supportedDiagramTypes?: string[];
}

/**
 * One axis of a matrix view: the elements it lists.
 *
 * Hand-picked elements and a query are a union. A query is kept as its text and
 * evaluated when the matrix opens; the ids it matched are never stored.
 */
export interface MatrixAxisDTO {
    /** The text of a `memo-query` block. */
    query?: string;
    /** Hand-picked elements, by qualified name. */
    elementIds?: string[];
}

/** A named group of rows in a dependency matrix. */
export interface MatrixGroupDTO {
    name: string;
    groupedBy: 'owningPackage' | 'memoQuery' | 'clusterResult';
    /** A package qualified name, or the text of a memo-query; absent for a cluster result. */
    expression?: string;
}

/**
 * What a matrix view (`MemoTraceabilityMatrixView`, `MemoDependencyMatrixView`)
 * declares. The traceability screen reads `rowAxis` and `columnAxis`; the
 * dependency screen reads `axis` and the options after it.
 */
export interface MatrixDefinitionDTO {
    /**
     * The system or system of systems the matrix is about, as a workspace root (the element id of its
     * definition). Its queries run in that workspace, and the matrix shows that workspace's model.
     */
    system?: string;
    rowAxis?: MatrixAxisDTO;
    columnAxis?: MatrixAxisDTO;
    axis?: MatrixAxisDTO;
    linkTypes?: string[];
    dependencyTypes?: string[];
    containmentTypes?: string[];
    symmetric?: boolean;
    ordering?: 'natural' | 'kind' | 'partition' | 'cluster';
    groups?: MatrixGroupDTO[];
    criticalElements?: MatrixAxisDTO;
}

/** One matched element, enough to recognise it in a preview. */
export interface AxisPreviewRow {
    id: string;
    name: string;
    kind: string;
    package?: string;
}

export interface AxisQueryResult {
    /** Set when the query could not be run; nothing else is meaningful then. */
    error?: string;
    count: number;
    /** Every matched id, present only when there are no more than the limit. */
    ids?: string[];
    /** The first few matches, in the order the query returned them. */
    preview: AxisPreviewRow[];
}

/** Diagram definition (serializable for WebSocket transport) */
export interface DiagramDTO {
    id: string;
    /** Compact, stable display identifier of the authored view, e.g. "GEN-3". */
    shortId?: string;
    name: string;
    diagramType: string;
    /** SysML v2 spec view kind (one of the 8 standard kinds, see view-kinds.ts) */
    viewKind?: string;
    viewpointId: string;
    /** All viewpoints this reusable view conforms to; viewpointId is the primary legacy value. */
    viewpointIds?: string[];
    /** Optional grouping of views within a viewpoint. */
    group?: string;
    /** Explicit scenarios this diagram is linked to, when authored. */
    scenarioIds?: string[];
    auto: boolean;
    description?: string;
    properties?: Record<string, string>;
    elementIds?: string[];
    relationshipTypes?: string[];
    /**
     * Kinds this view admits, from its own `selectionQuery.includeElementKinds`
     * expanded through the ontology specialization closure. Drives the authoring
     * palette: these are the shapes it makes sense to draw on this view, as
     * distinct from the union its viewpoint accumulates.
     */
    elementKinds?: string[];
    /**
     * The `view def` the view is typed by, as the model names it. A screen that
     * manages one definition lists the views that carry it.
     */
    viewDefinition?: string;
    /** What a matrix view declares; absent on every other view. */
    matrix?: MatrixDefinitionDTO;
    /** SysML source containing the view definition (project-relative). */
    sourceFile?: string;
    /** SysML package that owns the view; independent of source-file location. */
    package?: string;
    /**
     * The model element id of the view's own declaration.
     *
     * `id` is the AUTHORED identifier ("GEN-3") because that is what routes and
     * persists; a package mutation needs the element instead, and there was no
     * way to get from one to the other in the client.
     */
    elementId?: string;
    /**
     * Every project-relative file whose change can alter what this view
     * renders: its own source, the files owning its elements, and the
     * transitive import closure of both. See model/source-graph.ts.
     */
    sourceFiles?: string[];
}

/**
 * File-level dependency graph of the model's SysML sources.
 *
 * `dependsOn[file]` lists the files `file` can draw names from, transitively
 * through package imports. Files with no dependencies are omitted.
 */
export interface SourceGraphDTO {
    dependsOn: Record<string, string[]>;
}

/** Architecture layer info (serializable subset of config) */
export interface ArchLayerDTO {
    id: string;
    label: string;
    color: string;
}

/** Model metadata for version/attribution */
export interface ModelMetadata {
    /** The model's name, from its settings */
    modelName?: string;
    /** @deprecated 0.14.0: the former name of `modelName`, same value. Deleted in 0.15.0. */
    projectName?: string;
    /** Semantic version (from config or auto-incremented) */
    version?: string;
    /** Git user name (from git config) */
    gitUser?: string;
    /** Git branch name */
    gitBranch?: string;
    /** Last commit short hash */
    gitCommitShort?: string;
    /** True when the model project has uncommitted Git changes. */
    gitDirty?: boolean;
}

/** Serializable version of MemoModel for JSON transport */
export interface MemoModelDTO {
    elements: Record<string, MemoElement>;
    /** Enum definitions available to a view for typed presentation categories. */
    enumerations?: EnumDefinitionDTO[];
    relationships: MemoRelationship[];
    errors: ParseError[];
    /** Packages declared by project source, including empty ones. */
    packages?: MemoPackageDTO[];
    /** Viewpoint definitions from config (for client-side filtering) */
    viewpoints?: ViewpointDTO[];
    /** Architecture layer definitions from config */
    architectureLayers?: ArchLayerDTO[];
    /** Diagram definitions from config viewpoints */
    diagrams?: DiagramDTO[];
    /** Model metadata for versioning and attribution */
    metadata?: ModelMetadata;
    /**
     * Ontology relationship and kind definitions. The client needs these to
     * decide relationship legality from the ontology rather than a hardcoded
     * table — see model/relationship-legality.ts.
     */
    registries?: OntologyRegistriesDTO;
    /**
     * Build counter for this model. Increments on every rebuild, so a client
     * can tell a fresh model from a re-delivered one and order source-change
     * notifications against it.
     */
    revision?: number;
    /**
     * Import dependencies between source files, so any surface can decide
     * whether a changed file affects what it is showing.
     */
    sourceGraph?: SourceGraphDTO;
    /** Content hashes used as per-file web mutation preconditions. */
    sourceHashes?: Record<string, string>;
    /** Canonical SysML ingestion records; Memo elements are their projection. */
    sysmlIr?: import('../sysml-ir/index.js').SysmlIR;
    /**
     * Memo element ID → IR identity ID, for the revision this model is.
     *
     * The address an authoring write quotes (§6.2). Shipped instead of the
     * whole IR because a surface that only needs to *name* an element does not
     * need every declared property of every node.
     */
    irIdentities?: Record<string, string>;
    /**
     * Clause coverage report — the same computation `memo validate --standards`
     * prints. The dev server computes it once per rebuild and ships it here so
     * the Architect can badge document cards with gap counts without a second
     * request and without a second computation.
     *
     * Absent when the standards library was not found, or when the server did
     * not compute it (e.g. a static export build that does not need the badges).
     */
    standardsReport?: import('../dhf/standards-report.js').StandardsReport;
    /**
     * Which workspace (the system of systems, or one system) holds each element, computed from
     * the links by `workspace-membership.ts` (plan T2). Absent when the model was built
     * without the ontology registries.
     */
    workspaceMembership?: import('./workspace-membership.js').WorkspaceMembershipDTO;
    /**
     * The operational level of each element that has one (`operational-level.ts`): a use case or a
     * workflow by its type, a scenario, step or resource by the workflow it sits in. An element
     * at no level is absent. Absent altogether when the model was built without the registries.
     */
    operationalLevels?: Record<string, import('./operational-level.js').OperationalLevel>;
}

/** A SysML enum and its literals, preserved for view declarations. */
export interface EnumDefinitionDTO {
    name: string;
    literals: string[];
}

/** Convert MemoModel to a plain JSON-serializable object */
export function modelToDTO(
    model: MemoModel,
    options?: {
        viewpoints?: ViewpointDTO[];
        architectureLayers?: ArchLayerDTO[];
        diagrams?: DiagramDTO[];
        registries?: OntologyRegistriesDTO;
        revision?: number;
        sourceGraph?: SourceGraphDTO;
        sourceHashes?: Record<string, string>;
        irIdentities?: Record<string, string>;
        enumerations?: EnumDefinitionDTO[];
        workspaceMembership?: import('./workspace-membership.js').WorkspaceMembershipDTO;
        operationalLevels?: Record<string, import('./operational-level.js').OperationalLevel>;
    }
): MemoModelDTO {
    const elements: Record<string, MemoElement> = {};
    for (const [id, el] of model.elements) {
        elements[id] = el;
    }
    return {
        elements,
        enumerations: options?.enumerations,
        relationships: model.relationships,
        errors: model.errors,
        packages: model.packages,
        viewpoints: options?.viewpoints,
        architectureLayers: options?.architectureLayers,
        diagrams: options?.diagrams,
        registries: options?.registries,
        revision: options?.revision,
        sourceGraph: options?.sourceGraph,
        sourceHashes: options?.sourceHashes,
        sysmlIr: undefined,
        irIdentities: options?.irIdentities,
        workspaceMembership: options?.workspaceMembership,
        operationalLevels: options?.operationalLevels,
    };
}

/** Reconstruct a MemoModel from a DTO (e.g. received over WebSocket) */
export function dtoToModel(dto: MemoModelDTO): MemoModel {
    // An ElementIndex, not a bare Map, so a model received over the wire can
    // still resolve a name a person wrote — `memo compile --inspect nodeLidar`, a key
    // read back from a saved layout — against the qualified ids it holds.
    const elements = new ElementIndex();
    for (const el of Object.values(dto.elements)) elements.define(el);
    const relationships = dto.relationships;

    const elementsByKind = new Map<string, MemoElement[]>();
    const elementsByLayer = new Map<string, MemoElement[]>();
    for (const el of elements.values()) {
        if (!elementsByKind.has(el.kind)) elementsByKind.set(el.kind, []);
        elementsByKind.get(el.kind)!.push(el);
        if (!elementsByLayer.has(el.layer)) elementsByLayer.set(el.layer, []);
        elementsByLayer.get(el.layer)!.push(el);
    }

    const relationshipsByType = new Map<string, MemoRelationship[]>();
    const outgoing = new Map<string, MemoRelationship[]>();
    const incoming = new Map<string, MemoRelationship[]>();
    for (const rel of relationships) {
        if (!relationshipsByType.has(rel.type)) relationshipsByType.set(rel.type, []);
        relationshipsByType.get(rel.type)!.push(rel);
        if (!outgoing.has(rel.sourceId)) outgoing.set(rel.sourceId, []);
        outgoing.get(rel.sourceId)!.push(rel);
        if (!incoming.has(rel.targetId)) incoming.set(rel.targetId, []);
        incoming.get(rel.targetId)!.push(rel);
    }

    return {
        elements,
        relationships,
        errors: dto.errors,
        packages: dto.packages ?? [],
        elementsByKind,
        elementsByLayer,
        relationshipsByType,
        outgoing,
        incoming,
    };
}
