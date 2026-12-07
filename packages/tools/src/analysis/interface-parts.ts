// ─── The parts an interface can be about, as the model nests them ────────────
//
// A person asking "what interfaces does this have" picks a part the way an architect thinks of it: a system,
// then what it decomposes into, then a component. This answers the picker's questions from the model, so the
// page that draws it decides nothing:
//
//   - which parts can have an interface at all: a part usage that owns a port (its own, a nested part's, or one
//     its definition declares), or that an interface or connection is drawn to directly. A screen or a risk is a
//     part to SysML and has nothing to interface with.
//   - how they nest: a part's parent is the part that owns it, or, for a part owned by a package, the part that
//     `composes` it (software is decomposed by reference that way). A part whose parent holds no port is still
//     listed when something under it does, so the path down stays whole.
//   - where they sit: the layer the part is in, and the systems that hold it, as workspace membership found them
//     (`workspaceMembership` on the model). A part no system holds is said to be so, not guessed into one.
//   - what ports it has: the port FAMILY of each (the port definition just under the root port definition, read
//     from the registry's specialization chains), so a picker can filter by family and the page can say two
//     parts with no family in common are related by allocation, not by an interface.
//
// Nothing here names a kind, a layer or a family.
// ─────────────────────────────────────────────────────────────────────────────

import type { MemoElement, MemoModelDTO } from '../model/semantic.js';

/** One part in the picker's tree. */
export interface InterfacePart {
    id: string;
    name: string;
    kind: string;
    layer: string;
    /** The part it sits under: its owner part, or the part that composes it. */
    parent?: string;
    /** The parts under it that can have an interface, or lead to one that can, by name. */
    children: string[];
    /** The port families it holds, nested parts' and its definition's ports included, by name. */
    families: string[];
    /**
     * Every port type it holds, nested parts' and its definition's ports included: each port's own type and every
     * port definition that type specializes (the root left out), by name. A port type asked for is one of these.
     */
    portTypes: string[];
    /** The ports it holds itself, directly or through its definition (not a nested part's). */
    ports: number;
    /** The workspaces (system, system of systems or virtual system roots) that hold it. Empty when none does. */
    systems: string[];
    /** The short id a person may know it by (`SOI-GEN-001`), when the model gives one. */
    code?: string;
    /** The package it is declared in: where it is written, not which system holds it. */
    package?: string;
}

/**
 * A port family the model's ports are in: the root's direct specialization, with its label from the registry.
 * `origin` is the registry's: an `ontology` family is one the ontology types interfaces by (physical, software,
 * logical); a `project` one is a project port definition that specializes the root port directly.
 */
export interface PortFamily {
    name: string; label: string; ports: number; origin?: 'ontology' | 'project';
    /**
     * True for a family the ontology types interface ends by: an ontology port definition under the root. False for
     * the root itself (a port typed by it is in no family) and for a project port definition under the root.
     */
    typed: boolean;
}

export interface InterfaceParts {
    parts: Record<string, InterfacePart>;
    /** Per layer that holds any, the parts with no parent, by name. Layers in the order the registry first names them. */
    layers: { layer: string; roots: string[] }[];
    /** The families the model's ports are in, the most used first. */
    families: PortFamily[];
    /** Every port type the model's ports are typed by, with the types they specialize: a tree by `parent`. */
    portTypes: PortType[];
}

/**
 * A port type the model's ports are typed by, or one such a type specializes: an ontology port definition
 * (`SoftwarePort`, `RosPublisher`) or a project one. `parent` is the type it specializes, absent under the root.
 */
export interface PortType {
    name: string;
    label: string;
    parent?: string;
    /** How many ports are of this type or a type that specializes it. */
    ports: number;
    origin?: 'ontology' | 'project';
}

interface RegistryKind { name: string; label?: string; construct?: string; superType?: string; layer?: string; origin?: 'ontology' | 'project' }

const registryKinds = (model: MemoModelDTO): RegistryKind[] => (model.registries?.kinds ?? []) as RegistryKind[];

/** Per model, computed once: a picker asks for every row it draws. */
const familyCache = new WeakMap<MemoModelDTO, Map<string, string>>();
const typedCache = new WeakMap<MemoModelDTO, Set<string>>();

/** The port family of each port kind: the kind just under the root port definition, or the root itself. */
export function portFamilyByKind(model: MemoModelDTO): Map<string, string> {
    const cached = familyCache.get(model);
    if (cached) return cached;
    const byName = new Map(registryKinds(model).map(kind => [kind.name, kind]));
    const family = new Map<string, string>();
    for (const kind of byName.values()) {
        if (kind.construct !== 'port def') continue;
        let current = kind;
        const seen = new Set<string>();
        // Walk up while the parent is itself a port definition that has a parent: stop one below the root.
        while (current.superType && !seen.has(current.name)) {
            seen.add(current.name);
            const parent = byName.get(current.superType);
            if (!parent || parent.construct !== 'port def' || !parent.superType) break;
            current = parent;
        }
        family.set(kind.name, current.name);
    }
    familyCache.set(model, family);
    return family;
}

