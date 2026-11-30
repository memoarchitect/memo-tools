// ─── Editing a declaration in place ──────────────────────────────────────────
//
// An edit to an existing declaration changes the members it is asked to change and nothing else: each attribute or
// doc line it states is replaced where it stands, removed with its line, or, when new, added after the declaration's
// identity, its attributes and its doc. Every other member, every comment and every spelling the author chose stays
// as written. The element writer (a save from the element page) and the operational writer (a use case's, a
// scenario's or a step's fields) both edit through here.
// ─────────────────────────────────────────────────────────────────────────────

import { bodyMembers, type OutlineNode } from '../authoring/source-outline.js';
import { INDENT } from './package-source.js';

/** A range of the source replaced by text. */
export interface TextEdit { start: number; end: number; text: string }

/** One member of a declaration's body: an attribute by the feature it sets, or the doc comment. `text` '' removes it. */
export interface MemberEdit { key: string; text: string }

/** The attribute or doc member of a body that states `key`. */
export function memberFor(node: OutlineNode, key: string): OutlineNode | undefined {
    return bodyMembers(node).find(member => key === 'doc' ? member.role === 'doc'
        : member.role === 'attribute' && (member.name === key || member.key.endsWith(`::${key}`)));
}

/**
 * The text edits that state `edits` in the declaration `node`: an existing member replaced in its range or removed
 * with its line, a new one added after the last identity, attribute or doc member, one indent inside the body. A
 * declaration without a body (`part x : T;`) is given one when something is added to it.
 */
export function memberEdits(source: string, node: OutlineNode, edits: readonly MemberEdit[]): TextEdit[] {
    const members = bodyMembers(node);
    const lineStart = (offset: number) => source.lastIndexOf('\n', offset - 1) + 1;
    const ownIndent = source.slice(lineStart(node.start), node.start).replace(/\S.*$/, '');
    const indent = members.length ? source.slice(lineStart(members[0].start), members[0].start) : `${ownIndent}${INDENT}`;
    const changes: TextEdit[] = [];
    const added: string[] = [];
    for (const { key, text } of edits) {
        const existing = memberFor(node, key);
        // A member of several lines is indented, line by line, to where the member stands.
        if (existing && text) changes.push({ start: existing.start, end: existing.end, text: text.replace(/\n/g, `\n${source.slice(lineStart(existing.start), existing.start).replace(/\S.*$/, '')}`) });
        else if (existing) {
            const end = source.indexOf('\n', existing.end);
            changes.push({ start: lineStart(existing.start), end: end < 0 ? existing.end : end + 1, text: '' });
        } else if (text) added.push(text);
    }
    if (!added.length) return changes;
    const lines = added.map(text => `\n${indent}${text.replace(/\n/g, `\n${indent}`)}`).join('');
    if (!node.body) {
        // `part x : T;` → `part x : T {` … `}`: the semicolon becomes the body.
        const semicolon = source.lastIndexOf(';', node.end);
        changes.push({ start: semicolon, end: node.end, text: ` {${lines}\n${ownIndent}}` });
        return changes;
    }
    const after = [...members].reverse().find(member => member.role === 'metadata' || member.role === 'attribute' || member.role === 'doc');
    const at = after ? after.end : node.body.open;
    changes.push({ start: at, end: at, text: lines });
    return changes;
}

/** Apply non-overlapping edits, from the end, so each one's offsets still hold. */
export function applyEdits(source: string, edits: readonly TextEdit[]): string {
    return [...edits].sort((a, b) => b.start - a.start).reduce((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), source);
}
