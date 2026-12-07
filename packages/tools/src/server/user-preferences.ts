// ─── One person's preferences for one model ─────────────────────────────────
//
// What a person chose for themselves in Architect while working on this model —
// the role whose viewpoints they want to see, how the explorer splits its folders, the experimental features they switched on and the default ones they switched off, the workspace (the system of systems, or one
// system) they are working in, favorites, recent items, whether Pathways guides them, the method step they last opened, and the layers and groups they hid or folded in the sidebar. It is not model content
// and not something the team shares, so it lives in one visible file at the
// model root, `memo.user.yaml`, which the model's `.gitignore` keeps out of git
// (added the first time it is written, as personal dashboards are).
//
// Settings that are the same for a person across every model (their compiler,
// their SysIDE Python) are not here: those are `~/.config/memo/settings.yaml`.
// ─────────────────────────────────────────────────────────────────────────────

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseYaml, parseDocument, stringify as stringifyYaml } from 'yaml';
import type { FavoriteDTO, FavoriteType, UserPreferencesDTO } from '../protocol/messages.js';
import { ensureGitIgnored } from './project-gitignore.js';

/** The file, at the model root. */
export const USER_PREFERENCES_FILE = 'memo.user.yaml';

const HEADER = `# Your own MEMO Architect choices for this model. Not committed: the model's
# .gitignore lists this file. Delete it to go back to the defaults.
`;

/** The project file whose `preferences:` block holds the team's defaults. */
export const PROJECT_PREFERENCES_FILE = 'memo.package.yaml';

