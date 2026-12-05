// ─── Workspace membership ────────────────────────────────────────────────────
//
// A workspace (one system, or the system of systems) is not declared. It is the
// closure of what is linked to its root, and this module computes it
// (plans/memo-model-product-project-structure.md, T2).
//
// Roots are DEFINITIONS of a System-kind or SystemOfSystems-kind, and a root's
// top-level usage joins it (`part robotCell : RoboticCell`). From each root,
// to a fixpoint:
//
//   ownership   a member's owned elements join it (which places ports, steps and
//               nested parts), downward only
//   typing      a member usage reaches its definition, never the reverse; so a
//               definition two systems use is reached by both. A feature an
//               element owns counts the same way: an action's parameter types
//               and a port's directed features are types the element reaches.
//   relations   every other relation goes through the ontology's table
//               (`registry.workspaceMembership()`): `sourceFollowsTarget` puts
//               the source in whenever the target is in, `targetFollowsSource`
//               the reverse, `neither` places nothing
//   typed link  a link typed by a definition (`interface pointCloudFeed :
//               PerceptionToNavigationIcd connect a to b`) places that definition
//               when BOTH ends are in the workspace, which is how an interface
//               control document lands in the system of systems and in no system
//
// A virtual system (`VirtualSystem`, a group of systems that belong together) is a
// root too. It owns nothing: it names its systems by `ref part`. Its own closure
// stops at its systems as the system of systems' does, and its workspace then adds
// every workspace it names: choosing a product line shows each product in it.
//
// Each workspace names its parents: the roots whose definition, or a usage of it,
// owns a usage of this one, by composition (`part cell : Cell { part arm : Arm; }`)
// or by reference (`part def Catheters :> VirtualSystem { ref part own : Own; }`).
// A system is part of one structure and may be named by several groups, so it can
// have several parents. A top-level usage owned by nothing adds none, so a trace
// file's own `part soiArm : Arm` changes nothing.
//
// A system is a boundary. The system of systems holds its constituent systems as
// parts (ownership) but never absorbs a system's definition; and a system's
// workspace never reaches another system, or the system of systems. Only
// ownership and the seeded top-level usage may bring a System-kind or
// SystemOfSystems-kind element in.
//
// A feature a port DEFINITION owns (`out item pointCloud : PointCloud` in
// `port def PointCloudPort`) is not an element, so its type is not read here;
// the same item definitions are reached through the functions that move them.
//
// A model is required to declare at least one System, and there is no implicit
// workspace: with none, `missingSystem` is set and everything is Unassigned
// (measured on gpca, which types its parts by ontology kinds and declares none).
//
// What this module does not do is decide. Direction is the ontology's, kind
// derivation is the kind registry's, and the two names below are the structural
// roots those derivations start from: the ontology says what a System is, not
// that a workspace is rooted at one.
// ─────────────────────────────────────────────────────────────────────────────

import type { BuilderRegistries } from './complete-model.js';
import type { KindRegistry } from './kind-registry.js';
import type { MemoElement, MemoModel, MemoRelationship } from './semantic.js';

/** The ontology kinds a workspace is rooted at: a System, a SystemOfSystems and a VirtualSystem. */
const SYSTEM_KIND = 'System';
const SOS_KIND = 'SystemOfSystems';
const VIRTUAL_KIND = 'VirtualSystem';

/** What a workspace's root is: a system, a system of systems, or a virtual system (a boundary around systems). */
export type WorkspaceScopeKind = 'system' | 'sos' | 'virtual';

/** The layer of the elements that describe how the model is worked on, which no workspace holds. */
const METHODOLOGY_LAYER = 'methodology';

export interface Workspace {
    /** The root definition's element id. */
    root: string;
    scope: WorkspaceScopeKind;
    members: ReadonlySet<string>;
    /** The roots that hold this one: the system of systems it is part of, and the virtual systems that name it. */
    parents: readonly string[];
}

/** A type an element names that could not be resolved to exactly one definition. */
export interface UnresolvedWorkspaceType {
    elementId: string;
    type: string;
    /** The definitions that carry the name; empty when none does. */
    candidates: readonly string[];
}

