// ─── The use-case list a page shows ──────────────────────────────────────────
//
// The view data for a list of use cases, ready to draw: which use cases show for the chosen system, in which group,
// at what depth, with their workflows, scenarios and the views of each. The page draws it and decides nothing.
//
// Which use cases: clinical work always (it belongs to no system), the rest when the chosen system holds it
// (operationalTree's rule). Groups (groupUseCases): clinical use cases first, as their own group; the use cases they
// include nest under them, and an included case is not also listed at the top. The rest are listed under the system
// (or system of systems) that holds them, from the workspace membership. A model with no level declared, or with no
// System, still lists what it has in one flat group, and a case nothing holds is listed last rather than hidden.
// ─────────────────────────────────────────────────────────────────────────────

import type { MemoElement, MemoModelDTO, DiagramDTO } from './semantic.js';
import type { WorkspaceMembershipDTO } from './workspace-membership.js';
import type { OperationalLevel } from './operational-level.js';
import { operationalCatalog, operationalConforms, operationalTree, operationalWorkLevel } from './operational-work.js';

export interface UseCaseEntry { id: string; depth: number }
export interface UseCaseGroup {
    id: string;
    /** Undefined for the flat group of a model with no System. */
    label: string | undefined;
    entries: UseCaseEntry[];
}

export function groupUseCases(
    useCaseIds: readonly string[],
    includes: readonly { sourceId: string; targetId: string }[],
    membership: WorkspaceMembershipDTO | undefined,
    nameOf: (id: string) => string,
    levelOf: (id: string) => OperationalLevel | undefined = () => undefined,
    /** The word for a level: the label of the method task that works at it. */
    levelLabel: (level: OperationalLevel) => string = level => level.charAt(0).toUpperCase() + level.slice(1),
): UseCaseGroup[] {
    const ids = new Set(useCaseIds);
    const children = new Map<string, string[]>();
    const included = new Set<string>();
    for (const edge of includes) {
        if (!ids.has(edge.sourceId) || !ids.has(edge.targetId)) continue;
        children.set(edge.sourceId, [...(children.get(edge.sourceId) ?? []), edge.targetId]);
        included.add(edge.targetId);
    }
    const emitted = new Set<string>();
    const walk = (id: string, depth: number, into: UseCaseEntry[], path: Set<string>) => {
        // A case is listed once: where it is first reached, under the case that includes it.
        if (path.has(id) || emitted.has(id)) return;
        emitted.add(id);
        into.push({ id, depth });
        for (const child of [...(children.get(id) ?? [])].sort((a, b) => nameOf(a).localeCompare(nameOf(b)))) {
            walk(child, depth + 1, into, new Set(path).add(id));
        }
    };
    const rooted = (roots: string[]): UseCaseEntry[] => {
        const entries: UseCaseEntry[] = [];
        for (const id of [...roots].sort((a, b) => nameOf(a).localeCompare(nameOf(b)))) walk(id, 0, entries, new Set());
        return entries;
    };

    const clinical = useCaseIds.filter(id => !included.has(id) && levelOf(id) === 'clinical');
    const groups: UseCaseGroup[] = [];
    if (clinical.length > 0) groups.push({ id: 'clinical', label: levelLabel('clinical'), entries: rooted(clinical) });
    const rest = useCaseIds.filter(id => !emitted.has(id) && !clinical.includes(id));

    if (!membership || membership.missingSystem) {
        const entries = rooted(rest.filter(id => !included.has(id)));
        const remaining = rooted(rest.filter(id => !emitted.has(id)));
        const label = clinical.length > 0 ? levelLabel('operational') : undefined;
        if (entries.length + remaining.length > 0 || groups.length === 0) groups.push({ id: 'all', label, entries: [...entries, ...remaining] });
        return groups;
    }

    const scopeOf = new Map(membership.workspaces.map(workspace => [workspace.root, workspace]));
    const heldBy = (id: string) => (membership.membership[id] ?? []).map(root => scopeOf.get(root)).filter(Boolean) as { root: string; scope: string; name: string }[];

    // A case is listed under the system that holds it, or under the system of systems when only that does.
    const bySystem = new Map<string, string[]>();
    const orphans: string[] = [];
    for (const id of rest) {
        if (included.has(id)) continue;
        const held = heldBy(id);
        const homes = held.some(w => w.scope === 'system') ? held.filter(w => w.scope === 'system') : held.filter(w => w.scope === 'sos');
        if (homes.length === 0) { orphans.push(id); continue; }
        for (const home of homes) bySystem.set(home.root, [...(bySystem.get(home.root) ?? []), id]);
    }
    const order = (root: string) => `${scopeOf.get(root)!.scope === 'sos' ? '0' : '1'}${scopeOf.get(root)!.name}`;
    for (const [root, roots] of [...bySystem].sort(([a], [b]) => order(a).localeCompare(order(b)))) {
        groups.push({ id: `system:${root}`, label: scopeOf.get(root)!.name, entries: rooted(roots) });
    }
    // What nothing holds comes first, with the cases it includes nested under it. Anything still unlisted
    // after that (included only by a case outside the list) is not hidden; it is listed last, once.
    const unassigned = rooted(orphans);
    unassigned.push(...rooted(useCaseIds.filter(id => !emitted.has(id))));
    if (unassigned.length > 0) groups.push({ id: 'unassigned', label: 'Unassigned', entries: unassigned });
    return groups;
}