/**
 * The families the ontology types interface ends by: ontology port definitions just under the root. A port typed by
 * the root, or by a project port definition that specializes the root directly, is in no family the ontology judges.
 */
export function typedPortFamilies(model: MemoModelDTO): Set<string> {
    const cached = typedCache.get(model);
    if (cached) return cached;
    const byName = new Map(registryKinds(model).map(kind => [kind.name, kind]));
    const typed = new Set([...new Set(portFamilyByKind(model).values())].filter(name => {
        const kind = byName.get(name);
        return kind !== undefined && kind.origin !== 'project' && Boolean(kind.superType);
    }));
    typedCache.set(model, typed);
    return typed;
}

/** The family of one port, or undefined when its kind is not a port definition the registry knows. */
export function portFamily(model: MemoModelDTO, portId: string, families = portFamilyByKind(model)): string | undefined {
    const kind = model.elements[portId]?.kind;
    return kind ? families.get(kind) : undefined;
}

const typesCache = new WeakMap<MemoModelDTO, Map<string, string[]>>();

/**
 * Each port kind with every port definition it specializes, itself first, the root port definition left out: the
 * port types a port of that kind answers to. The root itself, and a kind the registry does not know as a port
 * definition, answer to none.
 */
export function portTypesByKind(model: MemoModelDTO): Map<string, string[]> {
    const cached = typesCache.get(model);
    if (cached) return cached;
    const byName = new Map(registryKinds(model).map(kind => [kind.name, kind]));
    const types = new Map<string, string[]>();
    for (const kind of byName.values()) {
        if (kind.construct !== 'port def') continue;
        const chain: string[] = [];
        const seen = new Set<string>();
        for (let current: RegistryKind | undefined = kind; current && current.construct === 'port def' && current.superType && !seen.has(current.name); current = byName.get(current.superType)) {
            seen.add(current.name);
            chain.push(current.name);
        }
        types.set(kind.name, chain);
    }
    typesCache.set(model, types);
    return types;
}

/** The port types a `ports:` value names: one, or several separated by commas. */
export function portTypeList(ports: string | undefined): string[] {
    return (ports ?? '').split(',').map(type => type.trim()).filter(Boolean);
}

/** Whether a port answers to any of the port types asked for (its own type, or one its type specializes). */
export function portIsOfType(model: MemoModelDTO, portId: string, wanted: readonly string[], types = portTypesByKind(model)): boolean {
    const kind = model.elements[portId]?.kind;
    const answers = kind ? types.get(kind) : undefined;
    return Boolean(answers && answers.some(type => wanted.includes(type)));
}

/** The ownership chain of an element, nearest first, ending at the element. */
function chain(model: MemoModelDTO, id: string): string[] {
    const found: string[] = [];
    const seen = new Set<string>();
    for (let current: string | undefined = id; current && !seen.has(current); current = model.elements[current]?.owner) {
        seen.add(current);
        found.push(current);
    }
    return found;
}

/** For each element, the port families of the ports it owns, nested elements' ports included. */
const ownerFamilyCache = new WeakMap<MemoModelDTO, Map<string, Set<string>>>();
export function portFamiliesByOwner(model: MemoModelDTO): Map<string, Set<string>> {
    const cached = ownerFamilyCache.get(model);
    if (cached) return cached;
    const families = portFamilyByKind(model);
    const result = new Map<string, Set<string>>();
    for (const element of Object.values(model.elements)) {
        if (element.construct !== 'port') continue;
        const family = families.get(element.kind);
        if (!family) continue;
        for (const owner of chain(model, element.id).slice(1)) {
            let set = result.get(owner);
            if (!set) result.set(owner, set = new Set());
            set.add(family);
        }
    }
    ownerFamilyCache.set(model, result);
    return result;
}

const isUsage = (element: MemoElement | undefined): element is MemoElement =>
    element !== undefined && element.construct === 'part' && !element.isDefinition;

