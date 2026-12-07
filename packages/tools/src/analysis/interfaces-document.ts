// ─── Interfaces as a section of a document ───────────────────────────────────
//
// The one place an interface answer becomes text a person reads. It reads as a description of the part, in the
// order an architect explains one: what the part is (its description from the model), the list of its ports, each
// port in turn grouped by its type (what it carries, which way, to whom), the parts it connects to, and what the
// model has yet to say. Every surface renders through this: the Interfaces page's preview, a document's
// ```memo-query``` block with `select: interfaces`, the `{{interfaces:A | B}}` shorthand, and `memo export dhf`
// on the command line. It writes Markdown, so the HTML, Word and PDF exports say the same thing.
//
//   ```memo-query
//   select: interfaces
//   of: hardware::interfaceUnit                   # the part described
//   with: hardware::generator                     # optional: only its ports that connect to this part
//   ports: PhysicalPort                          # optional: port types, comma-separated; subtypes count
//   sections: overview, ports, port-details      # optional: which sections, in this order (default: all six)
//   group: type                                  # optional: type (default) | none, how port details are grouped
//   ```
//
// A document can hold one block per section, each under its own heading with the author's text around it; a block
// with one section writes no title of its own. Every description is the element's `doc` (else its definition's);
// what the model does not describe is said in a short line and gathered under Gaps in the model.
// ─────────────────────────────────────────────────────────────────────────────

import type { MemoElement, MemoModelDTO } from '../model/semantic.js';
import { interfacesBetween, interfacesOf, type InterfaceBetween, type InterfaceEnd } from './interfaces-between.js';
import { interfaceParts, portIsOfType, portTypeList, portTypesByKind, type InterfaceParts } from './interface-parts.js';
import { BOOKKEEPING_ATTRIBUTES, dataElements, kindChain, kindLabel, plainValue, readPort, type CarriedItem, type PortReading } from './port-reading.js';

/**
 * What is asked: one part's boundary, or the interfaces between two parts; optionally only on ports of some types.
 * `ports` names one port type or several, comma separated (`RosPublisher, EthernetConnectorPort`); a port answers
 * to its own type and to every type that type specializes, so a family (`SoftwarePort`) takes in all its kinds.
 */
export interface InterfacesQuery { of: string; with?: string; ports?: string }

/** The older `display:` key: `table` is the overview and port list, `details` the descriptions; still read. */
export type InterfacesDisplay = 'table' | 'details' | 'both';

/** The sections a block can write, in their default order. */
export const INTERFACES_SECTIONS = ['overview', 'ports', 'port-details', 'connected-parts', 'characteristics', 'gaps'] as const;
/** Names a block may still use for a section: `open-items` was the gaps section's first name. */
const SECTION_ALIASES: Record<string, InterfacesSection> = { 'open-items': 'gaps' };
export type InterfacesSection = typeof INTERFACES_SECTIONS[number];
export type InterfacesGrouping = 'type' | 'none';

/** How a block lays out its answer: which sections in which order, and how ports are grouped. */
export interface InterfacesLayout { sections?: InterfacesSection[]; group?: InterfacesGrouping }

export interface InterfacesDocumentOptions extends InterfacesLayout {
    /** Read when `sections` is not given. */
    display?: InterfacesDisplay;
    /** At most this many ports are written; the rest are counted. For a preview, never for a document. */
    limit?: number;
    /** The level of the section's top headings: `###` by default. Word and PDF keep `###` and `####` only. */
    headingLevel?: number;
}

const SECTIONS_OF_DISPLAY: Record<InterfacesDisplay, InterfacesSection[]> = {
    table: ['overview', 'ports'],
    details: ['overview', 'port-details', 'connected-parts', 'characteristics', 'gaps'],
    both: [...INTERFACES_SECTIONS],
};

/**
 * The layout a block's keys ask for (`sections:`, `group:`, the older `display:`), and what in them is not
 * understood. `get` reads one key's value as written.
 */
export function interfacesLayout(get: (key: string) => string | undefined): InterfacesLayout & { problems: string[] } {
    const problems: string[] = [];
    const layout: InterfacesLayout = {};
    const sections = get('sections')?.trim();
    const display = get('display')?.trim();
    if (sections) {
        const names = sections.replace(/[\[\]]/g, '').split(/[,\s]+/).filter(Boolean).map(n => SECTION_ALIASES[n] ?? n);
        const unknown = names.filter(n => !(INTERFACES_SECTIONS as readonly string[]).includes(n));
        if (unknown.length) problems.push(`unknown section ${unknown.join(', ')} (known: ${INTERFACES_SECTIONS.join(', ')})`);
        const known = names.filter((n): n is InterfacesSection => (INTERFACES_SECTIONS as readonly string[]).includes(n));
        if (known.length) layout.sections = [...new Set(known)];
    } else if (display) {
        if (display in SECTIONS_OF_DISPLAY) layout.sections = SECTIONS_OF_DISPLAY[display as InterfacesDisplay];
        else problems.push(`unknown \`display: ${display}\` (known: table, details, both)`);
    }
    const group = get('group')?.trim();
    if (group) {
        if (group === 'type' || group === 'none') layout.group = group;
        else problems.push(`unknown \`group: ${group}\` (known: type, none)`);
    }
    return { ...layout, problems };
}

