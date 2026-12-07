// ─── Interfaces as a section of a document ───────────────────────────────────
//
// The one place an interface answer becomes text a person reads, written as an interface control document reads:
// the part (what it is, where it sits, what it does), then its ports, what each carries and where each goes. Every
// surface renders through this: the Interfaces page's preview, a document's ```memo-query``` block with
// `select: interfaces`, the `{{interfaces:A | B}}` shorthand, and `memo export dhf` on the command line. It writes
// Markdown, so the HTML, Word and PDF exports are the exporters' business and every format says the same thing.
//
//   ```memo-query
//   select: interfaces
//   of: hardware::interfaceUnit                   # the part whose ports are described
//   with: hardware::generator                     # optional: only its ports that connect to this part
//   ports: PhysicalPort                          # optional: port types, comma-separated; subtypes count
//   display: both                                # table | details | both (default)
//   ```
//
// What a port carries, and the verb its direction reads as, come from its type in the ontology (`readPort`). A
// description is the element's own `doc`, else its definition's. What the model does not describe is said to be
// undescribed, and a port connected to nothing is said to be so, not left out.
// ─────────────────────────────────────────────────────────────────────────────

import type { MemoElement, MemoModelDTO } from '../model/semantic.js';
import { interfacesBetween, interfacesOf, type InterfaceBetween, type InterfaceEnd } from './interfaces-between.js';
import { interfaceParts, portIsOfType, portTypeList, portTypesByKind, type InterfaceParts } from './interface-parts.js';
import { BOOKKEEPING_ATTRIBUTES, kindLabel, plainValue, readPort, type CarriedItem } from './port-reading.js';

/**
 * What is asked: one part's boundary, or the interfaces between two parts; optionally only on ports of some types.
 * `ports` names one port type or several, comma separated (`RosPublisher, EthernetConnectorPort`); a port answers
 * to its own type and to every type that type specializes, so a family (`SoftwarePort`) takes in all its kinds.
 */
export interface InterfacesQuery { of: string; with?: string; ports?: string }

export type InterfacesDisplay = 'table' | 'details' | 'both';