/** A system's own element that names another system, or the system of systems, from inside it (plan O16). */
export interface BoundaryReference {
    /** The system whose workspace holds the referencing element. */
    workspace: string;
    /** The element inside that workspace that makes the reference. */
    elementId: string;
    /** The System-kind or SystemOfSystems-kind element it names. */
    target: string;
    /** `typing`, or the name of the relationship. */
    via: string;
}

export interface WorkspaceMembership {
    workspaces: readonly Workspace[];
    /**
     * What each system's elements name across the boundary: a type that is another system or the
     * system of systems, or a relationship FROM a member TO one. Only the source end counts, so the
     * system of systems' own edges into its systems (an include, an interface) are not references.
     * The closure refuses to follow these, silently; this is the report of what it refused.
     */
    boundaryReferences: readonly BoundaryReference[];
    /** Element id to the ids of the systems whose workspace holds it. */
    systems: ReadonlyMap<string, readonly string[]>;
    /** Element id to the ids of the systems of systems whose workspace holds it. */
    sos: ReadonlyMap<string, readonly string[]>;
    /** Element id to the ids of the virtual systems whose workspace holds it. */
    virtual: ReadonlyMap<string, readonly string[]>;
    /** Elements reached from two or more systems. Reaching the system of systems too does not count. */
    shared: readonly string[];
    /** Elements no workspace holds, methodology-layer elements excluded: a diagnostic. */
    unassigned: readonly string[];
    unresolvedTypes: readonly UnresolvedWorkspaceType[];
    /** A usage's id to the id of the definition it is typed by, as the closure resolved it. */
    definitionOf: ReadonlyMap<string, string>;
    /** True when no system workspace exists: a model is required to declare at least one System. */
    missingSystem: boolean;
}

type Direction = 'sourceFollowsTarget' | 'targetFollowsSource' | 'neither';

/** Whether `kind` is `root` or specializes it, through the kind registry's chain (every supertype). */
export function derivesFrom(kinds: KindRegistry, kind: string, root: string): boolean {
    const seen = new Set<string>();
    const queue = [kind];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
        if (next === root) return true;
        if (seen.has(next)) continue;
        seen.add(next);
        const entry = kinds.getKind(next);
        if (!entry) continue;
        for (const up of [entry.superType, ...(entry.additionalSuperTypes ?? [])]) {
            if (up) queue.push(up.split('::').pop()!);
        }
    }
    return false;
}

/** The type name an element was written with: a usage's `: Type`, a port's. */
function writtenType(element: MemoElement): string | undefined {
    return element.attributes.usageType ?? element.portSpec?.type;
}

/** The definition a short or qualified type name names, and every definition the short name could mean. */
function definitionNamedIn(elements: MemoModel['elements'], type: string): { definition?: string; candidates: readonly string[] } {
    const exact = elements.get(type);
    if (exact?.isDefinition) return { definition: exact.id, candidates: [exact.id] };
    const candidates = elements.idsNamed(type.split('::').pop()!).filter(id => elements.get(id)?.isDefinition);
    return { definition: candidates.length === 1 ? candidates[0] : undefined, candidates };
}

/**
 * The model definition a usage is typed by: the classifier the builder resolved when it is an element of the
 * model, else the one definition its written type name names. Undefined for a definition, an untyped usage, a
 * usage typed by an ontology kind, and an ambiguous name. Workspace membership and the rule evaluator both
 * read typing through this.
 */
export function definitionOfUsage(model: MemoModel, element: MemoElement): string | undefined {
    if (element.isDefinition) return undefined;
    const classifier = element.provenance?.classifier?.qualifiedName;
    if (classifier && model.elements.has(classifier)) return classifier;
    const written = writtenType(element);
    return written ? definitionNamedIn(model.elements, written).definition : undefined;
}

/**
 * Whether a workspace holds an id: one of its elements, or an edge both of whose ends are. A relationship a rule
 * judges (relationship-subjects.ts) is no element, so no workspace lists it; it is the workspace's when what it
 * connects is. The rule engine and the guide both scope through this.
 */
export function workspaceHolds(model: MemoModel, subjects: ReadonlySet<string>): (id: string) => boolean {
    const edges = new Map(model.relationships.map(relationship => [relationship.id, relationship]));
    return id => {
        if (subjects.has(id)) return true;
        const edge = model.elements.has(id) ? undefined : edges.get(id);
        return !!edge && subjects.has(edge.sourceId) && subjects.has(edge.targetId);
    };
}

