// ─── Interfaces as a section of a document ───────────────────────────────────
//
// The one place an interface answer becomes text a person reads: a summary, a table and, per interface, its
// details with the descriptions the model holds. Every surface renders through this: the Interfaces page's
// preview, a document's ```memo-query``` block with `select: interfaces`, the `{{interfaces:A | B}}` shorthand,
// and `memo export dhf` on the command line. It writes Markdown, so the HTML, Word and PDF exports are the
// exporters' business and every format says the same thing.
//
//   ```memo-query
//   select: interfaces
//   of: hardware::interfaceUnit                   # the part whose boundary is asked about
//   with: hardware::generator                     # optional: only the interfaces to this part
//   ports: PhysicalPort                          # optional: port types, comma-separated; subtypes count
//   display: both                                # table | details | both (default)
//   ```
//
// A description is the element's own `doc`, else its definition's: an interface usage, then the interface
// definition it is typed by; a port, then its port definition; a part, then its part definition. What the model
// does not describe is said to be undescribed, not left blank.
// ─────────────────────────────────────────────────────────────────────────────

import type { MemoElement, MemoModelDTO } from '../model/semantic.js';
import { interfacesBetween, interfacesOf, type InterfaceBetween, type InterfaceEnd } from './interfaces-between.js';
import { portIsOfType, portTypeList, portTypesByKind } from './interface-parts.js';

/**
 * What is asked: one part's boundary, or the interfaces between two parts; optionally only on ports of some types.
 * `ports` names one port type or several, comma separated (`RosPublisher, EthernetConnectorPort`); a port answers
 * to its own type and to every type that type specializes, so a family (`SoftwarePort`) takes in all its kinds.
 */
export interface InterfacesQuery { of: string; with?: string; ports?: string }

export type InterfacesDisplay = 'table' | 'details' | 'both';

export interface InterfacesDocumentOptions {
    display?: InterfacesDisplay;
    /** At most this many interfaces are written; the rest are counted. For a preview, never for a document. */
    limit?: number;
    /** The heading level of each interface's details (`####` by default). */
    detailLevel?: number;
}

export interface InterfacesDocument {
    markdown: string;
    /** How many interfaces the question found (before any limit). */
    count: number;
    /** Why the question cannot be answered (a part not found), when it cannot. */
    error?: string;
}

/**
 * The question a `{{interfaces:A | B | ports=Family}}` directive writes: one or two part ids (qualified,
 * `pkg::owner::name`) and an optional `ports=` segment. Null when it names no part, or more than two.
 */
export function parseInterfacesDirective(body: string): InterfacesQuery | null {
    const segments = body.split('|').map(s => s.trim()).filter(Boolean);
    const ports = segments.find(s => s.startsWith('ports='))?.slice('ports='.length).trim();
    const parts = segments.filter(s => !s.startsWith('ports='));
    if (parts.length < 1 || parts.length > 2) return null;
    return { of: parts[0], ...(parts[1] ? { with: parts[1] } : {}), ...(ports ? { ports } : {}) };
}

/** The directive for a question, the inverse of `parseInterfacesDirective`. */
export function interfacesDirectiveText(query: InterfacesQuery): string {
    return `{{interfaces:${[query.of, query.with, query.ports ? `ports=${query.ports}` : undefined].filter(Boolean).join(' | ')}}}`;
}

/** The ```memo-query``` block for a question, which a document can hold in any section. */
export function interfacesQueryBlock(query: InterfacesQuery, display: InterfacesDisplay = 'both'): string {
    return ['```memo-query', 'select: interfaces', `of: ${query.of}`,
        ...(query.with ? [`with: ${query.with}`] : []), ...(query.ports ? [`ports: ${query.ports}`] : []),
        ...(display !== 'both' ? [`display: ${display}`] : []), '```'].join('\n');
}