export interface InterfacesDocumentOptions {
    display?: InterfacesDisplay;
    /** At most this many ports are written; the rest are counted. For a preview, never for a document. */
    limit?: number;
    /** The heading level of each interface's details (`####` by default). */
    detailLevel?: number;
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

/** Text for a table cell or a line: no pipes or newlines; an identifier with `_` or `*` in code so it is not emphasis. */
function cell(text: string): string {
    const flat = text.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim();
    return /[_*]/.test(flat) && !/\s/.test(flat) ? `\`${flat}\`` : flat;
}
/** Prose: newlines folded, nothing else touched. */
const prose = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim();
const plural = (n: number, word: string) => `**${n}** ${word}${n === 1 ? '' : 's'}`;

/** One port on the asked part's side, with the interfaces that leave through it. */
interface BoundaryPort { id: string; ownerId: string; viaPortId?: string; links: InterfaceBetween[] }

/** How a carried item reads in a cell: "publishes status (StatusMessage)", or "sends request (Service request)". */
function carriedText(c: CarriedItem): string {
    const what = c.item ? cell(c.item.name) : cell(c.feature);
    const type = c.item?.typeName ?? c.typeLabel;
    return `${c.verb ?? c.direction ?? 'names'} ${what}${type ? ` (${cell(type)})` : ''}`;
}

/** How the model's parts nest (owner, else the part that composes it), built once per model. */
const partsIndexes = new WeakMap<MemoModelDTO, InterfaceParts>();
function partsOf(model: MemoModelDTO): InterfaceParts {
    let index = partsIndexes.get(model);
    if (!index) partsIndexes.set(model, index = interfaceParts(model));
    return index;
}

/** The part a question is about, as an interface control document opens: what it is, where it sits, what it does. */
const name = (model: MemoModelDTO, id: string) => model.elements[id]?.name ?? id;
function partHeader(model: MemoModelDTO, id: string): string[] {
    const part = model.elements[id];
    if (!part) return [];
    const identity = part.attributes?.providedId ?? part.displayId;
    const facts = [`**${cell(part.name)}**`, ...(part.kind && part.kind !== 'Unknown' ? [cell(kindLabel(model, part.kind) ?? part.kind)] : []), ...(identity ? [cell(identity)] : [])];
    const within: string[] = [];
    const parts = partsOf(model).parts;
    for (let at = parts[id]?.parent, n = 0; at && n < 12; at = parts[at]?.parent, n++) within.unshift(parts[at]?.name ?? name(model, at));
    const properties = Object.entries(part.attributes ?? {})
        .filter(([key, value]) => value && !BOOKKEEPING_ATTRIBUTES.has(key))
        .map(([key, value]) => `${cell(key)}: ${cell(plainValue(value))}`);
    return [
        facts.join(' · '),
        ...(within.length ? ['', `Within ${within.map(cell).join(' › ')}.`] : []),
        '', docOf(model, part) ? prose(docOf(model, part)!) : '_The model gives no description of this part._',
        ...(properties.length ? ['', properties.join(' · ')] : []),
    ];
}

/** The interfaces a question asks for, as Markdown a document can hold: the part's ports, what each carries, and where each goes. */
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
    const wanted = portTypeList(query.ports);
    const types = portTypesByKind(model);
    const family = wanted.length ? ` of type ${portTypesPhrase(model, query.ports)}` : '';
    const links = interfacesFor(model, query);
    const side = (f: InterfaceBetween): InterfaceEnd => (f.from.ownerId === a || (b && f.to.ownerId === b) ? f.from : f.to);
    const far = (f: InterfaceBetween): InterfaceEnd => (side(f) === f.from ? f.to : f.from);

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
    const all = [...ports.values()].sort((x, y) => name(x.id).localeCompare(name(y.id)));
    const header = partHeader(model, a);
    if (all.length === 0) {
        const none = b ? `_No ports of ${cell(name(a))}${family} connect to ${cell(name(b))}._` : `_${cell(name(a))} has no ports${family}._`;
        return { markdown: [...header, '', none].join('\n'), count: 0 };
    }
    const shown = options.limit !== undefined ? all.slice(0, options.limit) : all;
    const readings = new Map(shown.map(p => [p.id, readPort(model, p.id)]));
    const portLabel = (p: BoundaryPort) => `${cell(name(p.id))}${p.ownerId !== a ? ` (on ${cell(name(p.ownerId))})` : ''}${p.viaPortId ? ` via ${cell(name(p.viaPortId))}` : ''}`;
    const farLabel = (f: InterfaceBetween) => `${cell(name(far(f).ownerId))} · ${cell(name(far(f).portId))}`;

    const out: string[] = [...header, ''];
    const connected = all.filter(p => p.links.length > 0).length;
    const others = new Set(links.map(f => far(f).ownerId));
    out.push(b
        ? `${plural(all.length, 'port')} of ${cell(name(a))}${family} connect to ${cell(name(b))}, through ${plural(links.length, 'interface')}.`
        : `${cell(name(a))} has ${plural(all.length, 'port')}${family}. ${connected === all.length ? (all.length === 1 ? 'It is' : 'All are') : `${connected} ${connected === 1 ? 'is' : 'are'}`} connected, through ${plural(links.length, 'interface')} to ${plural(others.size, 'part')}${connected < all.length ? `; ${all.length - connected} ${all.length - connected === 1 ? 'is' : 'are'} not connected` : ''}.`);

