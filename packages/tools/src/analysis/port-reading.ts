// ─── What a port says, read from the ontology ────────────────────────────────
//
// A port's type says what moves through it and how that reads. The ontology declares it on the port definitions:
//
//   port def MessagingPublisher specializes SoftwarePort {
//       @MemoDirectionWords { :>> outWord = "publishes"; }
//       out item payload : MessagingMessage;     // what moves, and which way
//       ref item topic : MessagingMessage;       // which item it is, named by each port
//   }
//
// and a port names the item (`ref :>> topic = statusTopic`). Reading walks the port's type up its specialization
// chain in the registry: the directed items give the directions and types, a reference item that the port names gives
// the item itself, and `@MemoDirectionWords` gives the verb, the nearest definition that states one winning, ending at
// MemoPort's. Nothing here knows any domain: a service port's `in request` / `out response` read the same way, and a
// port whose type declares no items carries nothing this can name.
// ─────────────────────────────────────────────────────────────────────────────

import type { DirectionWordsDTO, KindDefinitionDTO } from '../model/relationship-legality.js';
import type { MemoElement, MemoModelDTO } from '../model/semantic.js';

export type PortDirection = 'in' | 'out' | 'inout';

/** An item the port names: by name, with its definition and what the model says of it. */
export interface NamedItem {
    id: string;
    name: string;
    /** The id a person knows it by (`providedId`), when the model gives one. */
    identifier?: string;
    /** Its type's kind name, to read the data elements it declares (`dataElements`). */
    kind?: string;
    /** The item definition it is a usage of, by its display name (a message type). */
    typeName?: string;
    doc?: string;
    /** Its stated attributes, `name: value`, an enumeration value as its literal alone. */
    details: string[];
}

/** One thing a port carries: a directed item of its type, or the item a reference names. */
export interface CarriedItem {
    /** The feature on the port's type (`payload`, `request`, `topic`). */
    feature: string;
    direction?: PortDirection;
    /** How the direction reads (`publishes`, `subscribes to`), from the ontology. */
    verb?: string;
    /** The type the port's definition gives it, by label. */
    typeLabel?: string;
    /** That type's description, from its definition. */
    typeDoc?: string;
    /** The item the port names for it, when it names one. */
    item?: NamedItem;
}

export interface PortReading {
    /** The port's direction, turned round when conjugated: declared, else the one way all its items move. */
    direction?: PortDirection;
    /** How that direction reads, from the ontology. */
    verb?: string;
    /** The label of the port's type, and its name when that differs. */
    typeLabel?: string;
    /** The label of the ontology kind the port's type is or specializes (`ROS publisher`), for a short column. */
    baseTypeLabel?: string;
    /** What it carries, in the order its type declares; empty when its type declares no items. */
    carries: CarriedItem[];
    /** The attributes its type declares that the port states, `[name, value]`, value as its literal alone. */
    stated: Array<[string, string]>;
    /** The attributes its type declares that the port leaves unstated. */
    unstated: string[];
}

const CONJUGATE: Record<PortDirection, PortDirection> = { in: 'out', out: 'in', inout: 'inout' };

/** Attributes every element has for MEMO's own bookkeeping, which say nothing about what it is. */
export const BOOKKEEPING_ATTRIBUTES = new Set(['label', 'usageType', 'providedId', 'isReference', 'uuid', 'shortDescription', 'sourceReference']);

const kindIndexes = new WeakMap<MemoModelDTO, Map<string, KindDefinitionDTO>>();
function kindsByName(model: MemoModelDTO): Map<string, KindDefinitionDTO> {
    let index = kindIndexes.get(model);
    if (!index) kindIndexes.set(model, index = new Map((model.registries?.kinds ?? []).map(k => [k.name, k])));
    return index;
}

