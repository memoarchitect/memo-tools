// ─── The model's numbers at each merge to the main line ──────────────────────
//
// The Home draws how the model has moved: its numbers at every merge to the main line, then now. A merge
// is built once, in the pinned worktree the Version selector also uses (model/pinned.ts), checked with
// `assessBuild` (the server's own check) and counted with `healthNumbers` (the Home's own count), and the
// answer is kept under `.memo/health/<commit>.json`: a commit never changes, so it is never built again.
//
// A merge that does not build with today's tools, or builds empty, is kept as unavailable with the reason,
// and is never plotted: a number that was not measured is not a zero.
//
// The main line is the branch `memo.mainBranch` names in the repository's git config, else `main`.
// ─────────────────────────────────────────────────────────────────────────────

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { loadMethodologyDescriptor, modelToDTO, type MEMOConfig } from '@memoarchitect/tools';
import { buildAt } from '../model/pinned.js';
import { healthNumbers, type HealthHistory, type HealthNumbers, type HealthPoint } from '../model/model-health.js';
import { workspaceMembershipToDTO } from '../model/workspace-membership.js';
import { assessBuild } from './model-assessment.js';

const git = promisify(execFile);

/** How many of the latest merges are drawn. */
export const HEALTH_MERGES = 12;

async function gitOut(cwd: string, args: string[]): Promise<string> {
    return (await git('git', ['-C', cwd, ...args], { maxBuffer: 16 * 1024 * 1024 })).stdout.trim();
}

/** The branch merges are read from: `memo.mainBranch` in git config, else `main`. */
export async function mainBranch(projectRoot: string): Promise<string> {
    try {
        return (await gitOut(projectRoot, ['config', '--get', 'memo.mainBranch'])) || 'main';
    } catch {
        return 'main';
    }
}

/** The latest merges on the main line, oldest first: the commits the main line took from other branches. */
export async function mergesToMain(projectRoot: string, branch: string, limit = HEALTH_MERGES): Promise<Omit<HealthPoint, 'numbers' | 'unavailable'>[]> {
    let out: string;
    try {
        out = await gitOut(projectRoot, ['log', '--first-parent', '--merges', `-n${limit}`, '--format=%H%x09%cI%x09%s', branch, '--']);
    } catch {
        return [];
    }
    return out.split('\n').filter(Boolean).map(line => {
        const [commit, date, ...subject] = line.split('\t');
        return { commit, date, subject: subject.join('\t') };
    }).reverse();
}

function cacheFile(projectRoot: string, commit: string): string {
    return join(projectRoot, '.memo', 'health', `${commit}.json`);
}

/** Build one commit and count it, whole and per workspace. */
export async function measureCommit(projectRoot: string, commit: string, config?: Partial<MEMOConfig>): Promise<Pick<HealthPoint, 'numbers' | 'unavailable'>> {
    try {
        const build = await buildAt(projectRoot, commit, { config });
        const { model, registries, resolution, api } = build.project;
        if (model.elements.size === 0) return { unavailable: 'The model built empty with today\'s tools.' };
        const methodology = await loadMethodologyDescriptor(build.projectDir, resolution, api);
        const { validation, completeness, membership } = assessBuild({ model, registries, resolution, methodology, api });
        const dto = modelToDTO(model, { workspaceMembership: membership ? workspaceMembershipToDTO(membership, model) : undefined });
        const numbers: Record<string, HealthNumbers> = { '': healthNumbers(dto, validation, completeness, null) };
        for (const workspace of dto.workspaceMembership?.workspaces ?? []) {
            numbers[workspace.root] = healthNumbers(dto, validation, completeness, workspace.root);
        }
        return { numbers };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { unavailable: message.split('\n')[0].slice(0, 300) };
    }
}

/**
 * The numbers at each of the latest merges to the main line, oldest first. A merge already measured is read
 * from its cache; the rest are built one at a time, and `onPoint` hears each as it is known.
 */
export async function healthHistory(projectRoot: string, options: {
    config?: Partial<MEMOConfig>;
    limit?: number;
    onPoint?: (point: HealthPoint) => void;
} = {}): Promise<HealthHistory> {
    const branch = await mainBranch(projectRoot);
    const merges = await mergesToMain(projectRoot, branch, options.limit);
    const points: HealthPoint[] = [];
    for (const merge of merges) {
        const file = cacheFile(projectRoot, merge.commit);
        let measured: Pick<HealthPoint, 'numbers' | 'unavailable'> | undefined;
        if (existsSync(file)) {
            try { measured = JSON.parse(readFileSync(file, 'utf8')); } catch { measured = undefined; }
        }
        if (!measured) {
            measured = await measureCommit(projectRoot, merge.commit, options.config);
            mkdirSync(join(projectRoot, '.memo', 'health'), { recursive: true });
            writeFileSync(file, `${JSON.stringify(measured)}\n`);
        }
        const point = { ...merge, ...measured };
        points.push(point);
        options.onPoint?.(point);
    }
    return { branch, points };
}