export interface UseCaseListRow {
    useCase: MemoElement;
    depth: number;
    /** The folder the row is drawn in. */
    group: { id: string; label: string | undefined };
    /** True on the first row of its folder. */
    firstInGroup: boolean;
    workflows: { workflow: MemoElement; scenarios: { scenario: MemoElement; views: DiagramDTO[] }[] }[];
    /** Scenarios under the use case, across its workflows. */
    scenarioCount: number;
}

/** A folder of the list: one kind of use case the ontology declares, or the system that holds some of them. */
export interface UseCaseFolder {
    id: string;
    /** The ontology's word for what the folder holds ("Clinical use case"), or the system's name. */
    label: string;
    /** The use cases in the folder and its sub-folders. */
    count: number;
    rows: UseCaseListRow[];
    folders: UseCaseFolder[];
}

const USE_CASE = 'UseCase';

/**
 * The use cases to list for `workspace` (null: the whole model), in folders the ontology gives: one per kind of use
 * case it declares directly under UseCase (Clinical use case, Operational use case, and any an extension adds), named
 * by the kind's label, in the ontology's order. In a folder a use case nests under the one that includes it. With no
 * system chosen, a folder splits by the system that holds its cases; with one chosen, it does not repeat it. Each row
 * carries its workflows and their scenarios, nominal first, with their views. `search` keeps a use case when it, a
 * workflow or a scenario matches by name or kind, and drops a folder left empty.
 */