/** A kind and the kinds it specializes, nearest first. */
export function kindChain(model: MemoModelDTO, kind: string | undefined): KindDefinitionDTO[] {
    const byName = kindsByName(model);
    const chain: KindDefinitionDTO[] = [];
    const seen = new Set<string>();
    for (let at = kind ? byName.get(kind) : undefined; at && !seen.has(at.name); at = at.superType ? byName.get(at.superType) : undefined) {
        seen.add(at.name);
        chain.push(at);
    }
    return chain;
}

/** The ontology's word for a direction on a port of this kind: the nearest definition that states one. */
export function directionWord(model: MemoModelDTO, kind: string | undefined, direction: PortDirection | undefined): string | undefined {
    if (!direction) return undefined;
    for (const k of kindChain(model, kind)) {
        const word = (k.directionWords as DirectionWordsDTO | undefined)?.[direction];
        if (word) return word;
    }
    return undefined;
}

const itemIndexes = new WeakMap<MemoModelDTO, Map<string, MemoElement | undefined>>();
/** The model's item usages by their short name, when the name is one item's. */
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

const definitionIndexes = new WeakMap<MemoModelDTO, Map<string, MemoElement | undefined>>();
/** The model's definitions by their short name, when the name is one definition's. */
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

/** A value as a reader wants it: an enumeration value's literal alone, a list's members each so. */
export const plainValue = (value: string): string => value.split(',').map(v => v.trim().split('::').pop()).join(', ');

/** A kind's label, from the registry, else a definition of the model by that name, else the name. */
export function typeLabel(model: MemoModelDTO, type: string | undefined): string | undefined {
    if (!type || type === 'Unknown') return undefined;
    // A project definition's own name is how the project knows it (a message type); an ontology kind has only its label.
    return definitionsByName(model).get(type)?.name ?? kindsByName(model).get(type)?.label ?? type;
}

/**
 * A kind as a reader knows it: the ontology's label, and for a project's own definition its name with the ontology
 * kind it specializes (`StatusPublisher (ROS publisher)`), so the domain meaning is never lost behind a project name.
 */
export function kindLabel(model: MemoModelDTO, kind: string | undefined): string | undefined {
    const chain = kindChain(model, kind);
    if (chain.length === 0) return typeLabel(model, kind);
    const own = chain[0];
    if (own.origin !== 'project') return own.label;
    const ontology = chain.find(k => k.origin !== 'project');
    return ontology && ontology.label !== own.label ? `${own.label} (${ontology.label})` : own.label;
}

/** An item the model holds, as a port names it. */
export function namedItem(model: MemoModelDTO, item: MemoElement): NamedItem {
    const definition = model.workspaceMembership?.definitionOf?.[item.id];
    const typeName = (definition ? model.elements[definition]?.name : undefined) ?? typeLabel(model, item.kind);
    const doc = item.doc?.trim() || undefined;
    const details = Object.entries(item.attributes ?? {})
        .filter(([key, value]) => value && !BOOKKEEPING_ATTRIBUTES.has(key))
        .map(([key, value]) => `${key}: ${plainValue(value)}`);
    const identifier = item.attributes?.providedId ?? item.displayId;
    return {
        id: item.id, name: item.name, ...(identifier ? { identifier } : {}), ...(item.kind && item.kind !== 'Unknown' ? { kind: item.kind } : {}),
        ...(typeName ? { typeName } : {}), ...(doc ? { doc } : {}), details,
    };
}

/** One data element a message or other item type declares: an attribute of the project's own definition. */
export interface DataElement { name: string; type?: string; multiplicity: string; unit?: string; doc?: string }

/**
 * The data elements an item type declares: the attributes its own definition declares, when that definition is the
 * project's. What its supertypes declare says what kind of item it is (a ROS message, its topic's hosts), not what it
 * holds, so an item type that declares nothing of its own has no data elements in the model.
 */
