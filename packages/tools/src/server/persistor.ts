// ─── Element write-back ──────────────────────────────────────────────────────
//
// Persists one element change back to its source `.sysml` file.
//
// This module used to find its target with a regular expression over the file
// text — `<construct> <id> : <kind> { … }` — which made the authored name the
// address of the declaration. That is wrong in three ways at once: two
// same-named declarations in different namespaces are one target; a `{}` nested
// two deep escapes the pattern; and a comment mentioning the name is a match.
//
// An update now addresses its target by **IR identity** (§6.2): the caller
// quotes the identity minted by the last lowering, the identity is resolved
// against the current source, and the declaration's own CST range is replaced.
// Everything else in the file — comments, imports, neighbouring declarations —
// is untouched because only that one range is edited, and the result is
// reparsed before it reaches disk. An identity the current source does not have
// raises `StaleIrIdentityError` rather than falling back to a name match, which
// is the whole point: a stale write fails loudly instead of editing whatever
// happens to share the name.
//
// Creation has no identity yet, by definition. It appends, and the recompile
// that follows the write mints the identity for the next edit.
// ─────────────────────────────────────────────────────────────────────────────

import { assertWritable } from './write-guard.js';
import { atomicWrite, isPreviewing } from './source-writes.js';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { generateUsage, renderAttributeValue } from '../serializer/sysml-generator.js';
import type { DefinitionEnd } from '../serializer/csv-io.js';
import { usageKeyword } from '../model/semantic.js';
import {
    requireIrIdentity,
    StaleIrIdentityError,
    type IrIdentityIndex,
} from '../model/ir-identity.js';
import type { OutlineSource } from '../authoring/outline-source.js';
import { resolveOutlineIdentity } from '../authoring/outline-identity.js';
import { bodyMembers, type OutlineNode } from '../authoring/source-outline.js';
import { importsOntology, INDENT, insertIntoContainer } from './package-source.js';
import { applyEdits, memberEdits, memberFor, type MemberEdit, type TextEdit } from './declaration-edit.js';
import { shortNameOf } from '../model/element-index.js';

/** Default home for an element the request does not place. */
export const DEFAULT_ELEMENT_FILE = 'model/methodology/project.sysml';

export interface ElementWriteRequest {
    /**
     * The element's qualified id, which is what addresses it in the model and
     * in the identity index. NOT what is written into the source text — see
     * `shortName`.
     */
    id: string;
    /**
     * The name to DECLARE, the last segment of `id`.
     *
     * Separate from `id` because an id is a qualified name now, and writing one
     * into a declaration would emit `part Plant::pump : Component`. A caller
     * that omits it gets the last segment of `id`, which is the same thing for
     * every element the model built.
     */
    shortName?: string;
    name?: string;
    kind?: string;
    construct?: string;
    /** A port's direction (`in port p : Sig;`). Absent writes an undirected port. */
    direction?: 'in' | 'out' | 'inout';
    /** A port typed by the conjugate of its kind (`port p : ~Sig;`). */
    conjugated?: boolean;
    /** Creation only: a definition specializing `kind` (`port def P specializes PhysicalPort`), with its ends if any. */
    isDefinition?: boolean;
    ends?: readonly DefinitionEnd[];
    layer?: string;
    doc?: string;
    attributes?: Record<string, string>;
    /** Project-relative source file. */
    file?: string;
    /**
     * Qualified name of the package — or the usage, for an element that belongs INSIDE a part, as a region
     * belongs inside its screen — that should declare this element.
     *
     * Creation only — a package change on an existing declaration is a move,
     * which is ./package-writer.ts's job because it has to cut the declaration
     * out of where it currently is. Absent means the file's last package, which
     * is what a request that does not care about placement gets.
     */
    package?: string;
    /**
     * The qualified name of the kind's definition (`pkg::Kind`), creation only. A new usage typed by a kind the
     * file cannot see does not compile, so the write imports the kind beside the usage unless the file already
     * imports its package or uses the kind. The server resolves it from the compiled model; absent, nothing is
     * imported.
     */
    kindDefinition?: string;
    /**
     * IR identity of the declaration being edited.
     *
     * Required to *update* an existing declaration. Absent means "create":
     * there is no identity to quote for source that does not exist yet.
     */
    irIdentity?: string;
    /**
     * The element ID the quoted identity is expected to name, when this write
     * changes the declaration's own identifier.
     *
     * Without it a rename is indistinguishable from a stale address — both are
     * "the identity names something other than `id`" — and the safe reading of
     * that ambiguity is to refuse. Saying so explicitly is what makes a rename
     * a deliberate act rather than an accident the checker has to tolerate.
     *
     * It is the element's PREVIOUS id, not its previous declared name — it is
     * checked against the identity index, which is keyed by id.
     */
    renamedFrom?: string;
    /**
     * Update only: the element as the model holds it now, before this edit. A member is rewritten only when its value
     * differs from this, so a value the model reports in another spelling (a unit by name, `0 [milli*second]` for
     * `0 [milli*s]`) is left as the author wrote it. Absent, a member is rewritten when its source text differs from
     * the value rendered.
     */
    current?: { name?: string; kind?: string; direction?: ElementWriteRequest['direction']; conjugated?: boolean; doc?: string; attributes?: Record<string, string> };
}

