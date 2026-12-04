import type { MemoModelDTO } from '../model/semantic.js';
import { shortNameOf } from '../model/element-index.js';

/** An authored feature path uses namespace qualification for its outer element and dots through owned features. */
export function elementPath(elementId: string, model: Pick<MemoModelDTO, 'elements'>): string {
    const named = (id: string) => model.elements[id]?.shortName ?? shortNameOf(id);
    const nested = [] as string[];
    let outermost = elementId;
    const visited = new Set([elementId]);
    let owner = (model.elements[elementId]?.owner ?? model.elements[elementId]?.parentAction);
    while (owner && !visited.has(owner) && model.elements[owner]) {
        nested.unshift(named(outermost));
        // A definition is a namespace, not a feature value to chain through.
        if (model.elements[owner].isDefinition || model.elements[owner].construct === 'package') {
            return [`${owner}::${nested.shift()}`, ...nested].join('.');
        }
        outermost = owner;
        visited.add(owner);
        owner = (model.elements[owner]?.owner ?? model.elements[owner]?.parentAction);
    }
    return [outermost, ...nested].join('.');
}

/** Comments and string literals, which name nothing and are never rewritten. */
const INERT = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g;

/**
 * Re-point the references in one declaration's text from an element's old address to its new path.
 *
 * A reference names the element by its declared name, bare or reached through any tail of the packages and
 * owners it is in, qualified (`pkg::sensor`) or as a feature path (`device.sensor`, `pkg::Device::hub.sensor`),
 * and may go on into it as a feature chain (`sensor.portIn`). The name is replaced, with whatever led to it,
 * and the chain is kept, so `sensor.portIn` becomes `pkg::device.sensors.sensor.portIn`. A name reached
 * through anything that is not its own owners is a feature of something else and is left; so is a
 * declaration of that name (`sensor : T`), and anything inside a comment or a string. A reference that goes
 * on with `::` cannot be written on a feature path and is counted as `unwritable`.
 */
export function rewriteReferences(text: string, oldId: string, newPath: string): { text: string; count: number; unwritable: number } {
    const segments = oldId.split('::');
    const name = segments.at(-1)!;
    const owners = segments.slice(0, -1);
    // What leads to the name, qualified then dotted, must be a tail of its owners.
    const ownsIt = (qualifier: string, path: string) => {
        const led = [...qualifier.split('::'), ...path.split('.')].filter(Boolean);
        return led.every((segment, index) => owners[owners.length - led.length + index] === segment);
    };
    const inert: [number, number][] = [];
    for (const match of text.matchAll(INERT)) inert.push([match.index!, match.index! + match[0].length]);
    const isInert = (at: number) => inert.some(([from, to]) => at >= from && at < to);
    const reference = new RegExp(`(?<![\\w.:])((?:[A-Za-z_]\\w*::)*)((?:[A-Za-z_]\\w*\\.)*)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'g');
    let count = 0;
    let unwritable = 0;
    const rewritten = text.replace(reference, (whole, qualifier: string, path: string, at: number, all: string) => {
        if (isInert(at) || !ownsIt(qualifier, path)) return whole;
        const after = all.slice(at + whole.length);
        if (/^\s*:(?![:>])/.test(after)) return whole;
        if (after.startsWith('::')) { unwritable++; return whole; }
        count++;
        return newPath;
    });
    return { text: rewritten, count, unwritable };
}