/** The parts an interface can be about, nested as the model nests them, with their layers, systems and port families. */
export function interfaceParts(model: MemoModelDTO): InterfaceParts {
    const elements = model.elements;
    const familyOfKind = portFamilyByKind(model);
    const typesOfKind = portTypesByKind(model);
    const membership = model.workspaceMembership?.membership ?? {};
    const definitionOf = model.workspaceMembership?.definitionOf ?? {};

    // Ports each element owns directly, and the families they are in.
    const ownPorts = new Map<string, { count: number; families: Set<string>; types: Set<string> }>();
    for (const element of Object.values(elements)) {
        if (element.construct !== 'port' || !element.owner) continue;
        const entry = ownPorts.get(element.owner) ?? { count: 0, families: new Set<string>(), types: new Set<string>() };
        entry.count++;
        const family = familyOfKind.get(element.kind);
        if (family) entry.families.add(family);
        for (const type of typesOfKind.get(element.kind) ?? []) entry.types.add(type);
        ownPorts.set(element.owner, entry);
    }
    // A usage's definition: the closure's answer when it has one, else the one definition of that short name.
    let byShortName: Map<string, string | undefined> | undefined;
    const definitionFor = (usage: MemoElement): string | undefined => {
        if (definitionOf[usage.id]) return definitionOf[usage.id];
        if (!byShortName) {
            byShortName = new Map();
            for (const e of Object.values(elements)) {
                if (!e.isDefinition) continue;
                const name = e.shortName ?? e.name;
                byShortName.set(name, byShortName.has(name) ? undefined : e.id);
            }
        }
        return byShortName.get(usage.kind);
    };

    // The parent of each usage: its owner part, else the part that composes it.
    // Only within a layer: an operational context composing the system of systems is a context, not its parent.
    const composedBy = new Map<string, string>();
    for (const relationship of model.relationships) {
        if (relationship.type !== 'composes') continue;
        const whole = elements[relationship.sourceId];
        const piece = elements[relationship.targetId];
        if (isUsage(whole) && isUsage(piece) && whole.layer === piece.layer && !composedBy.has(piece.id)) {
            composedBy.set(piece.id, whole.id);
        }
    }
    const usages = Object.values(elements).filter(isUsage);
    const parentOf = new Map<string, string>();
    for (const usage of usages) {
        const owner = usage.owner ? elements[usage.owner] : undefined;
        const parent = isUsage(owner) ? owner.id : composedBy.get(usage.id);
        if (parent && parent !== usage.id) parentOf.set(usage.id, parent);
    }
    // Break any cycle the two kinds of parent make together: a part that reaches itself has none.
    for (const usage of usages) {
        const seen = new Set<string>([usage.id]);
        for (let current = parentOf.get(usage.id); current; current = parentOf.get(current)) {
            if (seen.has(current)) { parentOf.delete(usage.id); break; }
            seen.add(current);
        }
    }

    // What makes a part worth listing: a port of its own or its definition's, or an interface drawn to it.
    const endpoints = new Set<string>();
    for (const relationship of model.relationships) {
        if (relationship.type !== 'interface' && relationship.type !== 'connect') continue;
        endpoints.add(relationship.sourceId);
        endpoints.add(relationship.targetId);
    }
    // A definition with a usage placed in a structure (it has a parent): a parentless usage of it that adds nothing of
    // its own is a stand-in (a trace file's `part soiArm : Arm`), the same thing listed twice. It is left out.
    const placed = new Set<string>();
    for (const usage of usages) {
        const definition = parentOf.has(usage.id) ? definitionFor(usage) : undefined;
        if (definition) placed.add(definition);
    }
    const hasChildren = new Set(parentOf.values());
    const ownFacts = new Map<string, { ports: number; families: Set<string>; types: Set<string> }>();
    for (const usage of usages) {
        const own = ownPorts.get(usage.id);
        const definition = definitionFor(usage);
        const standIn = !parentOf.has(usage.id) && !own && !hasChildren.has(usage.id) && !endpoints.has(usage.id)
            && definition !== undefined && placed.has(definition);
        if (standIn) continue;
        const inherited = definition ? ownPorts.get(definition) : undefined;
        const families = new Set([...(own?.families ?? []), ...(inherited?.families ?? [])]);
        const types = new Set([...(own?.types ?? []), ...(inherited?.types ?? [])]);
        const ports = (own?.count ?? 0) + (inherited?.count ?? 0);
        if (ports > 0 || endpoints.has(usage.id)) ownFacts.set(usage.id, { ports, families, types });
    }

    // Keep each such part and every part on its way up; gather families upward.
    const parts: Record<string, InterfacePart> = {};
    const make = (usage: MemoElement): InterfacePart => parts[usage.id] ??= {
        id: usage.id, name: usage.name, kind: usage.kind, layer: usage.layer, parent: parentOf.get(usage.id),
        children: [], families: [], portTypes: [], ports: ownFacts.get(usage.id)?.ports ?? 0, systems: [...(membership[usage.id] ?? [])],
        ...(usage.displayId ?? usage.shortId ? { code: (usage.displayId ?? usage.shortId)! } : {}),
        ...(usage.package ? { package: usage.package } : {}),
    };
    const familySets = new Map<string, Set<string>>();
    const typeSets = new Map<string, Set<string>>();
    for (const [id, facts] of ownFacts) {
        const seen = new Set<string>();
        for (let current: string | undefined = id; current && !seen.has(current); current = parentOf.get(current)) {
            seen.add(current);
            make(elements[current]);
            const set = familySets.get(current) ?? new Set<string>();
            for (const family of facts.families) set.add(family);
            familySets.set(current, set);
            const types = typeSets.get(current) ?? new Set<string>();
            for (const type of facts.types) types.add(type);
            typeSets.set(current, types);
        }
    }
    const byName = (x: string, y: string) => parts[x].name.localeCompare(parts[y].name) || x.localeCompare(y);
    for (const part of Object.values(parts)) {
        part.families = [...(familySets.get(part.id) ?? [])].sort();
        part.portTypes = [...(typeSets.get(part.id) ?? [])].sort();
        if (part.parent && parts[part.parent]) parts[part.parent].children.push(part.id);
        else part.parent = undefined;
    }
    for (const part of Object.values(parts)) part.children.sort(byName);

    // Layers in the registry's order, then any it does not name.
    const order = new Map<string, number>();
    for (const kind of registryKinds(model)) if (kind.layer && !order.has(kind.layer)) order.set(kind.layer, order.size);
    const roots = new Map<string, string[]>();
    for (const part of Object.values(parts)) {
        if (part.parent) continue;
        roots.set(part.layer, [...(roots.get(part.layer) ?? []), part.id]);
    }
    const layers = [...roots.entries()]
        .sort(([x], [y]) => (order.get(x) ?? Infinity) - (order.get(y) ?? Infinity) || x.localeCompare(y))
        .map(([layer, ids]) => ({ layer, roots: ids.sort(byName) }));

    // The families in use, with how many ports each has.
    const registry = new Map(registryKinds(model).map(kind => [kind.name, kind]));
    const typedFamilies = typedPortFamilies(model);
    const counts = new Map<string, number>();
    for (const element of Object.values(elements)) {
        if (element.construct !== 'port') continue;
        const family = familyOfKind.get(element.kind);
        if (family) counts.set(family, (counts.get(family) ?? 0) + 1);
    }
    const families = [...counts.entries()]
        .sort(([x, a], [y, b]) => b - a || x.localeCompare(y))
        .map(([name, ports]) => {
            const kind = registry.get(name);
            const typed = typedFamilies.has(name);
            return { name, label: kind?.label ?? name, ports, typed, ...(kind?.origin ? { origin: kind.origin } : {}) };
        });

    // The port types in use, each with the types it specializes, and how many ports answer to each.
    const typeCounts = new Map<string, number>();
    for (const element of Object.values(elements)) {
        if (element.construct !== 'port') continue;
        for (const type of typesOfKind.get(element.kind) ?? []) typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1);
    }
    const portTypes: PortType[] = [...typeCounts.entries()]
        .sort(([x, a], [y, b]) => b - a || x.localeCompare(y))
        .map(([name, ports]) => {
            const kind = registry.get(name);
            const parent = kind?.superType && typeCounts.has(kind.superType) ? kind.superType : undefined;
            return { name, label: kind?.label ?? name, ports, ...(parent ? { parent } : {}), ...(kind?.origin ? { origin: kind.origin } : {}) };
        });

    return { parts, layers, families, portTypes };
}

/**
 * The port types one part's ports are of: its own ports and those of anything nested in it (by ownership), each type
 * with the types it specializes and how many of the part's ports answer to it, as a tree by `parent`. What a type
 * picker offers once a part is chosen, so it never offers a type the part has no port of.
 */
export function portTypesOfPart(model: MemoModelDTO, partId: string): PortType[] {
    const typesOfKind = portTypesByKind(model);
    const registry = new Map(registryKinds(model).map(kind => [kind.name, kind]));
    const counts = new Map<string, number>();
    for (const element of Object.values(model.elements)) {
        if (element.construct !== 'port' || element.isDefinition || !chain(model, element.id).includes(partId)) continue;
        for (const type of typesOfKind.get(element.kind) ?? []) counts.set(type, (counts.get(type) ?? 0) + 1);
    }
    return [...counts.entries()]
        .sort(([x, a], [y, b]) => b - a || x.localeCompare(y))
        .map(([name, ports]) => {
            const kind = registry.get(name);
            const parent = kind?.superType && counts.has(kind.superType) ? kind.superType : undefined;
            return { name, label: kind?.label ?? name, ports, ...(parent ? { parent } : {}), ...(kind?.origin ? { origin: kind.origin } : {}) };
        });
}
