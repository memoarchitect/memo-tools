// ─── An element's declaration, read and edited in place ─────────────────────
//
// The element page's SysML tab: the declaration's text and the lines it spans,
// located through the selected compiler's outline (never a text search), and an
// edit of exactly that range. The edit is written like every other one, through
// `commitSource`: the compiler checks it first, and inside `previewWrites` it is
// only a preview. A declaration in a library or another dependency is read-only.
// ─────────────────────────────────────────────────────────────────────────────

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import type { MemoModelDTO } from '../model/semantic.js';
import type { OutlineSource } from '../authoring/outline-source.js';
import { outlineNodes, type OutlineNode } from '../authoring/source-outline.js';
import { layoutBlindRevision } from '../model/view-layout-block.js';
import { commitSource } from './persistor.js';

export interface ElementDeclaration {
    /** The file as the model names it (project-relative for the project's own). */
    file: string;
    /** The declaration's text, as the file states it. */
    text: string;
    /** First and last line it spans, 1-based. */
    startLine: number;
    endLine: number;
    /** False for a library or other dependency declaration. */
    writable: boolean;
    /** The whole file's revision when it was read; an edit must quote it. */
    revision: string;
    /** Set when the text is the whole file: a dependency's declaration the outline does not cover. */
    wholeFile?: boolean;
}

type Element = MemoModelDTO['elements'][string];

function absoluteFileOf(projectRoot: string, element: Element): string {
    return element.provenance?.declaration.sourceUri ?? resolve(projectRoot, element.file);
}

function locate(outline: { roots: OutlineNode[] }, id: string): OutlineNode | undefined {
    return [...outlineNodes(outline as never)].find(node => node.key === id);
}

const lineOf = (text: string, offset: number) => text.slice(0, offset).split('\n').length;

/** The element's declaration, or why it cannot be shown. */
export async function readElementDeclaration(
    projectRoot: string, model: MemoModelDTO, id: string, outlines: OutlineSource,
): Promise<{ success: true; declaration: ElementDeclaration } | { success: false; error: string }> {
    const element = model.elements[id];
    if (!element) return { success: false, error: 'The element is not in the model.' };
    const absolute = absoluteFileOf(projectRoot, element);
    if (!existsSync(absolute)) return { success: false, error: `${element.file} is not on disk.` };
    const text = readFileSync(absolute, 'utf8');
    const writable = element.provenance?.declaration.writable !== false;
    let node: OutlineNode | undefined;
    try { node = locate(await outlines.outline(element.file, text), id); } catch { node = undefined; }
    // The compiler's outline covers the project's own files. A dependency's declaration is read-only, so it is shown
    // with its whole file rather than not at all.
    if (!node && !writable) return { success: true, declaration: {
        file: element.file, text, startLine: 1, endLine: text.split('\n').length, writable, revision: layoutBlindRevision(text), wholeFile: true,
    } };
    if (!node) return { success: false, error: `The declaration of ${element.name} could not be located in ${element.file}.` };
    // The first line keeps its indentation, as the file shows it; a write trims it again.
    const indent = /[ \t]*$/.exec(text.slice(text.lastIndexOf('\n', node.start - 1) + 1, node.start))![0];
    return { success: true, declaration: {
        file: element.file, text: indent + text.slice(node.start, node.end),
        startLine: lineOf(text, node.start), endLine: lineOf(text, node.end), writable, revision: layoutBlindRevision(text),
    } };
}

/**
 * Replace the element's declaration with `replacement`. Refused when the file changed since it was read (`revision`),
 * when the declaration is not the project's, or when the compiler does not accept the result.
 */
export async function writeElementDeclaration(
    projectRoot: string, model: MemoModelDTO, id: string, replacement: string, revision: string, outlines: OutlineSource,
): Promise<{ success: boolean; filePath?: string; error?: string; conflict?: boolean }> {
    const element = model.elements[id];
    if (!element) return { success: false, error: 'The element is not in the model.' };
    if (element.provenance?.declaration.writable === false) return { success: false, error: `${element.name} is declared in read-only ${element.provenance.declaration.origin} content.` };
    const absolute = realpathSync(resolve(projectRoot, element.file));
    const rel = relative(realpathSync(projectRoot), absolute);
    if (rel === '..' || rel.startsWith(`..${sep}`)) return { success: false, error: 'The declaration is outside the project.' };
    const source = readFileSync(absolute, 'utf8');
    if (layoutBlindRevision(source) !== revision) return { success: false, conflict: true, filePath: element.file, error: `${element.file} changed since its source was read; reload it.` };
    const node = locate(await outlines.outline(element.file, source), id);
    if (!node) return { success: false, filePath: element.file, error: `The declaration of ${element.name} could not be located in ${element.file}.` };
    const updated = source.slice(0, node.start) + replacement.trim() + source.slice(node.end);
    const result = await commitSource(absolute, element.file, updated, outlines, undefined, projectRoot, new Map([[absolute, source]]));
    return result.success ? { success: true, filePath: element.file } : { success: false, filePath: element.file, error: result.error };
}
