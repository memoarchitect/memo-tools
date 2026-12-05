import type { MemoModelDTO } from './semantic.js';
import { indexKinds, kindConformsTo } from './relationship-legality.js';
export type OperationalWorkLevel = 'clinical' | 'operational';
export interface OperationalWriteContext {
    operation: 'context' | 'use-case' | 'workflow' | 'scenario' | 'step' | 'reuse-step' | 'sequence' | 'include' | 'link-workflow' | 'refine' | 'realize-flow' | 'perform-function' | 'performer' | 'fields' | 'actor' | 'unlink';
    level: OperationalWorkLevel;
    workspace?: string | null;
    homeId?: string;
    subjectId?: string;
    useCaseId?: string;
    workflowId?: string;
    scenarioId?: string;
    parentStepId?: string;
    sourceId?: string;
    targetId?: string;
    performerId?: string;
    scenarioKind?: 'nominal' | 'alternate';
    fields?: Record<string, string>;
    stepIds?: string[];
    /** For `unlink`: which link of the use case to remove, its actor or an included use case. */
    relation?: 'participatesIn' | 'includesStep';
    relatedSourceHashes?: Record<string, string>;
}
const kindIndexes = new WeakMap<MemoModelDTO, ReturnType<typeof indexKinds>>();
function kindsOf(model: MemoModelDTO) { let index = kindIndexes.get(model); if (!index) { index = indexKinds(model.registries?.kinds ?? []); kindIndexes.set(model, index); } return index; }
export function operationalConforms(model: MemoModelDTO, id: string, kind: string): boolean {
    return !!model.elements[id] && kindConformsTo(model.elements[id].kind, kind, kindsOf(model));
}
export function operationalWorkLevel(model: MemoModelDTO, id: string): OperationalWorkLevel | undefined {
    const declared = model.operationalLevels?.[id]; if (declared) return declared;
    const seen = new Set<string>(); let at: string | undefined = id;
    while (at && !seen.has(at)) {
        seen.add(at);
        if (operationalConforms(model, at, 'ClinicalUseCase') || operationalConforms(model, at, 'ClinicalWorkflow')) return 'clinical';
        if (operationalConforms(model, at, 'OperationalUseCase') || operationalConforms(model, at, 'OperationalWorkflow')) return 'operational';
        const element: MemoModelDTO['elements'][string] | undefined = model.elements[at];
        at = element?.owner ?? element?.parentAction;
    }
    return undefined;
}
export function operationalCatalog(model: MemoModelDTO, kind: string, workspace: string | null = null) {
    const registry = kindsOf(model);
    return Object.values(model.elements).filter(element => !element.isDefinition && kindConformsTo(element.kind, kind, registry)
        && (!workspace || model.workspaceMembership?.membership[element.id]?.includes(workspace)));
}
export function operationalChildren(model: MemoModelDTO, id: string) {
    return Object.values(model.elements).filter(element => (element.owner ?? element.parentAction) === id);
}
export function includedUseCases(model: MemoModelDTO, id: string) {
    return model.relationships.filter(edge => edge.type === 'includesStep' && edge.sourceId === id)
        .flatMap(edge => operationalConforms(model, edge.targetId, 'UseCase') ? [model.elements[edge.targetId]] : []);
}
export function workflowCases(model: MemoModelDTO, id: string) {
    return model.relationships.filter(edge => edge.type === 'realizesUseCase' && edge.sourceId === id).map(edge => edge.targetId);
}
export function wouldIncludeCycle(model: MemoModelDTO, parent: string, child: string): boolean {
    const seen = new Set<string>(); const queue = [child];
    while (queue.length) { const id = queue.pop()!; if (id === parent) return true; if (seen.has(id)) continue; seen.add(id); queue.push(...includedUseCases(model, id).map(useCase => useCase.id)); }
    return false;
}

// ─── The use-case tree ───────────────────────────────────────────────────────
//
// What a page lists of one level's operational work, and how it nests: a use case holds the use cases it includes
// and the workflows that realize it; a workflow holds its scenarios (nominal first); a step holds its sub-steps; and
// clinical work holds the operational work that realizes it. Clinical work belongs to no system, so it is listed
// whatever the workspace; operational work is listed when the chosen workspace holds it. `level` undefined lists the
// work no level is declared for. Guided Pathways and the Use Cases explorer both list from this, so they agree.
// ─────────────────────────────────────────────────────────────────────────────