export interface InterfacesDocument {
    markdown: string;
    /** How many ports the section covers (before any limit). */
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
export function interfacesQueryBlock(query: InterfacesQuery, layout: InterfacesLayout = {}): string {
    const sections = layout.sections && layout.sections.join(',') !== INTERFACES_SECTIONS.join(',') ? layout.sections : undefined;
    return ['```memo-query', 'select: interfaces', `of: ${query.of}`,
        ...(query.with ? [`with: ${query.with}`] : []), ...(query.ports ? [`ports: ${query.ports}`] : []),
        ...(sections ? [`sections: ${sections.join(', ')}`] : []), ...(layout.group === 'none' ? ['group: none'] : []), '```'].join('\n');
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

/** What the model says of one interface: its description (the usage's, else its definition's) and its kind. */
export interface InterfaceDescription { doc?: string; kindLabel?: string }

/** The model's relationships by id, built once per model. */
const relationshipIndexes = new WeakMap<MemoModelDTO, Map<string, MemoModelDTO['relationships'][number]>>();
function relationshipsById(model: MemoModelDTO): Map<string, MemoModelDTO['relationships'][number]> {
    let index = relationshipIndexes.get(model);
    if (!index) relationshipIndexes.set(model, index = new Map(model.relationships.map(r => [r.id, r])));
    return index;
}

/** The definitions of the model by their short name, when the name is one definition's; built once per model. */
const definitionIndexes = new WeakMap<MemoModelDTO, Map<string, MemoElement | undefined>>();
function definitionsByName(model: MemoModelDTO): Map<string, MemoElement | undefined> {
    let index = definitionIndexes.get(model);
    if (!index) {
        index = new Map();
        for (const element of Object.values(model.elements)) {
            if (!element.isDefinition) continue;
            const name = element.shortName ?? element.id.split('::').pop()!;
            index.set(name, index.has(name) ? undefined : element);
        }
        definitionIndexes.set(model, index);
    }
    return index;
}

/** An element's own `doc`, else its definition's. */
function docOf(model: MemoModelDTO, element: MemoElement | undefined): string | undefined {
    if (!element) return undefined;
    const own = element.doc?.trim();
    if (own || element.isDefinition) return own || undefined;
    const resolved = model.workspaceMembership?.definitionOf?.[element.id];
    const definition = (resolved ? model.elements[resolved] : undefined) ?? definitionsByName(model).get(element.kind);
    return definition?.doc?.trim() || undefined;
}

/** A kind's label, from the registry. */
const kindLabelOf = (model: MemoModelDTO, kind: string | undefined): string | undefined =>
    kind ? ((model.registries?.kinds ?? []).find(k => k.name === kind)?.label ?? kind) : undefined;

export function describeInterface(model: MemoModelDTO, found: InterfaceBetween): InterfaceDescription {
    const definition = found.kind ? definitionsByName(model).get(found.kind) : undefined;
    const doc = relationshipsById(model).get(found.id)?.doc?.trim() || definition?.doc?.trim();
    return { ...(doc ? { doc } : {}), ...(found.kind ? { kindLabel: kindLabelOf(model, found.kind) } : {}) };
}

// ─── Markdown ────────────────────────────────────────────────────────────────

/**
 * Text for a table cell or a line: no pipes or newlines. An identifier stays plain text (an `_` inside a word is a
 * letter to every renderer); only one an `_` or `*` could still turn to emphasis, at a word's edge, is set as code.
 */
function cell(text: string): string {
    const flat = text.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim();
    return /\*|(^|\s)_|_($|\s)/.test(flat) ? `\`${flat}\`` : flat;
}
/** Prose: newlines folded, nothing else touched. */
const prose = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim();
/** A sentence: prose ending in a full stop. */
const sentence = (text: string) => { const t = prose(text); return /[.!?:]$/.test(t) ? t : `${t}.`; };
/** A model attribute's name as the model spells it. */
const attributeName = (key: string) => `\`${key}\``;
const capital = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text);
const count = (n: number, word: string, plural = `${word}s`) => `${n} ${n === 1 ? word : plural}`;
/** "a", "a and b", "a, b and c". */
const andList = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const missing = (what: string) => `_${what}_`;
/** "a" or "an" before a phrase, by its sound: "an RF cable", "a USB jack", "an interface", "a unit". */
function article(phrase: string): string {
    const word = phrase.replace(/^[^A-Za-z]+/, '');
    // An acronym spelled out letter by letter (RF, FPGA) sounds its first letter; one said as a word (ROS) reads as one.
    const acronym = /^[A-Z]{2,}/.exec(word)?.[0];
    const spelled = acronym !== undefined && (acronym.length === 2 || !/[AEIOU]/.test(acronym[1]));
    const vowel = spelled ? /^[AEFHILMNORSX]/.test(word) : /^[aeiou]/i.test(word) && !/^(u[nst][aeiou]|uni|use|usu|usb|eu|one)/i.test(word);
    return `${vowel ? 'an' : 'a'} ${phrase}`;
}
/** A type's label inside a sentence: "Physical port" → "physical port"; "ROS publisher" stays. */
const inSentence = (label: string) => (/^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label);

/** A table whose columns each say whether they have anything to show; a column with nothing in any row is left out. */
function table<T>(rows: T[], columns: Array<{ heading: string; value: (row: T) => string; optional?: boolean }>): string[] {
    const kept = columns.filter(c => !c.optional || rows.some(r => c.value(r)));
    return [
        `| ${kept.map(c => c.heading).join(' | ')} |`, `|${kept.map(() => '---').join('|')}|`,
        ...rows.map(r => `| ${kept.map(c => c.value(r) || '—').join(' | ')} |`),
    ];
}

/** One port on the asked part's side, with the interfaces that leave through it. */
interface BoundaryPort { id: string; ownerId: string; viaPortId?: string; links: InterfaceBetween[] }

/** How the model's parts nest (owner, else the part that composes it), built once per model. */
const partsIndexes = new WeakMap<MemoModelDTO, InterfaceParts>();
function partsOf(model: MemoModelDTO): InterfaceParts {
    let index = partsIndexes.get(model);
    if (!index) partsIndexes.set(model, index = interfaceParts(model));
    return index;
}

/** The parts an element sits within, outermost first. */
function within(model: MemoModelDTO, id: string): string[] {
    const parts = partsOf(model).parts;
    const chain: string[] = [];
    for (let at = parts[id]?.parent, n = 0; at && n < 12; at = parts[at]?.parent, n++) chain.unshift(parts[at]?.name ?? model.elements[at]?.name ?? at);
    return chain;
}

/** "store (SW-12) is a ROS node, part of Software › ROS." — what a part is and where it sits. */
function identity(model: MemoModelDTO, id: string): string {
    const part = model.elements[id];
    const ident = part?.attributes?.providedId ?? part?.displayId;
    const type = part?.kind && part.kind !== 'Unknown' ? kindLabel(model, part.kind) ?? part.kind : undefined;
    const chain = within(model, id);
    const what = type ? ` is ${article(type)}` : '';
    const where = chain.length ? `${what ? ',' : ' is'} part of ${chain.map(cell).join(' › ')}` : '';
    return what || where ? `**${cell(part?.name ?? id)}**${ident && ident !== part?.name ? ` (${cell(ident)})` : ''}${what}${where}.` : '';
}

/** The ancestors of a part (owner, else the part that composes it), outermost first, as ids. */
function contextOf(model: MemoModelDTO, id: string): string[] {
    const parts = partsOf(model).parts;
    const chain: string[] = [];
    for (let at = parts[id]?.parent, n = 0; at && n < 12; at = parts[at]?.parent, n++) chain.unshift(at);
    return chain;
}

/** How many elements carry each `doc` text as their own, built once per model: a text many share says nothing specific. */
const docCounts = new WeakMap<MemoModelDTO, Map<string, number>>();
function sharedBy(model: MemoModelDTO, doc: string): number {
    let counts = docCounts.get(model);
    if (!counts) {
        counts = new Map();
        for (const e of Object.values(model.elements)) { const d = e.doc?.trim(); if (d) counts.set(d, (counts.get(d) ?? 0) + 1); }
        docCounts.set(model, counts);
    }
    return counts.get(doc.trim()) ?? 0;
}
/** A description shared by this many elements or more is boilerplate, not a description of any one of them. */
const BOILERPLATE = 3;

/** The ontology attribute every part says its purpose in. */
const RESPONSIBILITY = 'responsibility';

/** "publishedTopicCount" → "Published topic count"; "rosHost" → "ROS host" stays readable. */
function humanize(key: string): string {
    const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(/[\s_]+/);
    return capital(words.map((w, i) => (i > 0 && !/^[A-Z]{2,}$/.test(w) ? w.toLowerCase() : w)).join(' '))
        .replace(/\b[Rr]os\b/g, 'ROS').replace(/\b[Qq]os\b/g, 'QoS').replace(/\b[Ii]d\b/g, 'ID').replace(/ hz$/i, ' (Hz)').replace(/ ms$/i, ' (ms)');
}

/** Attributes as one readable line: "Transport: tcpros · Publishing hosts: generator". */
function inlineFacts(facts: ReadonlyArray<readonly [string, string]>): string {
    return facts.map(([k, v]) => `${humanize(k)}: ${cell(v)}`).join(' · ');
}

/** What a part states (its attributes but bookkeeping and its responsibility), with what the ontology says each means. */
function propertiesTable(model: MemoModelDTO, id: string): string[] {
    const part = model.elements[id];
    const meaning = new Map<string, string>();
    for (const kind of kindChain(model, part?.kind)) for (const attr of kind.attributes ?? []) if (attr.doc && !meaning.has(attr.name)) meaning.set(attr.name, attr.doc);
    const rows = Object.entries(part?.attributes ?? {})
        .filter(([key, value]) => value && key !== RESPONSIBILITY && !BOOKKEEPING_ATTRIBUTES.has(key));
    if (rows.length === 0) return [];
    return table(rows, [
        { heading: 'Property', value: ([key]) => cell(humanize(key)) },
        { heading: 'Value', value: ([, value]) => cell(plainValue(value)) },
        { heading: 'Meaning', value: ([key]) => (meaning.get(key) ? cell(sentence(meaning.get(key)!)) : ''), optional: true },
    ]);
}

/**
 * The interfaces a question asks for, as a description of the part: an overview (its description, what it is, how
 * many ports of which types, whom it connects to), the list of its ports, each port described in turn (grouped by
 * type, each group introduced by its type's description), the parts it connects to, and the open items. The
 * sections, their order and the grouping are the block's to choose (`InterfacesLayout`).
 */
export function interfacesDocument(model: MemoModelDTO, query: InterfacesQuery, options: InterfacesDocumentOptions = {}): InterfacesDocument {
    const absent = [query.of, query.with].filter((id): id is string => Boolean(id) && !model.elements[id!]);
    if (absent.length > 0) {
        const error = `${absent.join(', ')} not found in the model`;
        return { markdown: `_[interfaces: ${error}]_`, count: 0, error };
    }
    const sections = options.sections?.length ? options.sections : SECTIONS_OF_DISPLAY[options.display ?? 'both'];
    const grouped = (options.group ?? 'type') === 'type';
    const name = (id: string) => model.elements[id]?.name ?? id;
    const named = (id: string) => `**${cell(name(id))}**`;
    const a = query.of;
    const b = query.with;
    const wanted = portTypeList(query.ports);
    const types = portTypesByKind(model);
    const family = wanted.length ? ` of type ${portTypesPhrase(model, query.ports)}` : '';
    const links = interfacesFor(model, query);
    const side = (f: InterfaceBetween): InterfaceEnd => (f.from.ownerId === a || (b && f.to.ownerId === b) ? f.from : f.to);
    const far = (f: InterfaceBetween): InterfaceEnd => (side(f) === f.from ? f.to : f.from);

    // Headings: Word and PDF keep two levels inside a document section (### and ####). A section's title takes one
    // when the block writes more than one section; a port takes the next; a type group takes one only if one is left,
    // else it opens with its name in bold.
    const top = Math.min(5, Math.max(2, options.headingLevel ?? 3));
    const titled = sections.length > 1;
    const h = (depth: number, text: string) => `${'#'.repeat(top + depth)} ${text}`;
    const groupDepth = titled ? undefined : 0;
    const itemDepth = titled ? 1 : grouped ? 1 : 0;

    // The ports on the asked side: every port the part has (of the asked types), connected or not, and the ports of
    // parts inside it that an interface leaves through. Between two parts, only the ports that reach the other.
    const ports = new Map<string, BoundaryPort>();
    if (!b) {
        for (const portId of model.elements[a]?.ownedPorts ?? Object.values(model.elements).filter(e => e.owner === a && e.construct === 'port').map(e => e.id)) {
            if (!model.elements[portId] || (wanted.length && !portIsOfType(model, portId, wanted, types))) continue;
            ports.set(portId, { id: portId, ownerId: a, links: [] });
        }
    }
    for (const f of links) {
        const end = side(f);
        const entry = ports.get(end.portId) ?? { id: end.portId, ownerId: end.ownerId, ...(end.viaPortId ? { viaPortId: end.viaPortId } : {}), links: [] };
        entry.links.push(f);
        ports.set(end.portId, entry);
    }
    const readings = new Map<string, PortReading>();
    const reading = (p: BoundaryPort) => { let r = readings.get(p.id); if (!r) readings.set(p.id, r = readPort(model, p.id)); return r; };
    // A port's type as the ontology names it ("ROS publisher"), read once per port kind: grouping and counting go over
    // every port, the full reading only over the ports described.
    const labels = new Map<string, string>();
    const typeOf = (p: BoundaryPort) => {
        const kind = model.elements[p.id]?.kind ?? '';
        let label = labels.get(kind);
        if (label === undefined) { const r = reading(p); labels.set(kind, label = r.baseTypeLabel ?? r.typeLabel ?? ''); }
        return label;
    };
    const groupOf = (p: BoundaryPort) => (grouped ? typeOf(p) || 'Other' : '');
    const all = [...ports.values()].sort((x, y) => groupOf(x).localeCompare(groupOf(y)) || name(x.id).localeCompare(name(y.id)));
    const shown = options.limit !== undefined ? all.slice(0, options.limit) : all;
    const left = all.length - shown.length;
    const more = left > 0 ? ['', `${count(left, 'more port')} not described here.`] : [];

    const portName = (p: BoundaryPort) => `${cell(name(p.id))}${p.ownerId !== a ? ` (on ${cell(name(p.ownerId))})` : ''}${p.viaPortId ? ` via ${cell(name(p.viaPortId))}` : ''}`;
    const entitiesOf = (p: BoundaryPort) => [...new Set(p.links.map(f => far(f).ownerId))];
    const entities = [...new Set(shown.flatMap(entitiesOf))].sort((x, y) => name(x).localeCompare(name(y)));
    const itemName = (c: CarriedItem) => c.item?.name ?? c.feature;
    const itemType = (c: CarriedItem) => c.item?.typeName ?? c.typeLabel;
    /** "/status (msgs/Status)", or the type alone when the item is named as its port is. */
    const carried = (p: BoundaryPort, c: CarriedItem) => {
        const type = itemType(c);
        return itemName(c) === name(p.id) && type ? cell(type) : `${cell(itemName(c))}${type ? ` (${cell(type)})` : ''}`;
    };
    const carriedBold = (p: BoundaryPort, c: CarriedItem) => {
        const type = itemType(c);
        return itemName(c) === name(p.id) && type ? `**${cell(type)}**` : `**${cell(itemName(c))}**${type ? ` (${cell(type)})` : ''}`;
    };
    const verbOf = (r: PortReading, c?: CarriedItem) => c?.verb ?? r.verb ?? (c?.direction ?? r.direction) ?? '';
    /** "2 ROS publishers and 1 ROS subscriber"; "both ROS publishers" when there is one type. */
    const typeCounts = (list: BoundaryPort[]) => {
        const byType = new Map<string, number>();
        for (const p of list) {
            const label = typeOf(p);
            const t = /^port$/i.test(label) || !label ? 'other port' : inSentence(label);
            byType.set(t, (byType.get(t) ?? 0) + 1);
        }
        if (byType.size === 1) {
            const [t] = [...byType.keys()];
            return list.length === 1 ? `${article(t)}` : `${list.length === 2 ? 'both' : 'all'} ${t}s`;
        }
        return andList([...byType].map(([t, n]) => `${n} ${t}${n === 1 ? '' : 's'}`));
    };

    // ─── The boundary: what holds the part, and where each part at the other end sits relative to it ───
    const homeChain = contextOf(model, a);
    const home = homeChain[homeChain.length - 1];
    const isInside = (e: string) => Boolean(home) && contextOf(model, e).includes(home!);
    /** Where a part outside sits, from where its chain leaves the asked part's: "Remote Control Software". */
    const whereOf = (e: string) => {
        const chain = contextOf(model, e);
        let i = 0;
        while (i < chain.length && chain[i] === homeChain[i]) i++;
        return chain.slice(i).map(id => cell(name(id))).join(' › ');
    };

    // ─── Gaps: what the model does not yet say, gathered whatever sections are shown ───
    const open: string[] = [];
    // What the part is for: the ontology's responsibility attribute, and a description of its own.
    const part = model.elements[a];
    const responsibility = part?.attributes?.[RESPONSIBILITY] ? plainValue(part.attributes[RESPONSIBILITY]) : undefined;
    const partDoc = docOf(model, part);
    const boilerplate = partDoc && part?.doc?.trim() === partDoc && sharedBy(model, partDoc) >= BOILERPLATE ? sharedBy(model, partDoc) : 0;
    const declaresResponsibility = kindChain(model, part?.kind).some(k => k.attributes?.some(x => x.name === RESPONSIBILITY));
    const purposeGaps = [
        ...(!responsibility && declaresResponsibility ? [`its responsibility (\`${RESPONSIBILITY}\`)`] : []),
        ...(!partDoc ? ['a description'] : boilerplate ? [`a description of its own (its text is shared by ${boilerplate} elements)`] : []),
    ];
    if (purposeGaps.length) open.push(`${named(a)}: what it is for, ${andList(purposeGaps)}.`);
    for (const p of shown) {
        const r = reading(p);
        if (!docOf(model, model.elements[p.id])) open.push(`Port ${named(p.id)}: a description of what it is for.`);
        if (p.links.length === 0) open.push(`Port ${named(p.id)}: it is not connected to anything.`);
        // What the port leaves empty but the item it carries states (a topic's transport) is not missing.
        const said = new Set(r.carries.flatMap(c => (c.item?.details ?? []).map(d => d.slice(0, d.indexOf(': ')))));
        const unstated = r.unstated.filter(k => !said.has(k));
        if (unstated.length) open.push(`Port ${named(p.id)}: no value yet for ${andList(unstated.map(k => humanize(k).toLowerCase().replace(/\bros\b/g, 'ROS').replace(/\bqos\b/g, 'QoS')))}.`);
        for (const c of r.carries) if (c.item ? !c.item.doc : !c.typeDoc) open.push(`${capital(cell(itemName(c)))}, carried by ${named(p.id)}: a description.`);
    }
    for (const e of entities) if (!docOf(model, model.elements[e])) open.push(`${named(e)}: a description of the part.`);
    const openItems = [...new Set(open)];

    // ─── The sections ───
    const write: Record<InterfacesSection, () => string[]> = {
        overview: () => {
            const out: string[] = [];
            // What it is for comes first: its responsibility, then its own description. A text many elements share is
            // named for what it is rather than read as this part's purpose.
            if (responsibility) out.push(`**Responsibility.** ${sentence(responsibility)}`);
            if (partDoc && !boilerplate) out.push(...(out.length ? [''] : []), prose(partDoc));
            if (!responsibility && (!partDoc || boilerplate)) {
                out.push(...(out.length ? [''] : []), missing(boilerplate
                    ? `The model does not yet say what ${cell(name(a))} is for: its description, "${prose(partDoc!)}", is shared by ${boilerplate} elements.`
                    : `The model does not yet say what ${cell(name(a))} is for.`));
            }
            const is = identity(model, a);
            const connected = all.filter(p => p.links.length > 0).length;
            // The parts it reaches: named up to eight, from the ports described; the rest counted.
            const reached = new Set(all.flatMap(entitiesOf)).size;
            const listed = entities.slice(0, 8);
            let reach = listed.length < reached
                ? `${reached} parts${listed.length ? `: ${listed.map(named).join(', ')} and ${reached - listed.length} more` : ''}`
                : andList(listed.map(named));
            // Which of them are across the boundary of what holds it: the interfaces an ICD is most about.
            if (home && listed.length === reached) {
                const inside = listed.filter(isInside);
                const outside = listed.filter(e => !isInside(e)).map(e => `${named(e)}${whereOf(e) ? ` (${whereOf(e)})` : ''}`);
                reach = inside.length && outside.length
                    ? `${andList(inside.map(named))} within ${cell(name(home))}, and across its boundary to ${andList(outside)}`
                    : inside.length ? `${andList(inside.map(named))}, ${inside.length === 1 ? '' : 'all '}within ${cell(name(home))}`
                    : `${andList(outside)}, ${outside.length === 1 ? '' : 'all '}outside ${cell(name(home))}`;
            }
            if (b) {
                out.push('', `${is ? `${is} ` : ''}${all.length === 0
                    ? `None of its ports${family} connects it to ${named(b)}.`
                    : `${capital(count(all.length, 'port'))}${family} ${all.length === 1 ? 'connects' : 'connect'} it to ${named(b)}: ${typeCounts(all)}.`}`);
            } else {
                out.push('', `${is ? `${is} ` : ''}${all.length === 0
                    ? `It has no ports${family}.`
                    : `It has ${count(all.length, 'port')}${family}, ${typeCounts(all)}; ${connected === all.length ? (all.length === 1 ? 'it is connected' : all.length === 2 ? 'both are connected' : 'all are connected') : connected === 0 ? 'none is connected' : `${connected} of them ${connected === 1 ? 'is' : 'are'} connected`}.${connected ? ` Through ${all.length === 1 ? 'it' : 'them'} it connects to ${reach}.` : ''}`}`);
            }
            return out;
        },
        ports: () => {
            if (all.length === 0) return [b ? `No port of ${cell(name(a))}${family} connects to ${cell(name(b))}.` : `${cell(name(a))} has no ports${family}.`];
            const directionOf = (p: BoundaryPort) => capital(reading(p).verb ?? [...new Set(reading(p).carries.map(c => verbOf(reading(p), c)).filter(Boolean))].join(' / ')) || (reading(p).direction ?? '');
            // A type that names its direction ("publisher") needs no Direction column to say "Publishes".
            const implied = (p: BoundaryPort) => { const stem = directionOf(p).toLowerCase().split(' ')[0].slice(0, 5); return stem.length === 5 && typeOf(p).toLowerCase().includes(stem); };
            const sayDirection = !shown.every(implied);
            return [...table(shown, [
                { heading: 'Port', value: portName },
                { heading: 'Type', value: p => cell(reading(p).baseTypeLabel ?? reading(p).typeLabel ?? '') },
                { heading: 'Direction', value: p => (sayDirection ? directionOf(p) : ''), optional: true },
                { heading: 'Carries', value: p => reading(p).carries.map(c => carried(p, c)).join(', '), optional: true },
                // A part across the boundary of what holds this one is marked: that interface crosses it.
                { heading: 'Connects to', value: p => (p.links.length ? entitiesOf(p).map(e => `${cell(name(e))}${home && !isInside(e) ? ' (outside)' : ''}`).join(', ') : 'Not connected') },
            ]), ...more];
        },
        'port-details': () => {
            if (all.length === 0) return [b ? `No port of ${cell(name(a))}${family} connects to ${cell(name(b))}.` : `${cell(name(a))} has no ports${family}.`];
            const out: string[] = [];
            let group: string | undefined;
            for (const p of shown) {
                const r = reading(p);
                // A new type group opens with its name and the description its port definitions carry.
                if (grouped && groupOf(p) !== group) {
                    group = groupOf(p);
                    const members = shown.filter(q => groupOf(q) === group);
                    // "Physical port" reads as "Physical ports"; the base "Port" as "Other ports".
                    const plural = group.replace(/\s*port$/i, '');
                    const label = plural ? `${capital(plural)} ports` : 'Other ports';
                    const defs = [...new Set(members.map(q => model.elements[q.id]?.kind).filter(Boolean))] as string[];
                    // A definition's description introduces the group when it types more than one of its ports; one
                    // that types a single port is that port's description, said under the port.
                    const docs = [...new Set(defs.filter(k => members.filter(q => model.elements[q.id]?.kind === k).length > 1)
                        .map(k => definitionsByName(model).get(k)?.doc?.trim()).filter(Boolean))] as string[];
                    const lead = `${cell(name(a))} has ${count(members.length, plural ? `${inSentence(plural)} port` : 'other port')}${defs.length === 1 ? `, of type ${cell(defs[0])}` : ''}.`;
                    if (out.length) out.push('');
                    if (groupDepth !== undefined) out.push(h(groupDepth, label), '', lead);
                    else out.push(`**${label}.** ${lead}`);
                    for (const d of docs) out.push('', prose(d));
                }
                const port = model.elements[p.id];
                const doc = docOf(model, port);
                const to = entitiesOf(p).map(named);
                out.push('', h(itemDepth, portName(p)), '', doc ? prose(doc) : missing('No description in the model.'));
                // What it is and what it does, as one paragraph.
                const said: string[] = [];
                if (r.typeLabel && !grouped) said.push(`It is ${article(cell(r.typeLabel))}${port?.portSpec?.isConjugated ? ', conjugated' : ''}.`);
                const prep = (way: string | undefined) => (way === 'in' ? 'from' : way === 'out' ? 'to' : 'with');
                for (const c of r.carries) {
                    const verb = verbOf(r, c);
                    said.push(`It ${verb || 'carries'} ${carriedBold(p, c)}${to.length ? ` ${prep(c.direction ?? r.direction)} ${andList(to)}` : ''}.`);
                }
                if (r.carries.length === 0 && to.length) said.push(`It connects to ${andList(to)}.`);
                if (to.length === 0) said.push('It is not connected.');
                if (grouped && port?.portSpec?.isConjugated) said.push('It is conjugated.');
                out.push('', said.join(' '));
                if (r.stated.length) out.push('', `${inlineFacts(r.stated)}.`);
                for (const c of r.carries) {
                    // The item itself: what the ontology calls it ("ROS topic"), its description, what it states.
                    const about = c.item?.doc ?? (!c.item ? c.typeDoc : undefined);
                    // Named by its role in the port's type (`ref item topic`): "The topic /store/latest".
                    const role = c.item && /^[a-z][A-Za-z]*$/.test(c.feature) && c.feature !== itemName(c) ? `the ${c.feature.replace(/([A-Z])/g, ' $1').toLowerCase()}` : undefined;
                    const details = (c.item?.details ?? []).filter(d => d.indexOf(': ') > 0)
                        .map(d => [d.slice(0, d.indexOf(': ')), d.slice(d.indexOf(': ') + 2)] as const)
                        .filter(([, v]) => v !== itemName(c));
                    if (about || details.length) {
                        out.push('', `${role ? `${capital(role)} ` : ''}**${cell(itemName(c))}**${about ? `: ${sentence(about)}` : '.'}`);
                        if (details.length) out.push('', `${inlineFacts(details)}.`);
                    }
                    const elements = dataElements(model, c.item?.kind);
                    if (elements.length > 0) {
                        out.push('', `${cell(itemType(c) ?? itemName(c))} is made of:`, '', ...table(elements, [
                            { heading: 'Element', value: e => attributeName(e.name) },
                            { heading: 'Type', value: e => cell(e.type ?? '') },
                            { heading: 'Multiplicity', value: e => e.multiplicity },
                            { heading: 'Units', value: e => cell(e.unit ?? ''), optional: true },
                            { heading: 'Description', value: e => (e.doc ? cell(e.doc) : ''), optional: true },
                        ]));
                    }
                }
                // Each connection, as a line: the part and port at the other end, the kind of connection, its description.
                const plain = p.links.every(f => !describeInterface(model, f).doc && (f.name === name(p.id) || f.name === name(far(f).portId)));
                const kinds = [...new Set(p.links.map(f => describeInterface(model, f).kindLabel ?? (f.relation === 'connect' ? 'connection' : 'interface')))];
                if (p.links.length > 0 && plain && kinds.length === 1) {
                    // Connections with nothing of their own to say read as one sentence.
                    const ends = p.links.map(f => `${named(far(f).ownerId)}${name(far(f).portId) !== name(p.id) ? ` (its port ${cell(name(far(f).portId))})` : ''}`);
                    out.push('', `${p.links.length === 1 ? 'The connection is' : 'Each connection is'} ${article(cell(kinds[0]))}${ends.some(e => e.includes('(its port')) ? `: to ${andList(ends)}` : ''}.`);
                } else if (p.links.length > 0) {
                    out.push('', 'Connections:', '', ...p.links.map(f => {
                        const d = describeInterface(model, f);
                        const own = f.name !== name(p.id) && f.name !== name(far(f).portId) ? ` ${cell(f.name)}` : '';
                        const kind = d.kindLabel ?? (f.relation === 'connect' ? 'connection' : 'interface');
                        const by = `${article(cell(kind))}`;
                        return `- To ${named(far(f).ownerId)}, its port ${cell(name(far(f).portId))}, by ${own ? `${own.trim()} (${by})` : by}${d.doc ? `: ${sentence(d.doc)}` : '.'}`;
                    }));
                }
            }
            return [...out, ...more];
        },
        'connected-parts': () => {
            if (entities.length === 0) return [`${cell(name(a))} is not connected to any part${family ? ` through ports${family}` : ''}.`];
            // The parts within what holds this one first, then those across its boundary.
            const ordered = home ? [...entities.filter(isInside), ...entities.filter(e => !isInside(e))] : entities;
            const inCount = home ? entities.filter(isInside).length : 0;
            const out: string[] = home
                ? [`${cell(name(a))} connects to ${count(inCount, 'part')} within ${cell(name(home))} and ${count(entities.length - inCount, 'part')} outside it.`]
                : [];
            for (const e of ordered) {
                const element = model.elements[e];
                const doc = docOf(model, element);
                const duty = element?.attributes?.[RESPONSIBILITY] ? plainValue(element.attributes[RESPONSIBILITY]) : undefined;
                const generic = doc && element?.doc?.trim() === doc && sharedBy(model, doc) >= BOILERPLATE;
                const is = identity(model, e);
                if (out.length) out.push('');
                out.push(h(titled ? 1 : 0, cell(name(e))), '');
                if (duty) out.push(`**Responsibility.** ${sentence(duty)}`);
                else if (doc && !generic) out.push(prose(doc));
                else out.push(missing('The model does not yet say what it is for.'));
                if (is) out.push('', `${is}${home && !isInside(e) ? ` It is outside ${cell(name(home))}, so these interfaces cross that boundary.` : ''}`);
                out.push('', `It connects to ${cell(name(a))} through:`, '');
                for (const p of shown) {
                    for (const f of p.links.filter(l => far(l).ownerId === e)) {
                        const r = reading(p);
                        const what = r.carries.map(c => `${verbOf(r, c) || 'carries'} ${carried(p, c)}`).join(', ');
                        const kind = describeInterface(model, f).kindLabel ?? (f.relation === 'connect' ? 'connection' : 'interface');
                        const theirs = name(far(f).portId);
                        out.push(`- ${theirs === name(p.id) ? `**${cell(theirs)}**` : `its port **${cell(theirs)}**, joined to ${cell(name(a))}'s ${cell(name(p.id))}`}${what ? `: ${cell(name(a))} ${what}` : `, by ${article(cell(kind))}`}`);
                    }
                }
            }
            return out;
        },
        characteristics: () => {
            const props = propertiesTable(model, a);
            return props.length
                ? [`What the model states about ${cell(name(a))}, with what the ontology says each property means where it says.`, '', ...props]
                : [`The model states no characteristics of ${cell(name(a))}.`];
        },
        // What the model does not yet say: each line is filled in the model, and leaves this list when it is.
        gaps: () => (openItems.length
            ? [`What the model does not yet say about ${cell(name(a))} and its interfaces. Each gap is closed in the model, not in this document; once it is, the line leaves this list.`, '', ...openItems.map(t => `- ${t}`)]
            : [`None: the model says everything this document describes.`]),
    };
    const TITLES: Record<InterfacesSection, string> = {
        overview: 'Overview', ports: 'Ports', 'port-details': 'Port descriptions', 'connected-parts': 'Connected parts',
        characteristics: 'Characteristics', gaps: 'Gaps in the model',
    };
    const out: string[] = [];
    for (const section of sections) {
        if (out.length) out.push('');
        if (titled) out.push(h(0, TITLES[section]), '');
        out.push(...write[section]());
    }
    return { markdown: out.join('\n'), count: all.length };
}