/** The interfaces a question asks for: between two parts, or across one part's boundary; on some port types or all. */
export function interfacesFor(model: MemoModelDTO, query: InterfacesQuery): InterfaceBetween[] {
    const found = query.with ? interfacesBetween(model, query.of, query.with) : interfacesOf(model, query.of);
    const wanted = portTypeList(query.ports);
    if (wanted.length === 0) return found;
    const types = portTypesByKind(model);
    return found.filter(f => [f.from.portId, f.to.portId].some(port => portIsOfType(model, port, wanted, types)));
}

/** How a question's port types read in a sentence: "Physical", "ROS Publisher or Ethernet connector". */
export function portTypesPhrase(model: MemoModelDTO, ports: string | undefined): string {
    const labels = portTypeList(ports).map(type => (kindLabelOf(model, type) ?? type).replace(/\s*port$/i, ''));
    return labels.length <= 1 ? labels.join('') : `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`;
}

/** The descriptions the model holds for an interface and its two ends. */
export interface InterfaceDescription {
    /** The interface usage's doc, else its definition's. */
    doc?: string;
    /** The label of the kind it is declared as. */
    kindLabel?: string;
    ends: {
        part: { id: string; name: string; doc?: string };
        port: {
            id: string; name: string; doc?: string; typeLabel?: string; viaPortName?: string;
            /** Which way things move through it, as its declaration says (`in`, `out`, `inout`), turned round when conjugated. */
            direction?: string;
            /** The items the port names as what it carries (`ref :>> topic = …`): each by name, with its type and doc. */
            items: { id: string; name: string; typeLabel?: string; doc?: string }[];
            /** Its other attributes, as `name: value` with an enumeration value's literal alone (`network`). */
            details: string[];
        };
    }[];
}

/** The definitions of the model by their short name, when the name is one definition's; built once per model. */
const definitionIndexes = new WeakMap<MemoModelDTO, Map<string, MemoElement | undefined>>();
function definitionsByName(model: MemoModelDTO): Map<string, MemoElement | undefined> {
    let index = definitionIndexes.get(model);
    if (!index) {
        index = new Map();
        for (const element of Object.values(model.elements)) {
            if (!element.isDefinition) continue;
            const name = element.shortName ?? element.name;
            index.set(name, index.has(name) ? undefined : element);
        }
        definitionIndexes.set(model, index);
    }
    return index;
}

/** The model's relationships by id, built once per model. */
const relationshipIndexes = new WeakMap<MemoModelDTO, Map<string, MemoModelDTO['relationships'][number]>>();
function relationshipsById(model: MemoModelDTO): Map<string, MemoModelDTO['relationships'][number]> {
    let index = relationshipIndexes.get(model);
    if (!index) relationshipIndexes.set(model, index = new Map(model.relationships.map(r => [r.id, r])));
    return index;
}

/** An element's definition: the closure's answer, else the one definition of its kind's name. */
function definitionOf(model: MemoModelDTO, element: MemoElement): MemoElement | undefined {
    const resolved = model.workspaceMembership?.definitionOf?.[element.id];
    return (resolved ? model.elements[resolved] : undefined) ?? definitionsByName(model).get(element.kind);
}

const docOf = (model: MemoModelDTO, element: MemoElement | undefined): string | undefined =>
    element ? (element.doc?.trim() || (element.isDefinition ? undefined : definitionOf(model, element)?.doc?.trim()) || undefined) : undefined;

/** The model's items by their short name, when the name is one item's; built once per model. */
const itemIndexes = new WeakMap<MemoModelDTO, Map<string, MemoElement | undefined>>();
function itemsByName(model: MemoModelDTO): Map<string, MemoElement | undefined> {
    let index = itemIndexes.get(model);
    if (!index) {
        index = new Map();
        for (const element of Object.values(model.elements)) {
            if (element.construct !== 'item' || element.isDefinition) continue;
            const name = element.id.split('::').pop()!;
            index.set(name, index.has(name) ? undefined : element);
        }
        itemIndexes.set(model, index);
    }
    return index;
}

/** Attributes that say nothing about a port to a reader: its label (its name already) and the type it is a usage of. */
const QUIET_ATTRIBUTES = new Set(['label', 'usageType', 'providedId']);
const CONJUGATE: Record<string, string> = { in: 'out', out: 'in', inout: 'inout' };

