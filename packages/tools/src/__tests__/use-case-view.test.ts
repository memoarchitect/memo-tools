import { describe, expect, it } from 'vitest';
import type { MemoModelDTO } from '../model/semantic.js';
import type { WorkspaceMembershipDTO } from '../model/workspace-membership.js';
import { groupUseCases, useCaseListView } from '../model/use-case-view.js';

// The use-case list a page shows: grouped, nested and filled in here; the page draws it (model/use-case-view.ts).
const membership: WorkspaceMembershipDTO = {
    workspaces: [
        { root: 'Lab', scope: 'sos', name: 'Lab' }, { root: 'Mapping', scope: 'system', name: 'Mapping' },
        { root: 'Recording', scope: 'system', name: 'Recording' },
    ],
    membership: {
        Lab: ['Lab'], 'Lab::mapping': ['Lab'], 'Lab::recording': ['Lab'], ucProcedure: ['Lab'],
        Mapping: ['Mapping'], 'Mapping::isolation': ['Mapping'], 'Mapping::engine': ['Mapping'], ucMap: ['Mapping'],
        Recording: ['Recording'], 'Recording::isolation': ['Recording'], ucRecord: ['Recording'], ucStandalone: ['Recording'],
        Isolation: ['Mapping', 'Recording'],
    },
    shared: ['Isolation'],
    unassigned: ['stray'],
    definitionOf: {
        'Lab::mapping': 'Mapping', 'Lab::recording': 'Recording', 'Mapping::isolation': 'Isolation',
        'Recording::isolation': 'Isolation', 'Mapping::engine': 'Isolation',
    },
    missingSystem: false,
};

describe('use case groups', () => {
    const ids = ['ucProcedure', 'ucMap', 'ucRecord', 'ucStandalone'];
    const includes = [
        { sourceId: 'ucProcedure', targetId: 'ucMap' }, { sourceId: 'ucProcedure', targetId: 'ucRecord' },
    ];

    it('lists the clinical case first, with the system use cases it includes nested, and the rest under their system', () => {
        const level = (id: string) => (id === 'ucProcedure' ? 'clinical' : 'operational') as 'clinical' | 'operational';
        const groups = groupUseCases(ids, includes, membership, id => id, level);
        expect(groups.map(g => g.label)).toEqual(['Clinical', 'Recording']);
        expect(groups[0].entries).toEqual([
            { id: 'ucProcedure', depth: 0 }, { id: 'ucMap', depth: 1 }, { id: 'ucRecord', depth: 1 },
        ]);
        // An included case is not also listed at the top of its system.
        expect(groups[1].entries).toEqual([{ id: 'ucStandalone', depth: 0 }]);
    });

    it('lists a case that only the system of systems holds under that system of systems, not as a clinical case', () => {
        // No level is declared here: the level comes from the type, and membership only says where a case is held.
        const groups = groupUseCases(ids, includes, membership, id => id);
        expect(groups.map(g => g.label)).toEqual(['Lab', 'Recording']);
        expect(groups[0].entries[0]).toEqual({ id: 'ucProcedure', depth: 0 });
    });

    it('is one flat group in a model with no System', () => {
        const groups = groupUseCases(ids, includes, { ...membership, missingSystem: true }, id => id);
        expect(groups).toHaveLength(1);
        expect(groups[0].label).toBeUndefined();
        expect(groups[0].entries.map(e => e.id)).toEqual(['ucProcedure', 'ucMap', 'ucRecord', 'ucStandalone']);
    });

    it('puts the clinical group first, then the system cases, in a model with no System', () => {
        const level = (id: string) => (id === 'ucProcedure' ? 'clinical' : 'operational') as 'clinical' | 'operational';
        const groups = groupUseCases(ids, includes, { ...membership, missingSystem: true }, id => id, level);
        expect(groups.map(g => g.label)).toEqual(['Clinical', 'Operational']);
        expect(groups[1].entries.map(e => e.id)).toEqual(['ucStandalone']);
    });

    it('lists a nested catalog once each when nothing holds it, as one tree', () => {
        // A master that includes groups that include indications, in a model whose use cases belong to no workspace.
        const catalog = ['master', 'groupA', 'groupB', 'a1', 'a2', 'b1'];
        const tree = [
            { sourceId: 'master', targetId: 'groupA' }, { sourceId: 'master', targetId: 'groupB' },
            { sourceId: 'groupA', targetId: 'a1' }, { sourceId: 'groupA', targetId: 'a2' }, { sourceId: 'groupB', targetId: 'b1' },
        ];
        const [group, ...rest] = groupUseCases(catalog, tree, { ...membership, membership: {} }, id => id);
        expect(rest).toEqual([]);
        expect(group.entries).toEqual([
            { id: 'master', depth: 0 }, { id: 'groupA', depth: 1 }, { id: 'a1', depth: 2 }, { id: 'a2', depth: 2 },
            { id: 'groupB', depth: 1 }, { id: 'b1', depth: 2 },
        ]);
    });

    it('lists a case included by two parents once', () => {
        const [group] = groupUseCases(['p', 'q', 'shared'], [
            { sourceId: 'p', targetId: 'shared' }, { sourceId: 'q', targetId: 'shared' },
        ], { ...membership, membership: {} }, id => id);
        expect(group.entries.map(entry => entry.id)).toEqual(['p', 'shared', 'q']);
    });

    it('never hides a use case nothing holds', () => {
        const groups = groupUseCases([...ids, 'ucLost'], includes, membership, id => id);
        expect(groups.at(-1)).toMatchObject({ label: 'Unassigned', entries: [{ id: 'ucLost', depth: 0 }] });
    });
});

