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
    group: { id: string; label: string | undefined };
    /** True on the first row of its group: the group's label is drawn above it. */
    firstInGroup: boolean;
    workflows: { workflow: MemoElement; scenarios: { scenario: MemoElement; views: DiagramDTO[] }[] }[];
    /** Scenarios under the use case, across its workflows. */
    scenarioCount: number;
}

/**
 * The use cases to list for `workspace` (null: the whole model), grouped and nested, each with its workflows and
 * their scenarios, nominal first. `search` keeps a use case when it, a workflow or a scenario matches by name or kind.
 * `levelLabel` is the method's word for a level (Guided Pathways' task labels).
 */
export function useCaseListView(model: MemoModelDTO, options: {
    workspace: string | null; search?: string; levelLabel?: (level: OperationalLevel) => string;
}): UseCaseListRow[] {
    const { workspace, search = '', levelLabel } = options;
    const tree = operationalTree(model, { level: 'operational', workspace });
    const inScope = (id: string) => operationalWorkLevel(model, id) === 'clinical'
        || !workspace || !!model.workspaceMembership?.membership[id]?.includes(workspace);
    const ids = operationalCatalog(model, 'UseCase').map(element => element.id).filter(inScope);
    const groups = groupUseCases(ids, model.relationships.filter(edge => edge.type === 'includesStep'),
        model.workspaceMembership, id => model.elements[id]?.name ?? id, id => model.operationalLevels?.[id] ?? operationalWorkLevel(model, id), levelLabel);
    const query = search.trim().toLowerCase();
    const matches = (element: MemoElement) => !query || element.name.toLowerCase().includes(query) || element.kind.toLowerCase().includes(query);
    const ofKind = (ids: readonly string[], kind: string) => ids.filter(id => operationalConforms(model, id, kind)).map(id => model.elements[id]);
    const rows: UseCaseListRow[] = [];
    for (const group of groups) {
        for (const entry of group.entries) {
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
            const row: UseCaseListRow = {
                useCase, depth: entry.depth, group: { id: group.id, label: group.label }, firstInGroup: false, workflows,
                scenarioCount: workflows.reduce((total, { scenarios }) => total + scenarios.length, 0),
            };
            if (matches(useCase) || workflows.some(({ workflow, scenarios }) => matches(workflow) || scenarios.some(({ scenario }) => matches(scenario)))) rows.push(row);
        }
    }
    // A search can drop a group's first row: the label goes on the first row left.
    return rows.map((row, index) => ({ ...row, firstInGroup: index === 0 || rows[index - 1].group.id !== row.group.id }));
}