/** A kind's label, from the registry. */
const kindLabelOf = (model: MemoModelDTO, kind: string | undefined): string | undefined =>
    kind ? ((model.registries?.kinds ?? []).find(k => k.name === kind)?.label ?? kind) : undefined;

/** What the model says about an interface and the parts and ports it joins. */
export function describeInterface(model: MemoModelDTO, found: InterfaceBetween): InterfaceDescription {
    const relationship = relationshipsById(model).get(found.id);
    const definition = found.kind ? definitionsByName(model).get(found.kind) : undefined;
    const end = (e: InterfaceEnd) => {
        const part = model.elements[e.ownerId];
        const port = model.elements[e.portId];
        const isPort = port !== undefined && port.construct === 'port';
        // An attribute whose value names an item is what the port carries; the rest are its details.
        const items: InterfaceDescription['ends'][number]['port']['items'] = [];
        const details: string[] = [];
        for (const [key, value] of Object.entries(isPort ? port.attributes ?? {} : {})) {
            if (QUIET_ATTRIBUTES.has(key) || !value) continue;
            const named = value.split(',').map(v => v.trim()).filter(Boolean).map(v => itemsByName(model).get(v.split('::').pop()!));
            if (named.length > 0 && named.every(Boolean)) {
                for (const item of named as MemoElement[]) {
                    items.push({
                        id: item.id, name: item.name, ...(item.kind && item.kind !== 'Unknown' ? { typeLabel: kindLabelOf(model, item.kind) ?? item.kind } : {}),
                        ...(docOf(model, item) ? { doc: docOf(model, item) } : {}),
                    });
                }
            } else {
                details.push(`${key}: ${value.split(',').map(v => v.trim().split('::').pop()).join(', ')}`);
            }
        }
        const declared = isPort ? port.portSpec?.direction : undefined;
        const direction = declared && port!.portSpec?.isConjugated ? CONJUGATE[declared] ?? declared : declared;
        return {
            part: { id: e.ownerId, name: part?.name ?? e.ownerId, ...(docOf(model, part) ? { doc: docOf(model, part) } : {}) },
            port: {
                id: e.portId, name: port?.name ?? e.portId, items, details, ...(direction ? { direction } : {}),
                ...(port && port.construct === 'port' && docOf(model, port) ? { doc: docOf(model, port) } : {}),
                // A port the compiler could not type says `Unknown`: that is no type to tell a reader.
                ...(port && port.construct === 'port' && port.kind && port.kind !== 'Unknown' ? { typeLabel: kindLabelOf(model, port.kind) } : {}),
                ...(e.viaPortId ? { viaPortName: model.elements[e.viaPortId]?.name ?? e.viaPortId } : {}),
            },
        };
    };
    const doc = relationship?.doc?.trim() || definition?.doc?.trim();
    return {
        ...(doc ? { doc } : {}),
        ...(found.kind ? { kindLabel: kindLabelOf(model, found.kind) } : {}),
        ends: [end(found.from), end(found.to)],
    };
}

// ─── Markdown ────────────────────────────────────────────────────────────────

/** Text for a table cell or a line: no pipes or newlines; an identifier with `_` or `*` in code so it is not emphasis. */
function cell(text: string): string {
    const flat = text.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim();
    return /[_*]/.test(flat) && !/\s/.test(flat) ? `\`${flat}\`` : flat;
}
/** Prose: newlines folded, nothing else touched. */
const prose = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim();