describe('the use-case list view', () => {
    const el = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({ id, name: id, kind, attributes: {}, ...extra });
    const edge = (type: string, sourceId: string, targetId: string) => ({ id: `${type}:${sourceId}:${targetId}`, type, sourceId, targetId });
    const model = {
        elements: Object.fromEntries([
            el('clinCase', 'ClinicalUseCase'), el('mineCase', 'OperationalUseCase'), el('otherCase', 'OperationalUseCase'),
            el('mineFlow', 'OperationalWorkflow'),
            el('alt', 'OperativeScenario', { owner: 'mineFlow', attributes: { scenarioKind: 'alternate' } }), el('nominal', 'OperativeScenario', { owner: 'mineFlow' }),
        ].map(element => [element.id, element])),
        relationships: [edge('realizesUseCase', 'mineFlow', 'mineCase')],
        diagrams: [{ id: 'seq', name: 'seq', viewpointId: 'v', diagramType: 'sd', elementIds: [], auto: false, scenarioIds: ['nominal'] }],
        registries: { kinds: [{ name: 'UseCase', label: 'Use case' }, { name: 'ClinicalUseCase', label: 'Clinical use case', superType: 'UseCase' }, { name: 'OperationalUseCase', label: 'Operational use case', superType: 'UseCase' },
            { name: 'Workflow' }, { name: 'OperationalWorkflow', superType: 'Workflow' }, { name: 'OperativeScenario' }], relationships: [] },
        workspaceMembership: { workspaces: [{ root: 'SYS', scope: 'system', name: 'The system' }, { root: 'OTHER', scope: 'system', name: 'Other' }], definitionOf: {}, unassigned: [],
            membership: { mineCase: ['SYS'], mineFlow: ['SYS'], alt: ['SYS'], nominal: ['SYS'], otherCase: ['OTHER'] } },
    } as unknown as MemoModelDTO;

    it('folds the use cases into one folder per kind the ontology declares under UseCase, named by its label without the parent\'s word', () => {
        const folders = useCaseListView(model, { workspace: 'SYS' });
        expect(folders.map(folder => [folder.label, folder.count, folder.folders.length])).toEqual([['Clinical', 1, 0], ['Operational', 1, 0]]);
        expect(folders[1].rows.map(row => row.useCase.id)).toEqual(['mineCase']);
    });
    it('gives each row its workflows, scenarios nominal first, and their views', () => {
        const [row] = useCaseListView(model, { workspace: 'SYS' })[1].rows;
        const [flow] = row.workflows;
        expect(flow.workflow.id).toBe('mineFlow');
        expect(flow.scenarios.map(({ scenario, views }) => [scenario.id, views.map(view => view.id)])).toEqual([['nominal', ['seq']], ['alt', []]]);
        expect(row.scenarioCount).toBe(2);
    });
    it('splits a folder by the system that holds its cases only when no system is chosen', () => {
        const [, operational] = useCaseListView(model, { workspace: null });
        expect(operational.rows).toEqual([]);
        expect(operational.folders.map(folder => [folder.label, folder.rows.map(row => row.useCase.id)])).toEqual([['Other', ['otherCase']], ['The system', ['mineCase']]]);
    });
    it('keeps a use case whose scenario matches the search and drops the folders left empty', () => {
        const folders = useCaseListView(model, { workspace: 'SYS', search: 'nomin' });
        expect(folders.map(folder => [folder.label, folder.rows.map(row => row.useCase.id)])).toEqual([['Operational', ['mineCase']]]);
    });
});