function readYamlMap(path: string): Record<string, unknown> | null {
    if (!existsSync(path)) return null;
    const parsed = parseYaml(readFileSync(path, 'utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
}

/** The settings keys a project may default and a person may override. */
const SETTING_KEYS = ['role', 'workspace', 'explorerSplit', 'features', 'featuresOff', 'packageFolders', 'memoTemplates'] as const;

/**
 * The team's defaults: the `preferences:` block of memo.package.yaml (role,
 * workspace, explorerSplit, features, featuresOff, packageFolders, memoTemplates). Shared and committed.
 */
export function loadProjectPreferences(projectRoot: string): UserPreferencesDTO {
    const block = readYamlMap(resolve(projectRoot, PROJECT_PREFERENCES_FILE))?.preferences;
    if (!block || typeof block !== 'object' || Array.isArray(block)) return {};
    const raw = block as Record<string, unknown>;
    return clean(Object.fromEntries(SETTING_KEYS.map(key => [key, raw[key]])));
}

/**
 * What the person sees: the project's defaults, with each key the person set in
 * memo.user.yaml replacing the project's value. A key present in the user file
 * wins even when it says "none": `features: []` opts out of every default
 * feature, `packageFolders: true` opts back in to folders the project hides.
 */
export function loadUserPreferences(projectRoot: string): UserPreferencesDTO {
    const defaults = loadProjectPreferences(projectRoot);
    const parsed = readYamlMap(resolve(projectRoot, USER_PREFERENCES_FILE));
    if (!parsed) return defaults;
    const own = clean({
        role: parsed.role, workspace: parsed.workspace, explorerSplit: parsed.explorerSplit, features: parsed.features,
        featuresOff: parsed.featuresOff, packageFolders: parsed.packageFolders, memoTemplates: parsed.memoTemplates, pathways: parsed.pathways, lastStep: parsed.lastStep, favorites: parsed.favorites, recentViews: parsed.recentViews, recentElements: parsed.recentElements,
        hiddenLayers: parsed.hiddenLayers, openGroups: parsed.openGroups,
        foldedSections: parsed.foldedSections, hiddenSections: parsed.hiddenSections, sectionOrder: parsed.sectionOrder,
    });
    const merged: UserPreferencesDTO = { ...defaults, ...own };
    // Explicit "none" choices are dropped by clean(); a user key that is present still overrides the project.
    if (Array.isArray(parsed.features) && parsed.features.length === 0) delete merged.features;
    if (Array.isArray(parsed.featuresOff) && parsed.featuresOff.length === 0) delete merged.featuresOff;
    if (parsed.packageFolders === true) delete merged.packageFolders;
    if (parsed.memoTemplates === true) delete merged.memoTemplates;
    // A cleared scalar overrides a project default (for example Whole model vs a default system).
    for (const key of ['role', 'workspace', 'explorerSplit'] as const) {
        if (Object.hasOwn(parsed, key) && parsed[key] === null) delete merged[key];
    }
    return merged;
}

/** Keep the string choices that are set, trimmed; drop the rest. */
function clean(raw: Record<string, unknown>): UserPreferencesDTO {
    const out: UserPreferencesDTO = {};
    for (const key of ['role', 'workspace', 'explorerSplit', 'lastStep'] as const) {
        const value = raw[key];
        if (typeof value === 'string' && value.trim()) out[key] = value.trim();
    }
    // Package folders and MEMO templates are on unless turned off, so only `false` is kept.
    if (raw.packageFolders === false) out.packageFolders = false;
    if (raw.memoTemplates === false) out.memoTemplates = false;
    // Pathways is on unless the person switched it off, so only `false` is kept.
    if (raw.pathways === false) out.pathways = false;
    // The feature ids switched on, the default ones switched off, the sidebar's hidden layers and open groups, and the
    // dashboard sections folded, hidden and reordered: lists of non-empty strings, each once, in the order given.
    for (const key of ['features', 'featuresOff', 'hiddenLayers', 'openGroups', 'foldedSections', 'hiddenSections', 'sectionOrder'] as const) {
        const list = raw[key];
        if (!Array.isArray(list)) continue;
        const ids = [...new Set(list.filter((id): id is string => typeof id === 'string' && id.trim() !== '').map(id => id.trim()))];
        if (ids.length > 0) out[key] = ids;
    }
    const favorites = cleanFavorites(raw.favorites);
    if (favorites.length > 0) out.favorites = favorites;
    for (const key of ['recentViews', 'recentElements'] as const) {
        const recent = cleanRecent(raw[key]);
        if (recent.length > 0) out[key] = recent;
    }
    return out;
}

/** How many recently opened views, and elements, are kept. */
export const RECENT_LIMIT = 10;

const FAVORITE_TYPES: readonly FavoriteType[] = ['element', 'view', 'viewpoint', 'package', 'folder'];

/** Favorites of a known type with a reference, each once, in the order given. */
function cleanFavorites(raw: unknown): FavoriteDTO[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: FavoriteDTO[] = [];
    for (const entry of raw) {
        const value = entry as Partial<FavoriteDTO> | null;
        const ref = typeof value?.ref === 'string' ? value.ref.trim() : '';
        if (!value || !FAVORITE_TYPES.includes(value.type as FavoriteType) || !ref) continue;
        const packageName = typeof value.packageName === 'string' && value.packageName.trim() ? value.packageName.trim() : undefined;
        const key = `${value.type}|${ref}|${packageName ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ type: value.type as FavoriteType, ref, ...(packageName ? { packageName } : {}) });
    }
    return out;
}

/** Ids, each once, most recent first, at most RECENT_LIMIT. */
function cleanRecent(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const ids = raw.filter((id): id is string => typeof id === 'string' && id.trim() !== '').map(id => id.trim());
    return [...new Set(ids)].slice(0, RECENT_LIMIT);
}

/**
 * Write the person's choices. A choice equal to the project's default is left
 * out, so the person keeps following the team; a choice that differs is written,
 * including "no features" and "show package folders" when the project says otherwise.
 */
export function saveUserPreferences(projectRoot: string, preferences: UserPreferencesDTO): UserPreferencesDTO {
    const next = clean({ ...preferences });
    const defaults = loadProjectPreferences(projectRoot);
    const out: Record<string, unknown> = { ...next };
    for (const key of SETTING_KEYS) {
        const mine = next[key];
        const theirs = defaults[key];
        if (JSON.stringify(mine ?? null) === JSON.stringify(theirs ?? null)) { delete out[key]; continue; }
        if (mine === undefined) out[key] = key === 'features' || key === 'featuresOff' ? [] : (key === 'packageFolders' || key === 'memoTemplates') ? true : null;
    }
    ensureGitIgnored(projectRoot, USER_PREFERENCES_FILE, 'MEMO Architect: your own choices for this model');
    writeFileSync(resolve(projectRoot, USER_PREFERENCES_FILE), HEADER + stringifyYaml(out), 'utf8');
    return loadUserPreferences(projectRoot);
}

/**
 * Update shared team defaults in `memo.package.yaml`'s `preferences:` block.
 * Setting `memoTemplates: true` removes the key (restoring the default); `false`
 * records the opt-out for everyone opening the project.
 */
export function saveProjectPreferences(projectRoot: string, patch: Pick<UserPreferencesDTO, 'memoTemplates'>): UserPreferencesDTO {
    const manifestPath = resolve(projectRoot, PROJECT_PREFERENCES_FILE);
    const source = existsSync(manifestPath) ? readFileSync(manifestPath, 'utf8') : '';
    const doc = parseDocument(source);
    if (patch.memoTemplates === false) {
        doc.setIn(['preferences', 'memoTemplates'], false);
    } else if (patch.memoTemplates === true) {
        doc.deleteIn(['preferences', 'memoTemplates']);
        const prefsNode = doc.get('preferences', true) as { items?: unknown[] } | undefined;
        if (prefsNode && Array.isArray(prefsNode.items) && prefsNode.items.length === 0) {
            doc.delete('preferences');
        }
    }
    writeFileSync(manifestPath, doc.toString(), 'utf8');
    return loadProjectPreferences(projectRoot);
}
