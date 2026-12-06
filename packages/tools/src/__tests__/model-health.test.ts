import { describe, expect, it } from 'vitest';
import { healthNumbers, healthTrend, type HealthHistory, type HealthNumbers } from '../model/model-health.js';
import type { MemoModelDTO } from '../model/semantic.js';

// The Home's numbers: counted by one function, and a change and a line read from a history of them.

const element = (id: string) => ({ id, name: id, kind: 'Part', layer: '', file: '', attributes: {} });
const model = (): MemoModelDTO => ({
    elements: { a: element('a'), b: element('b'), c: element('c') },
    relationships: [
        { id: 'r1', type: 'satisfy', sourceId: 'a', targetId: 'b' },
        { id: 'r2', type: 'satisfy', sourceId: 'b', targetId: 'c' },
    ],
    workspaceMembership: {
        workspaces: [{ root: 'S', scope: 'system', name: 'S' }],
        membership: { a: ['S'], b: ['S'] }, shared: [], unassigned: ['c'], definitionOf: {}, missingSystem: false,
    },
} as unknown as MemoModelDTO);

describe('the Home\'s numbers', () => {
    it('count the whole model, or a workspace with its own problems and the relationships inside it', () => {
        const validation = { violations: [1, 2, 3], byWorkspace: { S: { violations: [1] } } };
        expect(healthNumbers(model(), validation, { overall: 95.6 }, null)).toEqual({ elements: 3, relationships: 2, completeness: 96, problems: 3 });
        expect(healthNumbers(model(), validation, { overall: 95.6 }, 'S')).toEqual({ elements: 2, relationships: 1, completeness: 96, problems: 1 });
        // A workspace the model no longer has is the whole model, as the pages show it.
        expect(healthNumbers(model(), validation, { overall: 95.6 }, 'gone').elements).toBe(3);
    });

    it('averages the layers\' percentages when no overall is given', () => {
        expect(healthNumbers(model(), null, { layers: [{ percentage: 80 }, { percentage: 91 }] }, null).completeness).toBe(86);
    });

    it('measure a change from the latest merge that has numbers, and never plot one that does not', () => {
        const at = (elements: number): HealthNumbers => ({ elements, relationships: 0, completeness: 50, problems: 4 });
        const history: HealthHistory = {
            branch: 'main',
            points: [
                { commit: '1', date: '', subject: '', numbers: { '': at(10) } },
                { commit: '2', date: '', subject: '', numbers: { '': at(12), S: at(5) } },
                { commit: '3', date: '', subject: '', unavailable: 'did not build' },
            ],
        };
        const trend = healthTrend(at(15), history, null);
        expect(trend.since?.commit).toBe('2');
        expect(trend.change).toEqual({ elements: 3, relationships: 0, completeness: 0, problems: 0 });
        expect(trend.series.elements).toEqual([10, 12, 15]);
        expect(healthTrend(at(7), history, 'S').series.elements).toEqual([5, 7]);
        expect(healthTrend(at(7), { branch: 'main', points: [] }, null)).toEqual({
            since: undefined, change: undefined, series: { elements: [7], relationships: [0], completeness: [50], problems: [4] },
        });
    });
});
