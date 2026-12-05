import { describe, expect, it } from 'vitest';
import type { MemoModelDTO } from '../model/semantic.js';
import { operationalTree } from '../model/operational-work.js';

// One tree for every page that lists use-case work: Guided Pathways and the Use Cases explorer both read it.
const el = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({ id, name: id, kind, attributes: {}, ...extra });
const edge = (type: string, sourceId: string, targetId: string) => ({ id: `${type}:${sourceId}:${targetId}`, type, sourceId, targetId });
const model = (): MemoModelDTO => ({
    elements: Object.fromEntries([
        el('clinCase', 'ClinicalUseCase'), el('clinSub', 'ClinicalUseCase'),
        el('mineCase', 'OperationalUseCase'), el('otherCase', 'OperationalUseCase'),
        el('mineFlow', 'OperationalWorkflow'), el('lonelyFlow', 'OperationalWorkflow'),
        el('alt', 'OperativeScenario', { owner: 'mineFlow', attributes: { scenarioKind: 'alternate' } }),
        el('nominal', 'OperativeScenario', { owner: 'mineFlow' }),
        el('plainCase', 'UseCase'),
    ].map(element => [element.id, element])),
    relationships: [edge('includesStep', 'clinCase', 'clinSub'), edge('realizesUseCase', 'mineFlow', 'mineCase'), edge('realizes', 'mineCase', 'clinCase')],
    registries: { kinds: [{ name: 'UseCase' }, { name: 'ClinicalUseCase', superType: 'UseCase' }, { name: 'OperationalUseCase', superType: 'UseCase' },
        { name: 'Workflow' }, { name: 'ClinicalWorkflow', superType: 'Workflow' }, { name: 'OperationalWorkflow', superType: 'Workflow' }, { name: 'OperativeScenario' }], relationships: [] },
    workspaceMembership: { workspaces: [{ root: 'SYS', scope: 'system' }], definitionOf: {}, unassigned: [],
        membership: { mineCase: ['SYS'], mineFlow: ['SYS'], lonelyFlow: ['SYS'], alt: ['SYS'], nominal: ['SYS'], plainCase: ['SYS'] } },
} as unknown as MemoModelDTO);

describe('operationalTree', () => {
    it('lists clinical work whatever the system, nesting what a use case includes and the work that realizes it', () => {
        const tree = operationalTree(model(), { level: 'clinical', workspace: 'SYS' });
        expect(tree.roots).toEqual(['clinCase']);
        expect(tree.children.get('clinCase')).toEqual(['clinSub', 'mineCase']);
    });
    it("lists the system's own operational work, a workflow's scenarios nominal first, and workflows that realize nothing", () => {
        const tree = operationalTree(model(), { level: 'operational', workspace: 'SYS' });
        expect(tree.roots).toEqual(['mineCase']);
        expect(tree.children.get('mineCase')).toEqual(['mineFlow']);
        expect(tree.children.get('mineFlow')).toEqual(['nominal', 'alt']);
        expect(tree.unlinked).toEqual(['lonelyFlow']);
        expect(tree.visible.has('otherCase')).toBe(false);
    });
    it('lists work no level is declared for apart', () => {
        expect(operationalTree(model(), { level: undefined, workspace: 'SYS' }).roots).toEqual(['plainCase']);
    });
});
