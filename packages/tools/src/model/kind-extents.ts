import type { MemoModel } from './semantic.js';
import type { KindRegistry } from './kind-registry.js';
import { USAGE_METACLASSES } from './usage-metaclasses.js';

/**
 * Add inherited kind extents for the duration of constraint evaluation. The
 * canonical model keeps exact-kind indexes; the evaluator's type extent uses
 * SysML specialization semantics, including kinds supplied by user ontology
 * extensions.
 */
export function withSpecializationExtents(model: MemoModel, kindRegistry: KindRegistry): MemoModel {
    const elementsByKind = new Map(model.elementsByKind);
    for (const base of kindRegistry.entries()) {
        const names = new Set<string>();
        const queue = [base.name];
        while (queue.length > 0) {
            const name = queue.pop()!;
            if (names.has(name)) continue;
            names.add(name);
            for (const derived of kindRegistry.getKind(name)?.derivedBy ?? []) queue.push(derived);
        }
        const extent = [...names].flatMap(name => model.elementsByKind.get(name) ?? []);
        if (extent.length > 0) elementsByKind.set(base.name, [...new Map(extent.map(el => [el.id, el])).values()]);
    }
    // An untyped usage takes its SysML metaclass as its kind (`ActionUsage`); a typed one takes its type's. A typed
    // action usage is still an ActionUsage, so the metaclass's extent is every usage of its construct, whether or
    // not any untyped one exists.
    // Projected edge subjects are in the kind extents only, not in `elements`, so the pool is the extents.
    const pool = new Map([...model.elementsByKind.values()].flat().map(el => [el.id, el]));
    for (const [metaclass, constructs] of Object.entries(USAGE_METACLASSES)) {
        if (kindRegistry.getKind(metaclass)) continue;
        const usages = [...pool.values()].filter(el => constructs.includes(el.construct) && !el.isDefinition);
        const extent = [...(model.elementsByKind.get(metaclass) ?? []), ...usages];
        if (extent.length > 0) elementsByKind.set(metaclass, [...new Map(extent.map(el => [el.id, el])).values()]);
    }
    return { ...model, elementsByKind };
}
