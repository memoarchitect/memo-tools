// ─── A kind's attributes, as a form offers them ──────────────────────────────
//
// Every attribute a kind declares and every one it inherits, nearest kind first,
// from the registry the ontology builds (`KindDefinitionDTO.attributes`). A form
// is generated from this, so a new kind or a project's specialization gets its
// fields with no change to an application. Browser-safe: no filesystem.
// ─────────────────────────────────────────────────────────────────────────────

import type { KindAttributeDTO, KindDefinitionDTO } from './relationship-legality.js';
import { textualName } from '../stage2/sysml-names.js';

/** One attribute an element of a kind can state, and the kind that declares it. */
export interface OfferedAttribute {
    attribute: KindAttributeDTO;
    /** The kind that declares it: the element's own kind, or one of its supertypes. */
    declaredBy: string;
    /** Whether a value is required: the declared lower bound is at least one. */
    required: boolean;
}

/**
 * The attributes an element of `kindName` can state: its kind's own, then each supertype's, nearest first, each named
 * once (a nearer declaration wins). Multiple specialization is followed in declaration order.
 */
export function kindAttributes(kinds: readonly KindDefinitionDTO[], kindName: string): OfferedAttribute[] {
    const byName = new Map(kinds.map(kind => [kind.name, kind]));
    const offered: OfferedAttribute[] = [];
    const named = new Set<string>();
    const seen = new Set<string>();
    const queue = [kindName];
    while (queue.length) {
        const name = queue.shift()!;
        if (seen.has(name)) continue;
        seen.add(name);
        const kind = byName.get(name);
        if (!kind) continue;
        for (const attribute of kind.attributes ?? []) {
            if (named.has(attribute.name)) continue;
            named.add(attribute.name);
            offered.push({ attribute, declaredBy: kind.name, required: attribute.multiplicity.lower >= 1 });
        }
        queue.push(...[kind.superType, ...(kind.additionalSuperTypes ?? [])].filter((next): next is string => Boolean(next)));
    }
    return offered;
}

/** An enumeration literal as an attribute value is written: the enumeration's name, `::`, the literal, quoted if it must be. */
export function enumLiteralValue(enumeration: string, literal: string): string {
    return `${enumeration.split('::').pop()}::${textualName(literal)}`;
}

/** The literal an enumeration value names, unquoted (`NeedKind::'stakeholder'` → `stakeholder`). */
export function enumLiteralOf(value: string): string | undefined {
    const match = /^[A-Za-z_]\w*::(?:([A-Za-z_]\w*)|'((?:[^'\\]|\\.)*)')$/.exec(value.trim());
    return match ? (match[1] ?? match[2].replace(/\\(.)/g, '$1')) : undefined;
}
