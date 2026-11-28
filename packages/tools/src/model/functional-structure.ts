import type { MemoModelDTO } from './semantic.js';
import { functionalScopes } from './functional-scope.js';
import { canonicalFunctionId } from './functional-work.js';
import { indexKinds, kindConformsTo } from './relationship-legality.js';

/**
 * The function trees a system has, and the functions in them. A tree is a system's when its top function is given
 * to that system directly: a FunctionalRoot from the system, or an allocation to the system's usage. A function
 * further down being allocated somewhere never makes the whole tree that system's, and nothing is inferred: a tree
 * no one gave to a system belongs to none.
 */
export function functionalStructure(model: MemoModelDTO, workspace: string) {
    const trees = functionTrees(model).filter(tree => tree.systems.includes(workspace));
    const roots = model.relationships.filter(edge => edge.type === 'functionalRoot' && edge.sourceId === workspace);
    const explicit = roots.length === 1 ? model.elements[roots[0].targetId] : undefined;
    const root = explicit ?? (trees.length === 1 ? trees[0].root : undefined);
    const members = treeMembers(model, trees.map(tree => tree.root.id));
    return { roots, root, trees, members, candidates: [] as MemoModelDTO['elements'][string][], adoptable: undefined as MemoModelDTO['elements'][string] | undefined, home: root ?? model.elements[workspace] };
}

/** The systems a top function is given to directly: an explicit FunctionalRoot, or an allocation to a system's usage. */
function directSystems(model: MemoModelDTO, id: string): string[] {
    const systems = new Set((model.workspaceMembership?.workspaces ?? []).map(entry => entry.root));
    const definitionOf = model.workspaceMembership?.definitionOf ?? {};
    const found = new Set<string>();
    for (const edge of model.relationships) {
        if (edge.type === 'functionalRoot' && edge.targetId === id && systems.has(edge.sourceId)) found.add(edge.sourceId);
        if (edge.type === 'allocatedTo' && edge.sourceId === id) {
            if (systems.has(edge.targetId)) found.add(edge.targetId);
            else if (systems.has(definitionOf[edge.targetId] ?? '')) found.add(definitionOf[edge.targetId]);
        }
    }
    return [...found];
}

/** Every system function below the given top functions, the tops included. */
export function treeMembers(model: MemoModelDTO, tops: readonly string[]): Set<string> {
    const scopes = functionalScopes(model);
    const children = new Map<string, string[]>();
    for (const [id, parents] of scopes.parents) for (const parent of parents) children.set(parent, [...(children.get(parent) ?? []), id]);
    const members = new Set<string>(); const queue = [...tops];
    for (let i = 0; i < queue.length; i++) { const id = queue[i]; if (members.has(id)) continue; members.add(id); queue.push(...(children.get(id) ?? [])); }
    return members;
}

/**
 * Every function tree in the model: each top system function (one no other function contains), its size,
 * its depth, and the systems it is given to directly (see `functionalStructure`). A tree no system has is what a system with no
 * functions can take as its own.
 */
export function functionTrees(model: MemoModelDTO) {
    const registry = indexKinds(model.registries?.kinds ?? []);
    const scopes = functionalScopes(model);
    const systemFunctions = [...scopes.functions].filter(id => {
        const element = model.elements[id];
        return !!element && !element.isDefinition && element.attributes?.isDefinition !== 'true'
            && kindConformsTo(element.kind, 'SystemFunction', registry) && canonicalFunctionId(model, id) === id;
    });
    const children = new Map<string, string[]>();
    for (const id of systemFunctions) for (const parent of scopes.parents.get(id) ?? []) children.set(parent, [...(children.get(parent) ?? []), id]);
    const measure = (id: string) => {
        let size = 0, depth = 0; const seen = new Set<string>(); const queue: [string, number][] = [[id, 1]];
        for (let i = 0; i < queue.length; i++) {
            const [next, level] = queue[i]; if (seen.has(next)) continue; seen.add(next);
            size++; depth = Math.max(depth, level);
            for (const child of children.get(next) ?? []) queue.push([child, level + 1]);
        }
        return { size, depth };
    };
    return systemFunctions.filter(id => !(scopes.parents.get(id)?.size)).map(id => ({
        root: model.elements[id], ...measure(id), systems: directSystems(model, id), allocatedInside: allocatedInside(model, id),
    }));
}

/**
 * The systems a function of the tree is allocated inside, at any depth, with the parts it is allocated to. This
 * never makes the tree a system's (see `functionalStructure`); it says which system already uses those functions.
 */
function allocatedInside(model: MemoModelDTO, top: string): { system: string; functionId: string; partId: string }[] {
    const members = treeMembers(model, [top]);
    const membership = model.workspaceMembership?.membership ?? {};
    const systems = new Set((model.workspaceMembership?.workspaces ?? []).map(entry => entry.root));
    const found: { system: string; functionId: string; partId: string }[] = [];
    for (const edge of model.relationships) {
        if (edge.type !== 'allocatedTo' || !members.has(edge.sourceId)) continue;
        for (const system of membership[edge.targetId] ?? []) {
            if (systems.has(system) && system !== edge.targetId) found.push({ system, functionId: edge.sourceId, partId: edge.targetId });
        }
    }
    return found;
}
