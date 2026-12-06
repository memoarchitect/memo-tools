import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { healthHistory, mainBranch, mergesToMain } from '../operations/health-history.js';
import { buildAt } from '../model/pinned.js';
import { healthNumbers, healthTrend, type HealthHistory, type HealthNumbers } from '../model/model-health.js';
import type { MemoModelDTO } from '../model/semantic.js';
import { compilerConfigured, examplesPresent } from './helpers/compile-source.js';
import { createFamilyRepo, type FamilyRepo } from './helpers/pinned-repo.js';

// The Home's numbers: counted by one function, now and at each merge to the main line, and kept per commit.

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

describe.runIf(compilerConfigured && examplesPresent)('numbers at each merge to the main line', () => {
    let repo: FamilyRepo;
    const options = { config: { toolchain: { compiler: process.env.MEMO_TOOLCHAIN_COMPILER } } as never };

    beforeAll(() => {
        repo = createFamilyRepo();
        const branch = execFileSync('git', ['-C', repo.root, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim();
        execFileSync('git', ['-C', repo.root, 'config', 'memo.mainBranch', branch]);
    }, 180_000);
    afterAll(() => repo?.remove());

    it('reads the main line from git config, and lists only its merges', async () => {
        expect(await mainBranch(repo.root)).not.toBe('');
        expect((await mergesToMain(repo.root, await mainBranch(repo.root))).map(merge => merge.commit)).toEqual([repo.c7]);
        expect(await mergesToMain(repo.root, 'no-such-branch')).toEqual([]);
    });

    it('counts a merge with the build of that commit, and keeps the answer so it is not built again', async () => {
        const heard: string[] = [];
        const history = await healthHistory(repo.root, { ...options, onPoint: point => heard.push(point.commit) });
        expect(heard).toEqual([repo.c7]);
        const [point] = history.points;
        expect(point.unavailable).toBeUndefined();
        const built = await buildAt(repo.root, repo.c7, options);
        expect(point.numbers![''].elements).toBe(built.project.model.elements.size);
        expect(point.numbers![''].relationships).toBe(built.project.model.relationships.length);
        expect(Object.keys(point.numbers!).length).toBeGreaterThan(1);

        // The kept answer is what a second call returns, without building.
        const file = join(repo.root, '.memo', 'health', `${repo.c7}.json`);
        expect(existsSync(file)).toBe(true);
        const kept = JSON.parse(readFileSync(file, 'utf8'));
        kept.numbers[''].elements = -1;
        writeFileSync(file, JSON.stringify(kept));
        expect((await healthHistory(repo.root, options)).points[0].numbers![''].elements).toBe(-1);
        // Nothing of it shows in the person's git status.
        expect(execFileSync('git', ['-C', repo.root, 'status', '--porcelain', '--', '.memo/health'], { encoding: 'utf8' })).toBe('');
    }, 300_000);
});
