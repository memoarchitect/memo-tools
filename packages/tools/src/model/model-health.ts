// ─── The model's numbers, now and at each merge to the main line ─────────────
//
// The Home's four numbers (elements, relationships, completeness, open problems) are counted here and
// nowhere else, for the whole model or one workspace, so a change ("+42 since the last merge to the main line") is a
// difference of two equal sums. Where the past numbers come from is on the board (KANBAN.md, "Home numbers
// over time"): recorded in a MEMO yaml file and read from its history on the branch the project's settings name as its main line. Browser-safe: it reads the DTO.
//
// A workspace shows the elements memo-tools placed in it (`workspaceMembership`), with the Unassigned
// group in the system of systems, refined for functions as the functional pages show them. A
// relationship is counted when both of its ends are. Its problems are the ones memo-tools found for
// that workspace (`byWorkspace`), never the whole list filtered by element. Completeness is the model's.
// ─────────────────────────────────────────────────────────────────────────────

import type { MemoModelDTO } from './semantic.js';
import type { WorkspaceMembershipDTO } from './workspace-membership.js';
import { functionalDisplayIds } from './functional-scope.js';

export interface HealthNumbers {
    elements: number;
    relationships: number;
    /** Percent, 0–100, rounded. */
    completeness: number;
    problems: number;
}

/** The ids a workspace holds as memo-tools placed them, or undefined when the whole model is shown. */
export function idsInWorkspace(membership: WorkspaceMembershipDTO | undefined, workspace: string | null): Set<string> | undefined {
    if (!workspace || !membership) return undefined;
    const chosen = membership.workspaces.find(candidate => candidate.root === workspace);
    if (!chosen) return undefined;
    const ids = new Set<string>();
    for (const [id, roots] of Object.entries(membership.membership)) {
        if (roots.includes(workspace)) ids.add(id);
    }
    if (chosen.scope === 'sos') for (const id of membership.unassigned) ids.add(id);
    return ids;
}

/** The ids a workspace shows (its members, functions as the functional pages show them), or undefined for the whole model. */
export function workspaceElementIds(model: MemoModelDTO, workspace: string | null): Set<string> | undefined {
    const raw = idsInWorkspace(model.workspaceMembership, workspace);
    return raw && workspace ? functionalDisplayIds(model, workspace, raw) : undefined;
}

/** The completeness the model reports, as a whole percent. */
export function completenessPercent(completeness: { overall?: number; layers?: readonly { percentage?: number }[] } | null | undefined): number {
    if (typeof completeness?.overall === 'number') return Math.round(completeness.overall);
    const layers = completeness?.layers ?? [];
    if (layers.length === 0) return 0;
    return Math.round(layers.reduce((sum, layer) => sum + (layer.percentage || 0), 0) / layers.length);
}

/** The validation a workspace shows: memo-tools' own for it, or the whole one. */
export function validationForWorkspace<T extends { byWorkspace?: Record<string, unknown> }>(validation: T | null, workspace: string | null): T | null {
    return ((workspace && validation?.byWorkspace?.[workspace]) as T | undefined) || validation;
}

/** The four numbers, for the whole model (`workspace` null) or one workspace. */
export function healthNumbers(
    model: MemoModelDTO,
    validation: { violations?: readonly unknown[]; byWorkspace?: Record<string, { violations?: readonly unknown[] }> } | null,
    completeness: { overall?: number; layers?: readonly { percentage?: number }[] } | null,
    workspace: string | null,
): HealthNumbers {
    const ids = workspaceElementIds(model, workspace);
    const elements = ids ? Object.keys(model.elements).filter(id => ids.has(id)).length : Object.keys(model.elements).length;
    const relationships = ids
        ? model.relationships.filter(relationship => ids.has(relationship.sourceId) && ids.has(relationship.targetId)).length
        : model.relationships.length;
    return {
        elements,
        relationships,
        completeness: completenessPercent(completeness),
        problems: validationForWorkspace(validation, workspace)?.violations?.length ?? 0,
    };
}

/** One merge to the main line, with the numbers the model had there. */
export interface HealthPoint {
    commit: string;
    /** ISO date of the commit. */
    date: string;
    subject: string;
    /** The whole model's numbers under '', each workspace's under its root. Absent when the commit could not be built. */
    numbers?: Record<string, HealthNumbers>;
    /** Why the commit has no numbers: it did not build with today's tools, or built empty. Never plotted. */
    unavailable?: string;
}

export interface HealthHistory {
    /** The branch the merges were read from. */
    branch: string;
    /** Oldest first. */
    points: HealthPoint[];
}

export interface HealthTrend {
    /** The latest merge with numbers for this workspace: what "since" is measured from. */
    since?: HealthPoint;
    /** Now minus that merge. */
    change?: HealthNumbers;
    /** Each number at every merge that has it, oldest first, then now. */
    series: Record<keyof HealthNumbers, number[]>;
}

/** The change since the last merge, and the line through every merge to now, for one workspace. */
export function healthTrend(now: HealthNumbers, history: HealthHistory | null | undefined, workspace: string | null): HealthTrend {
    const key = workspace ?? '';
    const known = (history?.points ?? []).filter(point => point.numbers?.[key]);
    const series = {
        elements: [] as number[], relationships: [] as number[], completeness: [] as number[], problems: [] as number[],
    };
    for (const point of [...known.map(point => point.numbers![key]), now]) {
        for (const name of Object.keys(series) as (keyof HealthNumbers)[]) series[name].push(point[name]);
    }
    const since = known.at(-1);
    const then = since?.numbers![key];
    const change = then ? {
        elements: now.elements - then.elements,
        relationships: now.relationships - then.relationships,
        completeness: now.completeness - then.completeness,
        problems: now.problems - then.problems,
    } : undefined;
    return { since, change, series };
}