    if (display !== 'details') {
        // One row per port. Carries is left out when no port's type declares anything it carries.
        const anyCarries = shown.some(p => readings.get(p.id)!.carries.length > 0);
        out.push('', `| Port | Type | ${anyCarries ? 'Carries | ' : 'Direction | '}Connected to |`, `|---|---|---|---|`);
        for (const p of shown) {
            const r = readings.get(p.id)!;
            const carries = anyCarries
                ? (r.carries.length ? r.carries.map(carriedText).join('; ') : '—')
                : (r.verb ? `${r.verb} (${r.direction})` : (r.direction ?? '—'));
            const to = p.links.length ? p.links.map(farLabel).join('; ') : '_not connected_';
            out.push(`| ${portLabel(p)} | ${r.typeLabel ? cell(r.typeLabel) : '—'} | ${carries} | ${to} |`);
        }
    }

    if (display !== 'table') {
        const hashes = '#'.repeat(Math.min(6, Math.max(2, options.detailLevel ?? 4)));
        for (const p of shown) {
            const r = readings.get(p.id)!;
            const port = model.elements[p.id];
            out.push('', `${hashes} ${prose(name(p.id))}${p.ownerId !== a ? ` (on ${prose(name(p.ownerId))})` : ''}`, '');
            out.push(docOf(model, port) ? prose(docOf(model, port)!) : '_The model gives no description of this port._');
            const facts = [
                ...(r.typeLabel ? [`**Type:** ${cell(r.typeLabel)}`] : []),
                ...(r.direction ? [`**Direction:** ${r.verb ? `${r.verb} (${r.direction})` : r.direction}${port?.portSpec?.isConjugated ? ', conjugated' : ''}`] : []),
                ...r.stated.map(([k, v]) => `**${cell(k)}:** ${cell(v)}`),
            ];
            if (facts.length) out.push('', facts.join(' · '));
            if (r.unstated.length) out.push('', `_Not stated: ${r.unstated.map(cell).join(', ')}._`);
            // What it carries: each item the port names, with its type, description and what the model states of it.
            for (const c of r.carries) {
                const type = c.item?.typeName ?? c.typeLabel;
                out.push('', `**${c.verb ? c.verb[0].toUpperCase() + c.verb.slice(1) : c.direction ?? 'Names'} ${c.item ? cell(c.item.name) : cell(c.feature)}**${type ? ` · ${cell(type)}` : ''}${c.item?.doc ? ` · ${prose(c.item.doc)}` : ''}`);
                if (c.item?.details.length) out.push('', c.item.details.map(d => cell(d)).join(' · '));
            }
            if (p.links.length === 0) {
                out.push('', '_Not connected to anything in the model._');
                continue;
            }
            // Where it goes: each interface, the part and port at its other end, and what the model says of it.
            // The Interface column is left out when every interface is only named after the ports it joins.
            const described = p.links.map(f => describeInterface(model, f));
            const anyDoc = described.some(d => d.doc);
            const carriedOver = (f: InterfaceBetween) => f.carries.map(c => c.item).filter((i): i is string => Boolean(i));
            const named = p.links.some(f => carriedOver(f).length > 0 || (f.name !== name(p.id) && f.name !== name(far(f).portId)));
            out.push('', `| Connected to | Port | ${named ? 'Interface | ' : ''}Kind${anyDoc ? ' | Description' : ''} |`, `|---|---|${named ? '---|' : ''}---${anyDoc ? '|---' : ''}|`);
            p.links.forEach((f, i) => {
                const d = described[i];
                const kind = d.kindLabel ? cell(d.kindLabel) : f.relation === 'connect' ? 'Connection' : '—';
                const over = carriedOver(f);
                const interfaceCell = named ? `${cell(f.name)}${over.length ? ` (carries ${over.map(cell).join(', ')})` : ''} | ` : '';
                out.push(`| ${cell(name(far(f).ownerId))} | ${cell(name(far(f).portId))} | ${interfaceCell}${kind}${anyDoc ? ` | ${d.doc ? cell(d.doc) : '—'}` : ''} |`);
            });
        }
    }

    // The ports a limit leaves out are counted, so a reader knows the list is not all there is.
    const left = all.length - shown.length;
    if (left > 0) out.push('', `_…and ${left} more port${left === 1 ? '' : 's'}, not listed here._`);
    return { markdown: out.join('\n'), count: all.length };
}