/** Advisory notes about a write that succeeded. */
export interface ElementWriteWarning {
    code: 'rename-is-text-only';
    message: string;
}

export interface ElementWriteResult {
    success: boolean;
    filePath: string;
    /** True when the declaration was replaced rather than appended. */
    replaced?: boolean;
    warnings?: ElementWriteWarning[];
    /** Project-relative files other than `filePath` that a rename rewrote to follow the new name. */
    alsoWritten?: string[];
    error?: string;
    /** Set when the failure was a stale identity, so callers can say so. */
    stale?: boolean;
}

/**
 * Why a rename can be only a text edit, said once here so every surface says the
 * same thing.
 *
 * The write path splices source and has no name resolution of its own, so
 * rewriting the references to a renamed declaration is the compiler's: under
 * OpenSysML the service's `rename` follows them into every document. Silently
 * rewriting the declaration and leaving every reference pointing at the old
 * name would be a broken model presented as a successful edit, so where the
 * compiler cannot, the write succeeds and says what it did not do.
 */
export const RENAME_IS_TEXT_ONLY =
    'Renaming edits this declaration only. The selected compiler cannot update references to it elsewhere in the '
    + 'project, so any reference to the old name will not resolve until you update it by hand.';

/**
 * Write one element into project source.
 *
 * `index` is the identity index of the current revision. Passing it is what
 * makes an update identity-addressed; without it only creation is possible,
 * and an update that quotes an identity is refused rather than silently
 * degraded to a name match.
 */