export function computeWorkspaceMembership(
    model: MemoModel,
    registries: BuilderRegistries,
): WorkspaceMembership {
    const { kindRegistry: kinds, relationshipRegistry } = registries;
    if (!kinds || !relationshipRegistry) throw new Error('workspace membership needs the ontology registries the model was built with');
    const table = relationshipRegistry.workspaceMembership();
    const elements = model.elements;
    const unresolved = new Map<string, UnresolvedWorkspaceType>();

    const scopeOf = (element: MemoElement): WorkspaceScopeKind | undefined =>
        derivesFrom(kinds, element.kind, SOS_KIND) ? 'sos'
            : derivesFrom(kinds, element.kind, VIRTUAL_KIND) ? 'virtual'
                : derivesFrom(kinds, element.kind, SYSTEM_KIND) ? 'system' : undefined;

    /** The definition a short or qualified type name names, if exactly one does; recorded when none or several do. */
    const definitionNamed = (owner: MemoElement, type: string): string | undefined => {
        const { definition, candidates } = definitionNamedIn(elements, type);
        if (definition) return definition;
        // An ontology kind is a type but not an element of the model: nothing to place.
        if (candidates.length === 0 && kinds.has(type)) return undefined;
        unresolved.set(`${owner.id}|${type}`, { elementId: owner.id, type, candidates: [...candidates] });
        return undefined;
    };

    /** What an element is typed by: the classifier the builder resolved, else the type name it wrote. */
    const typeOf = (element: MemoElement): string | undefined => {
        const classifier = element.provenance?.classifier?.qualifiedName;
        if (classifier && elements.has(classifier)) return classifier;
        const written = writtenType(element);
        return written ? definitionNamed(element, written) : undefined;
    };

    /** The definitions the features an element owns are typed by (an action's parameters, a port's flows). */
    const featureTypesOf = (element: MemoElement): string[] =>
        (element.parameters ?? []).flatMap(parameter => {
            const id = parameter.type ? definitionNamed(element, parameter.type) : undefined;
            return id ? [id] : [];
        });

    const children = new Map<string, string[]>();
    for (const element of elements.values()) {
        const parent = element.owner ?? element.parentAction;
        if (parent) children.set(parent, [...(children.get(parent) ?? []), element.id]);
    }
    const incident = new Map<string, MemoRelationship[]>();
    for (const relationship of model.relationships) {
        for (const end of new Set([relationship.sourceId, relationship.targetId])) {
            incident.set(end, [...(incident.get(end) ?? []), relationship]);
        }
    }

    const closure = (root: MemoElement, scope: WorkspaceScopeKind): Workspace => {
        const members = new Set<string>();
        const queue: string[] = [];
        const join = (id: string | undefined, via: 'root' | 'owner' | 'reach') => {
            if (!id || members.has(id)) return;
            const element = elements.get(id);
            if (!element) return;
            // A system is a boundary: only structure brings another one in.
            if (via === 'reach' && id !== root.id && scopeOf(element)) return;
            members.add(id);
            queue.push(id);
        };

        // A usage of the root definition is that system, wherever it is declared: the top-level one, or a
        // constituent slot of the system of systems that what the system owns is scoped to.
        join(root.id, 'root');
        for (const element of elements.values()) {
            if (!element.isDefinition && typeOf(element) === root.id) join(element.id, 'root');
        }

        for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
            const element = elements.get(id)!;
            for (const child of children.get(id) ?? []) join(child, 'owner');
            join(typeOf(element), 'reach');
            for (const type of featureTypesOf(element)) join(type, 'reach');
            for (const relationship of incident.get(id) ?? []) {
                const direction = (table.get(relationship.type) ?? 'neither') as Direction;
                if (direction === 'sourceFollowsTarget' && relationship.targetId === id) join(relationship.sourceId, 'reach');
                if (direction === 'targetFollowsSource' && relationship.sourceId === id) join(relationship.targetId, 'reach');
                if (relationship.kind && members.has(relationship.sourceId) && members.has(relationship.targetId)) {
                    join(definitionNamed(elements.get(relationship.sourceId)!, relationship.kind), 'reach');
                }
            }
        }
        return { root: root.id, scope, members, parents: [] };
    };

    const workspaces: Workspace[] = [];
    for (const element of elements.values()) {
        if (!element.isDefinition) continue;
        const scope = scopeOf(element);
        if (scope) workspaces.push(closure(element, scope));
    }

    // Parents: the nearest owner of a usage of a root that is a root, or a usage of one.
    const roots = new Set(workspaces.map(workspace => workspace.root));
    const rootOf = (id: string | undefined): string | undefined => {
        const element = id ? elements.get(id) : undefined;
        if (!element) return undefined;
        if (roots.has(element.id)) return element.id;
        const type = element.isDefinition ? undefined : typeOf(element);
        return type && roots.has(type) ? type : undefined;
    };
    const holders = new Map<string, Set<string>>();
    for (const element of elements.values()) {
        if (element.isDefinition) continue;
        const held = rootOf(element.id);
        if (!held) continue;
        for (let owner = element.owner; owner; owner = elements.get(owner)?.owner) {
            const holder = rootOf(owner);
            if (holder && holder !== held) {
                holders.set(held, (holders.get(held) ?? new Set()).add(holder));
                break;
            }
        }
    }
    for (const [index, workspace] of workspaces.entries()) {
        workspaces[index] = { ...workspace, parents: [...(holders.get(workspace.root) ?? [])].sort() };
    }

    // A virtual system's workspace adds every workspace it names, to any depth.
    const childrenOf = (root: string) => workspaces.filter(workspace => workspace.parents.includes(root));
    const held = (root: string, seen = new Set<string>()): Set<string> => {
        const ids = new Set<string>();
        for (const child of childrenOf(root)) {
            if (seen.has(child.root)) continue;
            seen.add(child.root);
            for (const id of child.members) ids.add(id);
            for (const id of held(child.root, seen)) ids.add(id);
        }
        return ids;
    };
    for (const [index, workspace] of workspaces.entries()) {
        if (workspace.scope === 'virtual') workspaces[index] = { ...workspace, members: new Set([...workspace.members, ...held(workspace.root)]) };
    }

    const systems = new Map<string, string[]>();
    const sos = new Map<string, string[]>();
    const virtual = new Map<string, string[]>();
    for (const workspace of workspaces) {
        const into = workspace.scope === 'system' ? systems : workspace.scope === 'sos' ? sos : virtual;
        for (const id of workspace.members) into.set(id, [...(into.get(id) ?? []), workspace.root]);
    }

    // A pass over the finished closure, not a record of what `join` refused: the system of systems'
    // closure refuses systems too (allowed), and a `neither` relation is never attempted at all.
    const boundaryReferences: BoundaryReference[] = [];
    for (const workspace of workspaces) {
        if (workspace.scope !== 'system') continue;
        const crosses = (id: string | undefined) => {
            const target = id ? elements.get(id) : undefined;
            return target && scopeOf(target) && !workspace.members.has(target.id) ? target.id : undefined;
        };
        for (const id of workspace.members) {
            const element = elements.get(id)!;
            for (const type of [typeOf(element), ...featureTypesOf(element)]) {
                const target = crosses(type);
                if (target) boundaryReferences.push({ workspace: workspace.root, elementId: id, target, via: 'typing' });
            }
        }
        for (const relationship of model.relationships) {
            if (!workspace.members.has(relationship.sourceId)) continue;
            const target = crosses(relationship.targetId);
            if (target) boundaryReferences.push({ workspace: workspace.root, elementId: relationship.sourceId, target, via: relationship.type });
        }
    }

    const definitionOf = new Map<string, string>();
    for (const element of elements.values()) {
        if (element.isDefinition) continue;
        const type = typeOf(element);
        if (type && type !== element.id) definitionOf.set(element.id, type);
    }

    return {
        workspaces,
        boundaryReferences,
        definitionOf,
        systems,
        sos,
        virtual,
        shared: [...systems].filter(([, roots]) => roots.length >= 2).map(([id]) => id),
        unassigned: [...elements.values()]
            // A dependency's element belongs to its own package, not to a system of this model.
            .filter(element => !systems.has(element.id) && !sos.has(element.id) && !virtual.has(element.id) && element.layer !== METHODOLOGY_LAYER
                && element.provenance?.declaration.origin !== 'dependency')
            .map(element => element.id),
        unresolvedTypes: [...unresolved.values()],
        missingSystem: !workspaces.some(workspace => workspace.scope === 'system'),
    };
}