export function useCaseListView(model: MemoModelDTO, options: { workspace: string | null; search?: string }): UseCaseFolder[] {
    const { workspace, search = '' } = options;
    const tree = operationalTree(model, { level: 'operational', workspace });
    const kinds = model.registries?.kinds ?? [];
    const inScope = (id: string) => operationalWorkLevel(model, id) === 'clinical'
        || !workspace || !!model.workspaceMembership?.membership[id]?.includes(workspace);
    const ids = operationalCatalog(model, USE_CASE).map(element => element.id).filter(inScope);
    const query = search.trim().toLowerCase();
    const matches = (element: MemoElement) => !query || element.name.toLowerCase().includes(query) || element.kind.toLowerCase().includes(query);
    const ofKind = (list: readonly string[], kind: string) => list.filter(id => operationalConforms(model, id, kind)).map(id => model.elements[id]);
    const nameOf = (id: string) => model.elements[id]?.name ?? id;

    const rowsOf = (entries: readonly UseCaseEntry[], group: { id: string; label: string | undefined }): UseCaseListRow[] => {
        const rows: UseCaseListRow[] = [];
        for (const entry of entries) {
            const useCase = model.elements[entry.id];
            if (!useCase) continue;
            const workflows = ofKind(tree.children.get(useCase.id) ?? [], 'Workflow').map(workflow => ({
                workflow,
                scenarios: ofKind(tree.children.get(workflow.id) ?? [], 'OperativeScenario').map(scenario => ({
                    scenario,
                    // A view shows a scenario when it names it: an authored reference, never inferred.
                    views: (model.diagrams ?? []).filter(diagram => diagram.scenarioIds?.includes(scenario.id)),
                })),
            }));
            if (!(matches(useCase) || workflows.some(({ workflow, scenarios }) => matches(workflow) || scenarios.some(({ scenario }) => matches(scenario))))) continue;
            rows.push({ useCase, depth: entry.depth, group, firstInGroup: rows.length === 0, workflows,
                scenarioCount: workflows.reduce((total, { scenarios }) => total + scenarios.length, 0) });
        }
        return rows;
    };
    const countOf = (folder: Omit<UseCaseFolder, 'count'>): number => folder.rows.length + folder.folders.reduce((total, sub) => total + countOf(sub), 0);
    const folderOf = (id: string, label: string, members: readonly string[]): UseCaseFolder | undefined => {
        const inside = new Set(members);
        const includes = model.relationships.filter(edge => edge.type === 'includesStep' && inside.has(edge.sourceId) && inside.has(edge.targetId));
        // A chosen system is not repeated as a folder: its cases are listed straight in the kind's folder.
        const groups = groupUseCases(members, includes, workspace ? undefined : model.workspaceMembership, nameOf);
        const split = groups.length > 1 || groups.some(group => group.label);
        const folder = split
            ? { id, label, rows: [], folders: groups.flatMap(group => {
                const rows = rowsOf(group.entries, { id: `${id}/${group.id}`, label: group.label });
                return rows.length ? [{ id: `${id}/${group.id}`, label: group.label ?? label, rows, folders: [], count: rows.length }] : [];
            }) }
            : { id, label, rows: rowsOf(groups[0]?.entries ?? [], { id, label }), folders: [] };
        const count = countOf(folder);
        return count > 0 ? { ...folder, count } : undefined;
    };

    // The kinds the ontology declares directly under UseCase, in its order; a case none of them takes keeps UseCase's.
    const folderKinds = kinds.filter(kind => kind.superType === USE_CASE);
    // The list is of use cases already: a folder drops the parent's word ("Clinical use case" → "Clinical").
    const parentLabel = (kinds.find(kind => kind.name === USE_CASE)?.label || USE_CASE.replace(/(?<=[a-z])(?=[A-Z])/g, ' ')).toLowerCase();
    const short = (label: string) => {
        const lower = label.toLowerCase();
        const cut = lower.endsWith(` ${parentLabel}`) ? label.slice(0, -parentLabel.length - 1).trim() : label;
        return cut || label;
    };
    const placed = new Set<string>();
    const folders: UseCaseFolder[] = [];
    for (const kind of folderKinds) {
        const members = ids.filter(id => !placed.has(id) && operationalConforms(model, id, kind.name));
        members.forEach(id => placed.add(id));
        const folder = folderOf(`kind:${kind.name}`, short(kind.label || kind.name), members);
        if (folder) folders.push(folder);
    }
    const rest = ids.filter(id => !placed.has(id));
    const restLabel = kinds.find(kind => kind.name === USE_CASE)?.label || USE_CASE;
    const restFolder = folderOf(`kind:${USE_CASE}`, restLabel, rest);
    if (restFolder) folders.push(restFolder);
    return folders;
}