/** The interfaces a question asks for, as Markdown a document can hold. */
export function interfacesDocument(model: MemoModelDTO, query: InterfacesQuery, options: InterfacesDocumentOptions = {}): InterfacesDocument {
    const display = options.display ?? 'both';
    const missing = [query.of, query.with].filter((id): id is string => Boolean(id) && !model.elements[id!]);
    if (missing.length > 0) {
        const error = `${missing.join(', ')} not found in the model`;
        return { markdown: `_[interfaces: ${error}]_`, count: 0, error };
    }
    const name = (id: string) => model.elements[id]?.name ?? id;
    const a = query.of;
    const b = query.with;
    const family = portTypeList(query.ports).length ? ` on ${portTypesPhrase(model, query.ports)} ports` : '';
    const all = interfacesFor(model, query);
    if (all.length === 0) {
        const markdown = b
            ? `_No interfaces${family} between ${cell(name(a))} and ${cell(name(b))}._`
            : `_No interfaces${family} cross the boundary of ${cell(name(a))}._`;
        return { markdown, count: 0 };
    }

    // One part asked about: the other end is wherever it is; rows are grouped by that part.
    const other = (f: InterfaceBetween): InterfaceEnd => (f.from.ownerId === a && f.to.ownerId !== a ? f.to : f.from);
    const on = (f: InterfaceBetween, owner: string): InterfaceEnd => (f.from.ownerId === owner ? f.from : f.to);
    const sorted = b ? all : [...all].sort((x, y) => name(other(x).ownerId).localeCompare(name(other(y).ownerId)) || x.name.localeCompare(y.name));
    const shown = options.limit !== undefined ? sorted.slice(0, options.limit) : sorted;
    const port = (e: InterfaceEnd) => `${cell(name(e.portId))}${e.viaPortId ? ` via ${cell(name(e.viaPortId))}` : ''}`;
    const kind = (f: InterfaceBetween) => cell(kindLabelOf(model, f.kind) ?? (f.relation === 'connect' ? 'Connection' : '—'));
    const itemLabel = (item: string) => definitionsByName(model).get(item)?.name ?? item;
    const carried = (f: InterfaceBetween) => [...new Set(f.carries.map(c => {
        const what = c.item ? itemLabel(c.item) : 'a flow with no named item';
        const path = c.allocated ? model.elements[c.flowId.slice(0, c.flowId.lastIndexOf('::'))]?.name : undefined;
        return path ? `${what} (${path})` : what;
    }))].join(', ');

    const out: string[] = [];
    const counterparts = new Map<string, number>();
    if (!b) for (const f of all) counterparts.set(other(f).ownerId, (counterparts.get(other(f).ownerId) ?? 0) + 1);
    out.push(b
        ? `**${all.length}** interface${all.length === 1 ? '' : 's'}${family} between ${cell(name(a))} and ${cell(name(b))}.`
        : `**${all.length}** interface${all.length === 1 ? '' : 's'}${family} cross the boundary of ${cell(name(a))}, to ${counterparts.size} other part${counterparts.size === 1 ? '' : 's'}.`);

    // The parts: the one asked about first, then the other side, with how many interfaces each has and what the model
    // says each is. Left out when it would only repeat the sentence above (one part on the other side, none described).
    const partRows: Array<[string, number]> = b
        ? [[a, all.length], [b, all.length]]
        : [[a, all.length], ...[...counterparts].sort((x, y) => y[1] - x[1] || name(x[0]).localeCompare(name(y[0])))];
    const partDocs = new Map(partRows.map(([id]) => [id, docOf(model, model.elements[id])]));
    const anyPartDoc = [...partDocs.values()].some(Boolean);
    if (anyPartDoc || (!b && counterparts.size > 1)) {
        out.push('', `| Part | Interfaces${anyPartDoc ? ' | Description' : ''} |`, `|---|---${anyPartDoc ? '|---' : ''}|`);
        for (const [id, n] of partRows) {
            const label = id === a && !b ? `${cell(name(id))} (asked about)` : cell(name(id));
            out.push(`| ${label} | ${n}${anyPartDoc ? ` | ${partDocs.get(id) ? cell(partDocs.get(id)!) : '—'}` : ''} |`);
        }
    }

    if (display !== 'details') {
        // A column with nothing to say in any row is left out: Kind when no interface is typed by a definition (each
        // is a plain connection, as the details say), Carries when nothing flows over any of them.
        const columns: Array<[string, (f: InterfaceBetween) => string]> = [
            ['Interface', f => cell(f.name)],
            ...(shown.some(f => f.kind) ? [['Kind', kind] as [string, (f: InterfaceBetween) => string]] : []),
            [`Port on ${cell(name(a))}`, f => port(on(f, a))],
            ...(b
                ? [[`Port on ${cell(name(b))}`, (f: InterfaceBetween) => port(on(f, b))] as [string, (f: InterfaceBetween) => string]]
                : [['Other part', (f: InterfaceBetween) => cell(name(other(f).ownerId))], ['Its port', (f: InterfaceBetween) => port(other(f))]] as Array<[string, (f: InterfaceBetween) => string]>),
            ...(shown.some(f => f.carries.length > 0) ? [['Carries', (f: InterfaceBetween) => cell(carried(f) || '—')] as [string, (f: InterfaceBetween) => string]] : []),
        ];
        out.push('', `| ${columns.map(([heading]) => heading).join(' | ')} |`, `|${columns.map(() => '---').join('|')}|`);
        for (const f of shown) out.push(`| ${columns.map(([, value]) => value(f)).join(' | ')} |`);
    }

    if (display !== 'table') {
        const hashes = '#'.repeat(Math.min(6, Math.max(2, options.detailLevel ?? 4)));
        for (const f of shown) {
            const described = describeInterface(model, f);
            out.push('', `${hashes} ${prose(f.name)}`, '');
            out.push(described.doc ? prose(described.doc) : '_The model gives no description of this interface._');
            // What is true of the interface as a whole, on one line.
            const facts = [
                `**Kind:** ${described.kindLabel ? cell(described.kindLabel) : f.relation === 'connect' ? 'Connection' : '—'}`,
                ...(f.carries.length > 0 ? [`**Carries:** ${cell(carried(f))}`] : []),
                ...Object.entries(f.attributes).filter(([k]) => !QUIET_ATTRIBUTES.has(k)).map(([k, v]) => `**${cell(k)}:** ${cell(v.split('::').pop() ?? v)}`),
            ];
            out.push('', facts.join(' · '));
            // One row per end, the part the document is about first. A column no end has anything for is left out.
            const ends = described.ends[0].part.id === on(f, a).ownerId ? described.ends : [...described.ends].reverse();
            type End = typeof ends[number];
            const flows = (e: End) => e.port.items.map(item => `${cell(item.name)}${item.typeLabel ? ` (${cell(item.typeLabel)})` : ''}${item.doc ? `: ${cell(item.doc)}` : ''}`).join('; ');
            const columns: Array<[string, (e: End) => string]> = [
                ['Part', e => cell(e.part.name)],
                ['Port', e => `${cell(e.port.name)}${e.port.viaPortName ? ` via ${cell(e.port.viaPortName)}` : ''}`],
                ...(ends.some(e => e.port.typeLabel) ? [['Type', (e: End) => (e.port.typeLabel ? cell(e.port.typeLabel) : '—')] as [string, (e: End) => string]] : []),
                ...(ends.some(e => e.port.direction) ? [['Direction', (e: End) => e.port.direction ?? '—'] as [string, (e: End) => string]] : []),
                ...(ends.some(e => e.port.items.length > 0) ? [['What can flow', (e: End) => flows(e) || '—'] as [string, (e: End) => string]] : []),
                ...(ends.some(e => e.port.details.length > 0) ? [['Details', (e: End) => (e.port.details.length ? cell(e.port.details.join(', ')) : '—')] as [string, (e: End) => string]] : []),
                ...(ends.some(e => e.port.doc) ? [['Port description', (e: End) => (e.port.doc ? cell(e.port.doc) : '—')] as [string, (e: End) => string]] : []),
            ];
            out.push('', `| ${columns.map(([heading]) => heading).join(' | ')} |`, `|${columns.map(() => '---').join('|')}|`);
            for (const e of ends) out.push(`| ${columns.map(([, value]) => value(e)).join(' | ')} |`);
        }
    }

    // The rows a limit leaves out are counted, so a reader knows the list is not all there is.
    const left = all.length - shown.length;
    if (left > 0) out.push('', `_…and ${left} more interface${left === 1 ? '' : 's'}, not listed here._`);
    return { markdown: out.join('\n'), count: all.length };
}