export interface OperationalTreeKinds { subjectKind?: string; workflowKind?: string; scenarioKind?: string }
export interface OperationalTree {
    /** Each element's children, in order. */
    children: Map<string, string[]>;
    /** The use cases nothing listed includes. */
    roots: string[];
    /** Workflows that realize no use case. */
    unlinked: string[];
    /** Scenarios no workflow holds. */
    unplaced: string[];
    /** Everything reachable from the three lists above. */
    visible: Set<string>;
}

const CONTROL_NODE = /Fork|Join|Decision|Merge|InitialNode|FinalNode/;

export function operationalTree(model: MemoModelDTO, options: { level: OperationalWorkLevel | undefined; workspace: string | null; kinds?: OperationalTreeKinds }): OperationalTree {
    const { level, workspace, kinds = {} } = options;
    const scope = level === 'clinical' ? null : workspace;
    const atLevel = (id: string) => operationalWorkLevel(model, id) === level;
    const defaults = level === 'clinical' ? { subject: 'ClinicalUseCase', workflow: 'ClinicalWorkflow' }
        : level === 'operational' ? { subject: 'OperationalUseCase', workflow: 'OperationalWorkflow' } : { subject: 'UseCase', workflow: 'Workflow' };
    const useCases = operationalCatalog(model, kinds.subjectKind ?? defaults.subject, scope).filter(element => kinds.subjectKind || atLevel(element.id));
    const workflows = operationalCatalog(model, kinds.workflowKind ?? defaults.workflow, scope).filter(element => kinds.workflowKind || atLevel(element.id));
    const allWorkflows = operationalCatalog(model, 'Workflow');
    const nominalFirst = (a: string, b: string) => {
        const rank = (id: string) => (model.elements[id]?.attributes.scenarioKind ?? 'nominal') === 'nominal' ? 0 : 1;
        return rank(a) - rank(b) || (model.elements[a]?.name ?? a).localeCompare(model.elements[b]?.name ?? b);
    };
    const owned = new Map<string, MemoModelDTO['elements'][string][]>();
    for (const element of Object.values(model.elements)) {
        const owner = element.owner ?? element.parentAction;
        if (owner) { if (!owned.has(owner)) owned.set(owner, []); owned.get(owner)!.push(element); }
    }
    const children = new Map<string, string[]>();
    for (const element of Object.values(model.elements)) {
        let ids: string[] = [];
        if (operationalConforms(model, element.id, 'UseCase')) ids = [...includedUseCases(model, element.id).map(child => child.id),
            ...allWorkflows.filter(workflow => workflowCases(model, workflow.id).includes(element.id)).map(workflow => workflow.id)];
        else if (operationalConforms(model, element.id, 'Workflow')) ids = (owned.get(element.id) ?? [])
            .filter(child => operationalConforms(model, child.id, 'OperativeScenario')).map(child => child.id).sort(nominalFirst);
        else if (element.construct === 'action') ids = (owned.get(element.id) ?? [])
            .filter(child => child.construct === 'action' && !CONTROL_NODE.test(child.kind)).map(child => child.id);
        if (operationalWorkLevel(model, element.id) === 'clinical') ids.push(...model.relationships.filter(edge => edge.type === 'realizes'
            && edge.targetId === element.id && operationalWorkLevel(model, edge.sourceId) === 'operational'
            && ['UseCase', 'Workflow', 'OperativeScenario', 'OperativeAction'].some(kind => operationalConforms(model, element.id, kind) && operationalConforms(model, edge.sourceId, kind)))
            .map(edge => edge.sourceId));
        children.set(element.id, [...new Set(ids)]);
    }
    const own = new Set(useCases.map(useCase => useCase.id));
    const included = new Set(useCases.flatMap(useCase => includedUseCases(model, useCase.id).filter(child => own.has(child.id)).map(child => child.id)));
    const roots = useCases.filter(useCase => !included.has(useCase.id)).map(useCase => useCase.id);
    if (!roots.length && useCases.length) roots.push(...own);
    const unlinked = workflows.filter(workflow => !workflowCases(model, workflow.id).length).map(workflow => workflow.id);
    const unplaced = operationalCatalog(model, kinds.scenarioKind ?? 'OperativeScenario', scope)
        .filter(scenario => !operationalConforms(model, scenario.owner ?? scenario.parentAction ?? '', 'Workflow'))
        .filter(scenario => level === undefined ? !operationalWorkLevel(model, scenario.id) : !operationalWorkLevel(model, scenario.id) || atLevel(scenario.id))
        .map(scenario => scenario.id);
    const visible = new Set<string>();
    const queue = [...roots, ...unlinked, ...unplaced];
    while (queue.length) { const id = queue.pop()!; if (visible.has(id)) continue; visible.add(id); queue.push(...children.get(id) ?? []); }
    return { children, roots, unlinked, unplaced, visible };
}