/**
 * The membership as it travels in the model DTO: plain JSON, with no Sets.
 *
 * `membership` maps an element id to the roots of the workspaces that hold it, so a client
 * filters by a chosen workspace (`membership[id]?.includes(root)`) without recomputing the
 * closure; `shared` and `unassigned` are listed because the client shows them as groups.
 */
export interface WorkspaceMembershipDTO {
    workspaces: { root: string; scope: WorkspaceScopeKind; name: string; parents?: string[] }[];
    membership: Record<string, string[]>;
    shared: string[];
    unassigned: string[];
    /** A usage's id to the definition it is typed by, resolved by the closure (never by name in a client). */
    definitionOf: Record<string, string>;
    missingSystem: boolean;
}

export function workspaceMembershipToDTO(result: WorkspaceMembership, model: MemoModel): WorkspaceMembershipDTO {
    const membership: Record<string, string[]> = {};
    for (const workspace of result.workspaces) {
        for (const id of workspace.members) (membership[id] ??= []).push(workspace.root);
    }
    return {
        workspaces: result.workspaces.map(workspace => ({
            root: workspace.root,
            scope: workspace.scope,
            name: model.elements.get(workspace.root)?.name ?? workspace.root,
            ...(workspace.parents.length > 0 ? { parents: [...workspace.parents] } : {}),
        })),
        membership,
        shared: [...result.shared],
        unassigned: [...result.unassigned],
        definitionOf: Object.fromEntries(result.definitionOf),
        missingSystem: result.missingSystem,
    };
}