export async function saveElementToFile(
    cwd: string,
    element: ElementWriteRequest,
    index: IrIdentityIndex | undefined,
    /** Outlines of the project's files, from the selected compiler. */
    outlines: OutlineSource,
): Promise<ElementWriteResult> {
    const relativePath = element.file || DEFAULT_ELEMENT_FILE;
    const filePath = resolve(cwd, relativePath);

    const dir = dirname(filePath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

    if (!existsSync(filePath) && isPreviewing()) {
        return { success: false, filePath: relativePath, error: `${relativePath} does not exist yet; a preview cannot show a new file.` };
    }
    if (!existsSync(filePath)) {
        const pkgName = relativePath.replace(/[^a-zA-Z0-9]/g, '_').replace(/^_/, '').replace(/\.sysml$/, '');
        writeFileSync(filePath, `package ${pkgName || 'generated'} {\n}\n`, 'utf8');
    }

    const content = readFileSync(filePath, 'utf8');
    // The generator writes the flat attribute map back out verbatim, so a key
    // the BUILDER derived rather than read would be materialised into source on
    // the next save: `usageType` is the declaration's own `: Kind` and
    // `elementPackage` is the package it sits in. Writing them states in the
    // body what the declaration already says, and the copy then outlives
    // whatever it was derived from.
    // What the declaration is CALLED, as distinct from what addresses it.
    const declaredName = element.shortName ?? shortNameOf(element.id);
    // A port's direction and conjugation, on the declaration's first line.
    const head: { direction?: ElementWriteRequest['direction']; conjugated?: boolean } = { direction: element.direction, conjugated: element.conjugated };
    // `declaring` is the name the generated text declares: the new one, except
    // while a compiler's rename still has to find the old one to rewrite.
    // A new element names its kind as the file can see it; a writer never adds an import.
    const typeName = kindTypeName(content, element.kindDefinition, element.kind);
    const buildUsage = (omit: readonly string[] = DERIVED_ATTRIBUTES, declaring = declaredName) => generateUsage({
        id: declaring,
        // A label the file already states is carried and edited in place: writing it here too would add a second annotation.
        name: omit.includes('label') ? '' : element.name,
        kind: typeName,
        // Normalized at the boundary: a caller holding a kind definition has
        // `part def`, and this text is a USAGE. See `usageKeyword`.
        construct: usageKeyword(element.construct),
        ...(element.isDefinition ? { isDefinition: true, ...(element.ends?.length ? { ends: element.ends } : {}) } : {}),
        ...(head.direction ? { direction: head.direction } : {}),
        ...(head.conjugated ? { conjugated: true } : {}),
        layer: element.layer || '',
        doc: element.doc || '',
        attributes: withoutKeys(element.attributes || {}, omit),
    } as any);

    let updated: string;
    let replaced = false;
    const warnings: ElementWriteWarning[] = [];
    // The other files a compiler's rename rewrote, by project-relative path.
    let renamedElsewhere: Map<string, string> | undefined;

    // A caller holding the current index does not have to quote an identity for
    // an element the index already knows: server-side callers (kind remapping,
    // an approved LLM change) work from the model rather than from a UI
    // selection, and re-deriving the identity there is the same lookup the
    // client would have done. A *quoted* identity is never overridden this way
    // — that is the one that has to be checked for staleness.
    // A rename names the element by its new id; the index knows it by the old one.
    const identity = element.irIdentity ?? (index ? index.byMemoElement[element.renamedFrom ?? element.id] : undefined);

    if (identity) {
        if (!index) {
            return {
                success: false, filePath: relativePath, stale: true,
                error: 'The write quotes an IR identity but no compiled revision is available to resolve it '
                    + 'against; no file was written.',
            };
        }
        let located: Awaited<ReturnType<typeof locateDeclaration>>;
        try {
                located = await locateDeclaration(
                    relativePath.replaceAll('\\', '/'), content, index, identity, element.renamedFrom ?? element.id, outlines);
        } catch (e) {
            if (e instanceof StaleIrIdentityError) {
                return { success: false, filePath: relativePath, stale: true, error: e.message };
            }
            return { success: false, filePath: relativePath, error: String(e) };
        }
        // An update edits the declaration in place: the head keeps everything it says (a subsetting, a multiplicity,
        // a comment) except the name, type, direction or conjugation the edit changes, and the body changes only the
        // members whose value changed, each where it stands. Nothing is regenerated, so nothing is respelled or moved.
        const renamed = Boolean(located.declaredName) && declaredName !== located.declaredName;
        const rename = renamed ? outlines.rename : undefined;
        // With a compiler that rewrites references, the edit keeps the old
        // name and the compiler's rename then changes the declaration and its
        // references together.
        updated = applyEdits(content, updateEdits(content, located.node, element, rename ? located.declaredName! : declaredName, typeName));
        if (renamed) {
            const outcome = rename
                ? await rename.call(outlines, relativePath.replaceAll('\\', '/'), updated, located.node.key, declaredName)
                : undefined;
            if (outcome && 'files' in outcome) {
                const key = relativePath.replaceAll('\\', '/');
                updated = outcome.files.get(key) ?? updated;
                renamedElsewhere = new Map([...outcome.files].filter(([path]) => path !== key));
            } else {
                // The old name stays in the edit when a compiler's rename was
                // tried and refused: the declaration alone takes the new one.
                if (rename) updated = applyEdits(content, updateEdits(content, located.node, element, declaredName, typeName));
                warnings.push({
                    code: 'rename-is-text-only',
                    message: outcome && 'refused' in outcome ? `${RENAME_IS_TEXT_ONLY} (${outcome.refused})` : RENAME_IS_TEXT_ONLY,
                });
            }
        }
        replaced = true;
    } else if (element.package) {
        let outline;
        try {
            outline = await outlines.outline(relativePath.replaceAll('\\', '/'), content);
        } catch (e) {
            return { success: false, filePath: relativePath, error: `${relativePath} cannot be edited: ${e instanceof Error ? e.message : String(e)}` };
        }
        const inserted = insertIntoContainer(content, outline, element.package, `${buildUsage()}\n`);
        if (inserted === undefined) {
            return {
                success: false, filePath: relativePath,
                error: `${relativePath} does not declare package "${element.package}"; nothing was written.`,
            };
        }
        updated = inserted;
    } else {
        updated = appendToLastPackage(content, buildUsage());
    }

    const committed = await commitSource(filePath, relativePath, updated, outlines, renamedElsewhere
        ? new Map([...renamedElsewhere].map(([path, text]) => [resolve(cwd, path), text] as const)) : undefined, cwd);
    if (!committed.success) return { success: false, filePath: relativePath, error: committed.error };
    return {
        success: true, filePath: relativePath, replaced,
        ...(warnings.length ? { warnings } : {}),
        ...(renamedElsewhere?.size ? { alsoWritten: [...renamedElsewhere.keys()] } : {}),
    };
}

/**
 * Compile-before-commit, then write atomically.
 *
 * Source the selected compiler does not accept never reaches disk. The editor
 * model (§1.1) says a *user* may save anything; it does not say a
 * machine-generated splice may corrupt a file the user did not touch.
 */
export async function commitSource(
    absolutePath: string, relativePath: string, updated: string,
    /** The selected compiler's outlines, which verify the text. */
    outlines: OutlineSource,
    /** Other files the same edit rewrites (absolute path to text): valid only together, written all or none. */
    others?: ReadonlyMap<string, string>,
    /** The project root `others` are named relative to in the verdict. */
    root?: string,
    /** Exact source snapshots used to construct the edit, including absence for a newly created file. */
    expectedSources?: ReadonlyMap<string, string | undefined>,
): Promise<{ success: boolean; error?: string }> {
    const files = new Map<string, string>([[absolutePath, updated], ...(others ?? [])]);
    const before = new Map<string, string | undefined>();
    try {
        for (const path of files.keys()) before.set(path, expectedSources?.has(path)
            ? expectedSources.get(path) : existsSync(path) ? readFileSync(path, 'utf8') : undefined);
    } catch (error) { return { success: false, error: `Could not read ${relativePath}: ${String(error)}` }; }
    const also = others && root
        ? new Map([...others].map(([path, text]) => [relative(root, path).replaceAll('\\', '/'), text] as const))
        : undefined;
    try {
        await outlines.verify(relativePath.replaceAll('\\', '/'), updated, also);
    } catch (e) {
        return {
            success: false,
            error: `The updated source was not accepted (${e instanceof Error ? e.message : String(e)}); ${relativePath} was left unchanged.`,
        };
    }
    // Verification awaits the compiler. Refuse all writes if any source changed during that interval.
    try {
        for (const [path, original] of before) {
            const current = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
            if (current !== original) return { success: false, error: `${root ? relative(root, path) : relativePath} changed while the edit was checked; no files were written.` };
        }
    } catch (error) { return { success: false, error: `Could not check ${relativePath}: ${String(error)}` }; }
    try {
        for (const [path, text] of files) {
            atomicWrite(path, text);
        }
    } catch (e) {
        for (const [path, text] of before) {
            if (text === undefined) { if (existsSync(path)) unlinkSync(path); } else atomicWrite(path, text);
        }
        return { success: false, error: `Could not write ${relativePath}: ${String(e)}` };
    }
    return { success: true };
}

// ─── Editing an existing declaration ─────────────────────────────────────────

/**
 * Attributes the BUILDER derives from the declaration rather than reading from
 * its body. Writing them back materialises a copy that outlives the thing it
 * was derived from — a `usageType` left behind after the kind changed, an
 * `elementPackage` after the element moved.
 */
const DERIVED_ATTRIBUTES = ['usageType', 'elementPackage'] as const;

/** Drop `keys`, and anything nested under them (`bounds.x` under `bounds`). */
function withoutKeys(attributes: Record<string, string>, keys: readonly string[]): Record<string, string> {
    if (!keys.length) return attributes;
    const kept: Record<string, string> = {};
    for (const [key, value] of Object.entries(attributes)) {
        if (keys.some(omit => key === omit || key.startsWith(`${omit}.`))) continue;
        kept[key] = value;
    }
    return kept;
}

/** Flat attribute keys a member other than an attribute already states in its own notation. */
function keysSuppliedBy(member: OutlineNode): string[] {
    if (member.role === 'metadata') return member.fields;
    if (member.role === 'expose') return ['expose'];
    return member.name ? [member.name] : [];
}

/**
 * Re-point an annotation's field at an edited value.
 *
 * A `@MemoIdentity { :>> providedId = "…"; }` field lifts into the flat
 * attribute map, and `extractAttributes` applies annotations LAST — so an
 * attribute written beside the annotation would be read back overridden by it.
 * An edit to such a field therefore has to land inside the annotation.
 */
function retargetAnnotationField(text: string, field: string, value: string): string {
    const escaped = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`((?:(?::>>|redefines)\\s+|(?<=[{;]\\s*))${escaped}\\s*=\\s*)"([^"]*)"`, 'g');
    const occurrences = [...text.matchAll(pattern)];
    const quoted = `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    // Not stated yet: added as the annotation's last field.
    if (!occurrences.length) {
        const close = text.lastIndexOf('}');
        return close < 0 ? text : `${text.slice(0, close).trimEnd()} :>> ${field} = ${quoted}; ${text.slice(close)}`;
    }
    // `extractAttributes` keeps the LAST assignment, so that is the one the
    // edited value is an edit OF. Leaving earlier ones alone matters: a body may
    // state a field twice — imported screens carry two `providedId`s — and
    // rewriting every occurrence would overwrite history with whichever value
    // the reader happened to settle on.
    const target = occurrences[occurrences.length - 1];
    if (target[2] === String(value)) return text;
    return text.slice(0, target.index) + target[1] + quoted + text.slice(target.index! + target[0].length);
}

/** The value an attribute member states, as written (`= 4 [s];` → `4 [s]`). */
function statedValue(source: string, member: OutlineNode): string | undefined {
    return /=\s*([\s\S]*?)\s*;?\s*$/.exec(source.slice(member.start, member.end))?.[1];
}

/**
 * The text edits that update a located declaration to `element`, stating it as `declaring`:
 * - the head, where the name, the type, the direction or the conjugation changed, and nothing else in it;
 * - the identity annotation's label and provided id, edited inside it, or a new annotation as the first member;
 * - each attribute and the doc that changed, in place as `attribute :>> x = …;`, a new one after the identity.
 */
function updateEdits(source: string, node: OutlineNode, element: ElementWriteRequest, declaring: string, typeName: string | undefined): TextEdit[] {
    const current = element.current;
    const edits: TextEdit[] = [];
    const members = bodyMembers(node);

    const headEnd = node.body ? node.body.open - 1 : source.lastIndexOf(';', node.end);
    const head = source.slice(node.start, headEnd);
    const edited = editedHead(head, node.name, declaring, element, typeName);
    if (edited !== head) edits.push({ start: node.start, end: headEnd, text: edited });

    // Attributes and the doc: only what changed, compared with the model when the caller says what it holds.
    const supplied = new Set(members.filter(member => member.role !== 'attribute' && member.role !== 'doc').flatMap(keysSuppliedBy));
    const skip = (key: string) => (DERIVED_ATTRIBUTES as readonly string[]).includes(key) || ['name', 'label', 'providedId'].includes(key)
        || supplied.has(key.split('.')[0]);
    const wanted = Object.entries(element.attributes ?? {}).filter(([key]) => !skip(key));
    const changes: MemberEdit[] = [];
    for (const [key, value] of wanted.filter(([key]) => !key.includes('.'))) {
        const existing = memberFor(node, key);
        const changed = current ? current.attributes?.[key] !== value
            : !existing || statedValue(source, existing) !== renderAttributeValue(value);
        if (changed) changes.push({ key, text: value === '' ? '' : `attribute :>> ${key} = ${renderAttributeValue(value)};` });
    }
    const roots = new Map<string, [string, string][]>();
    for (const [key, value] of wanted.filter(([key]) => key.includes('.'))) {
        const dot = key.indexOf('.');
        roots.set(key.slice(0, dot), [...(roots.get(key.slice(0, dot)) ?? []), [key.slice(dot + 1), value]]);
    }
    for (const [root, fields] of roots) {
        const changed = !current || fields.some(([field, value]) => current.attributes?.[`${root}.${field}`] !== value)
            || Object.keys(current.attributes ?? {}).filter(key => key.startsWith(`${root}.`)).length !== fields.length;
        if (changed) changes.push({ key: root, text: [`attribute :>> ${root} {`, ...fields.map(([field, value]) => `${INDENT}attribute :>> ${field} = ${renderAttributeValue(value)};`), '}'].join('\n') });
    }
    for (const key of Object.keys(current?.attributes ?? {})) {
        if (skip(key) || key in (element.attributes ?? {})) continue;
        if (!key.includes('.')) changes.push({ key, text: '' });
        else if (!roots.has(key.split('.')[0])) changes.push({ key: key.split('.')[0], text: '' });
    }
    if (element.doc !== undefined) {
        const stated = members.find(member => member.role === 'doc');
        const before = current ? current.doc ?? '' : (stated ? /\/\*([\s\S]*?)\*\//.exec(source.slice(stated.start, stated.end))?.[1].trim() ?? '' : '');
        if (before !== element.doc) changes.push({ key: 'doc', text: element.doc ? `doc /* ${element.doc} */` : '' });
    }
    // The identity: label and provided id live in `@MemoIdentity`, edited there. Pushed last, so a new annotation
    // inserted where the members above also insert lands before them, as the first member.
    const identity: [string, string][] = [];
    // The label is the element's name; a caller may state it as either, so the one this edit changed is the label.
    const statedLabel = element.attributes?.label;
    const label = !current ? statedLabel ?? element.name
        : element.name !== undefined && element.name !== current.name ? element.name
            : statedLabel !== undefined && statedLabel !== (current.attributes?.label ?? current.name) ? statedLabel : undefined;
    if (label !== undefined) identity.push(['label', label]);
    const providedId = element.attributes?.providedId;
    if (providedId !== undefined && (current ? current.attributes?.providedId !== providedId : true)) identity.push(['providedId', providedId]);
    const annotation = members.find(member => member.role === 'metadata' && /MemoIdentity/.test(source.slice(member.start, member.end)));
    // A label equal to the declared name says nothing the name does not.
    const fields = identity.filter(([field, value]) => value && (field !== 'label' || value !== declaring));
    const newAnnotation = !annotation && fields.length
        ? `@MemoIdentity { ${fields.map(([field, value]) => `:>> ${field} = "${escapeQuoted(value)}";`).join(' ')} }` : undefined;
    if (!node.body) {
        // A declaration with no body gets one, holding the new identity first and then the members.
        edits.push(...memberEdits(source, node, [...(newAnnotation ? [{ key: '@MemoIdentity', text: newAnnotation }] : []), ...changes]));
        return edits;
    }
    edits.push(...memberEdits(source, node, changes));
    if (annotation) {
        const text = source.slice(annotation.start, annotation.end);
        const next = identity.reduce((written, [field, value]) => retargetAnnotationField(written, field, value), text);
        if (next !== text) edits.push({ start: annotation.start, end: annotation.end, text: next });
    } else if (newAnnotation) {
        // Pushed last, so where the members above also insert at the body's start it lands before them.
        const lineStart = (offset: number) => source.lastIndexOf('\n', offset - 1) + 1;
        const indent = members.length ? source.slice(lineStart(members[0].start), members[0].start)
            : `${source.slice(lineStart(node.start), node.start).replace(/\S.*$/, '')}${INDENT}`;
        edits.push({ start: node.body.open, end: node.body.open, text: `\n${indent}${newAnnotation}` });
    }
    return edits;
}

/** A head with the name, type, direction and conjugation the edit states, everything else as written. */
function editedHead(head: string, name: string | undefined, declaring: string, element: ElementWriteRequest, typeName: string | undefined): string {
    const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let text = head;
    if (name && declaring !== name) text = text.replace(new RegExp(`(^|[^\\w'])${escape(name)}(?![\\w'])`), `$1${declaring}`);
    if (element.isDefinition) return text;
    // What the model held decides what changed: a kind the head inherits rather than states, or a direction the model
    // derives, is not a change to write. Without it, the head's own text is the comparison.
    const current = element.current;
    const kindChanged = (stated: string | undefined) => Boolean(element.kind && typeName)
        && (current ? current.kind !== undefined && current.kind !== element.kind : stated === undefined || shortNameOf(stated) !== element.kind);
    const typing = /(?<![:>]):(?![:>])(\s*)(~?)(\s*)([A-Za-z_]\w*(?:::[A-Za-z_]\w*)*)/.exec(text);
    if (typing) {
        const [whole, before, tilde, between, type] = typing;
        const conjugated = element.conjugated === undefined || (current && current.conjugated === element.conjugated) ? Boolean(tilde) : element.conjugated;
        const next = `:${before}${conjugated ? '~' : ''}${between}${kindChanged(type) ? typeName : type}`;
        if (next !== whole) text = text.slice(0, typing.index) + next + text.slice(typing.index + whole.length);
    } else if (kindChanged(undefined)) {
        text = text.replace(new RegExp(`(^|[^\\w'])(${escape(declaring)})(?![\\w'])`), `$1$2 : ${element.conjugated ? '~' : ''}${typeName}`);
    }
    if (element.direction !== undefined && !(current && current.direction === element.direction)) {
        const direction = /^(in|out|inout)(\s+)/.exec(text);
        if (!direction) text = `${element.direction} ${text}`;
        else if (direction[1] !== element.direction) text = `${element.direction}${text.slice(direction[1].length)}`;
    }
    return text;
}

function escapeQuoted(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Source range of the declaration an identity names, in this file's text: the
 * identity must be in the revision the caller holds, and must name the same
 * declaration in the file as it is now.
 */
async function locateDeclaration(
    file: string,
    source: string,
    index: IrIdentityIndex,
    identityId: string,
    memoElementId: string,
    outlines: OutlineSource,
): Promise<{ start: number; end: number; declaredName?: string; node: OutlineNode }> {
    requireIrIdentity(index, identityId, memoElementId);
    let outline;
    try {
        outline = await outlines.outline(file, source);
    } catch (e) {
        throw new StaleIrIdentityError(identityId, `its file no longer compiles (${e instanceof Error ? e.message : String(e)})`);
    }
    const node = resolveOutlineIdentity(outline, identityId);
    return { start: node.start, end: node.end, declaredName: node.name, node };
}

/**
 * The kind as a new usage of it is typed: by its short name where the file can see it (it imports the kind, its
 * package or the whole ontology, or another usage in it is typed by the kind), else by its qualified name. A writer
 * never adds an import: the qualified name resolves from any file, and an import beside each usage is noise.
 */
export function kindTypeName<K extends string | undefined>(source: string, kindDefinition: string | undefined, kind: K): K | string {
    const split = kindDefinition?.lastIndexOf('::') ?? -1;
    if (!kindDefinition || split <= 0) return kind;
    const pkg = kindDefinition.slice(0, split);
    const name = kindDefinition.slice(split + 2);
    const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const imported = new RegExp(`\\bimport\\s+${escape(pkg)}::(\\*|${escape(name)})\\s*;`).test(source);
    const typedBy = new RegExp(`(?<![:>]):\\s*${escape(name)}\\b`).test(source);
    return imported || typedBy || importsOntology(source) ? kind : kindDefinition;
}

/** Append a new declaration as the last member of the file's final package. */
export function appendToLastPackage(source: string, usage: string): string {
    const lastBrace = source.lastIndexOf('}');
    if (lastBrace === -1) return `${source}\n${usage}\n`;
    const braceLineStart = source.lastIndexOf('\n', lastBrace - 1) + 1;
    const braceIndent = source.slice(braceLineStart, lastBrace);
    const indent = /^[ \t]*$/.test(braceIndent) ? `${braceIndent}    ` : '    ';
    const indented = usage.split('\n').map(line => (line ? indent + line : line)).join('\n');
    const before = source.slice(0, lastBrace);
    const separator = before.endsWith('\n') ? '' : '\n';
    return `${before}${separator}${indented}\n${source.slice(lastBrace)}`;
}

/** Write via a sibling temp file so a crash cannot leave a half-written model (one function, in source-writes). */
export { atomicWrite } from './source-writes.js';

// Relationship persistence lives in ./relationship-writer.ts, and the notation
// it emits in ./sysml-notation.ts.