export function dataElements(model: MemoModelDTO, kind: string | undefined): DataElement[] {
    const own = kindChain(model, kind)[0];
    if (!own || own.origin !== 'project') return [];
    return (own.attributes ?? []).map(a => {
        const { lower, upper } = a.multiplicity;
        return {
            name: a.name, ...(a.type ? { type: a.type.split('::').pop()! } : {}),
            multiplicity: `${lower}..${upper === null || upper === undefined || upper < 0 ? '*' : upper}`,
            ...(a.quantity?.unit ? { unit: a.quantity.unit.split('::').pop()! } : {}), ...(a.doc ? { doc: a.doc } : {}),
        };
    });
}

/** What a port carries and how it reads, from its type's definitions in the ontology and what the port states. */
export function readPort(model: MemoModelDTO, portId: string): PortReading {
    const port = model.elements[portId];
    if (!port || port.construct !== 'port') return { carries: [], stated: [], unstated: [] };
    const chain = kindChain(model, port.kind);
    const conjugated = port.portSpec?.isConjugated === true;
    const turn = (d: PortDirection | undefined) => (d && conjugated ? CONJUGATE[d] : d);
    const attributes = port.attributes ?? {};

    // The items the chain declares, the nearest declaration of a name winning.
    const seen = new Set<string>();
    const carries: CarriedItem[] = [];
    const referenced = new Set<string>();
    for (const kind of chain) {
        for (const feature of kind.items ?? []) {
            if (seen.has(feature.name)) continue;
            seen.add(feature.name);
            if (feature.isReference) referenced.add(feature.name);
            const named = feature.isReference && attributes[feature.name]
                ? attributes[feature.name].split(',').map(v => itemsByName(model).get(v.trim().split('::').pop()!)).filter((e): e is MemoElement => Boolean(e))
                : [];
            const direction = turn(feature.direction);
            const base = {
                feature: feature.name,
                ...(direction ? { direction, ...(directionWord(model, port.kind, direction) ? { verb: directionWord(model, port.kind, direction) } : {}) } : {}),
                ...(typeLabel(model, feature.type) ? { typeLabel: typeLabel(model, feature.type) } : {}),
                ...(feature.type && definitionsByName(model).get(feature.type)?.doc?.trim() ? { typeDoc: definitionsByName(model).get(feature.type)!.doc!.trim() } : {}),
            };
            if (named.length === 0) carries.push(base);
            else for (const item of named) carries.push({ ...base, item: namedItem(model, item) });
        }
    }

    // The port's way: declared, else the one way every item it moves goes.
    const ways = new Set(carries.map(c => c.direction).filter(Boolean));
    const direction = turn(port.portSpec?.direction as PortDirection | undefined) ?? (ways.size === 1 ? [...ways][0] : undefined);
    const verb = directionWord(model, port.kind, direction);

    // A named item with no way of its own moves the way the port does: a publisher's topic is what it publishes.
    const moving = carries.filter(c => c.direction);
    const naming = carries.filter(c => c.item && !c.direction);
    const merged: CarriedItem[] = naming.length > 0 && moving.length <= 1
        ? naming.map(c => ({ ...c, ...(direction ? { direction } : {}), ...(verb ? { verb } : {}), ...(moving[0]?.typeLabel && !c.item?.typeName ? { typeLabel: moving[0].typeLabel } : {}) }))
        : carries.filter(c => c.direction || c.item);

    // The attributes the chain declares, stated or not; a reference item is what it carries, not an attribute.
    const declared: string[] = [];
    for (const kind of chain) for (const a of kind.attributes ?? []) if (!declared.includes(a.name) && !referenced.has(a.name)) declared.push(a.name);
    const stated: Array<[string, string]> = [];
    const unstated: string[] = [];
    for (const name of declared) {
        if (attributes[name]) stated.push([name, plainValue(attributes[name])]);
        else unstated.push(name);
    }
    const label = kindLabel(model, port.kind);
    const base = chain.find(k => k.origin !== 'project')?.label ?? label;
    return {
        ...(direction ? { direction } : {}), ...(verb ? { verb } : {}), ...(label ? { typeLabel: label } : {}), ...(base ? { baseTypeLabel: base } : {}),
        carries: merged, stated, unstated,
    };
}
