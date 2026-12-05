// ─── A viewpoint's category and the id it gives ──────────────────────────────
//
// A viewpoint names its category (`ref category`, a MemoViewpointCategory) and
// its code in it (`idCode`); its id is the category's `idPrefix`, a hyphen and
// the code: `VPF-PACING`. A viewpoint declared inside another takes its
// parent's category when it names none. The one function here makes that id,
// so the element's display id, the viewpoint list, a dashboard's id and a saved
// favorite all agree.
// ─────────────────────────────────────────────────────────────────────────────

import type { MemoElement } from './semantic.js';

export const VIEWPOINT_CATEGORY_KIND = 'MemoViewpointCategory';

/** A category as consumers read it: `id` is its declared name, which has no spaces. */
export interface ViewpointCategoryDTO {
    id: string;
    label: string;
    idPrefix: string;
    order?: number;
}

interface Elements {
    get(id: string): MemoElement | undefined;
    values(): Iterable<MemoElement>;
}

/** Letters, digits and hyphens: the id goes into addresses, file names and widget options. */
export const VIEWPOINT_CODE_RE = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;

const leafOf = (ref: string): string => ref.split(/::|\./).pop()?.trim() ?? ref.trim();

function isCategory(element: MemoElement): boolean {
    return element.kind === VIEWPOINT_CATEGORY_KIND || element.attributes['idPrefix'] !== undefined;
}

/** The category element a `category` value names: by qualified id, else by name, nearest package first. */
function findCategory(ref: string, from: MemoElement, elements: Elements): MemoElement | undefined {
    const exact = elements.get(ref);
    if (exact && isCategory(exact)) return exact;
    const leaf = leafOf(ref);
    const named = [...elements.values()].filter(element => isCategory(element)
        && (element.shortName === leaf || element.id === ref || element.id.endsWith(`::${leaf}`)));
    return named.find(element => element.package === from.package) ?? named[0];
}

/** The element's own category, else the nearest enclosing viewpoint's. */
function categoryElement(viewpoint: MemoElement, elements: Elements): MemoElement | undefined {
    let at: MemoElement | undefined = viewpoint;
    for (let depth = 0; at && depth < 64; depth++) {
        const ref = at.attributes['category']?.trim();
        if (ref) return findCategory(ref, at, elements);
        const owner: MemoElement | undefined = at.owner ? elements.get(at.owner) : undefined;
        at = owner?.construct === 'viewpoint' ? owner : undefined;
    }
    return undefined;
}

export function viewpointCategory(viewpoint: MemoElement, elements: Elements): ViewpointCategoryDTO | undefined {
    const category = categoryElement(viewpoint, elements);
    const idPrefix = category?.attributes['idPrefix']?.trim();
    if (!category || !idPrefix) return undefined;
    const order = Number(category.attributes['order']);
    const id = category.shortName ?? leafOf(category.id);
    return { id, label: category.name || id, idPrefix, ...(Number.isFinite(order) && category.attributes['order'] !== undefined ? { order } : {}) };
}

/** `<idPrefix>-<idCode>` when the viewpoint has both a category and a code; undefined otherwise. */
export function categoryViewpointId(viewpoint: MemoElement, elements: Elements): string | undefined {
    if (viewpoint.construct !== 'viewpoint') return undefined;
    const code = viewpoint.attributes['idCode']?.trim();
    if (!code) return undefined;
    const category = viewpointCategory(viewpoint, elements);
    return category ? `${category.idPrefix}-${code}` : undefined;
}

/**
 * What is wrong with the viewpoints' codes: a code with a character an id cannot carry, a code with no category to
 * give it a prefix, and two viewpoints with the same id. Each names the viewpoint and its file.
 */
export function viewpointCodeProblems(elements: Elements): { element: MemoElement; message: string }[] {
    const problems: { element: MemoElement; message: string }[] = [];
    const seen = new Map<string, MemoElement>();
    for (const element of elements.values()) {
        if (element.construct !== 'viewpoint') continue;
        const code = element.attributes['idCode']?.trim();
        if (!code) continue;
        const name = element.shortName ?? element.id;
        if (!VIEWPOINT_CODE_RE.test(code)) {
            problems.push({ element, message: `Viewpoint "${name}" has the code "${code}": a code is letters, digits and hyphens.` });
            continue;
        }
        const id = categoryViewpointId(element, elements);
        if (!id) {
            problems.push({ element, message: `Viewpoint "${name}" has a code but no category, so its id cannot take a prefix.` });
            continue;
        }
        const other = seen.get(id);
        if (other) problems.push({ element, message: `Viewpoints "${other.shortName ?? other.id}" and "${name}" both have the id ${id}.` });
        else seen.set(id, element);
    }
    return problems;
}