/**
 * A workspace chosen to validate against (`memo validate --workspace`).
 *
 * `subjects` are the elements rules run ON. `foreign` are the elements that belong to some other
 * system's workspace and not to this one: a trace edge that touches one is not evidence for this
 * workspace. Elements no workspace holds, the system of systems' own and the shared ones are never
 * foreign, so a gap in the closure cannot turn into a false finding. The graph itself stays whole.
 */
export interface WorkspaceScope {
    root: string;
    scope: WorkspaceScopeKind;
    name: string;
    subjects: ReadonlySet<string>;
    foreign: ReadonlySet<string>;
}

export type WorkspaceSelection = { ok: true; scope: WorkspaceScope } | { ok: false; message: string };

/** Choose a workspace by its root's id, name or short id. An unknown or ambiguous request lists the candidates. */
export function selectWorkspace(
    model: MemoModel,
    membership: WorkspaceMembership,
    requested: string,
): WorkspaceSelection {
    const describe = (root: string) => `${model.elements.get(root)?.name ?? root} (${membership.workspaces.find(w => w.root === root)!.scope})`;
    const all = membership.workspaces.map(workspace => workspace.root);
    if (membership.missingSystem) {
        return { ok: false, message: `this model declares no System, so it has no workspace to validate; declare a part def that specializes System.` };
    }
    const names = (root: string): string[] => {
        const element = model.elements.get(root);
        return [root, element?.name, element?.shortId].filter((s): s is string => !!s).map(s => s.toLowerCase());
    };
    const wanted = requested.toLowerCase();
    const exact = all.filter(root => names(root).includes(wanted));
    const hits = exact.length > 0 ? exact : all.filter(root => names(root).some(name => name.split('::').pop() === wanted));
    if (hits.length !== 1) {
        const list = (hits.length > 1 ? hits : all).map(describe).join(', ');
        return { ok: false, message: `${hits.length > 1 ? `"${requested}" names more than one workspace` : `no workspace is named "${requested}"`}; choose one of: ${list}.` };
    }
    const workspace = membership.workspaces.find(w => w.root === hits[0])!;
    const foreign = new Set<string>();
    if (workspace.scope !== 'sos') {
        for (const id of membership.systems.keys()) {
            if (!workspace.members.has(id) && !membership.sos.has(id)) foreign.add(id);
        }
    }
    return {
        ok: true,
        scope: {
            root: workspace.root,
            scope: workspace.scope,
            name: model.elements.get(workspace.root)?.name ?? workspace.root,
            // The system of systems' workspace is where the whole picture is, so the elements no
            // workspace holds are judged here: a finding about an orphan must not read as clean.
            subjects: workspace.scope === 'sos' ? new Set([...workspace.members, ...membership.unassigned]) : workspace.members,
            foreign,
        },
    };
}
