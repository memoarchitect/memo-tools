// ─── Naming an element from where a statement is written ────────────────────
//
// Every writer that names an existing element in source (a connector or allocation end, a `perform`, a subject,
// an actor's value, a dependency end) names it here, so one rule decides how long the name is: the shortest name
// that resolves to the element from the place the statement is written, and the full path where nothing shorter
// does. A name resolves through the namespaces that enclose the statement, innermost first, and then through the
// imports of the file's package (SysML 2.0 §7.5, name resolution; KerML §8.2.3.5).
//
// Two spellings, because SysML has two:
//   - `feature`: a feature chain, `Pkg::a.b.c`, with `::` only into a namespace (a package or a definition) and `.`
//     through features. Connector, `allocate`, `perform`, `bind` and `=` value ends are written this way
//     (OwnedFeatureChain, SysML-textual-bnf.kebnf:487-493).
//   - `qualified`: a qualified name, `Pkg::a::b::c`. A dependency's ends and a type are written this way
//     (kebnf:51-59): a qualified name never contains a `.`.
//
// Names come from the model's ids and declared names, never from rewriting text.
// ─────────────────────────────────────────────────────────────────────────────

import type { MemoModelDTO } from '../model/semantic.js';
import { shortNameOf } from '../model/element-index.js';

type Elements = Pick<MemoModelDTO, 'elements'>;
export type ReferenceMode = 'feature' | 'qualified';

export interface ReferenceSite {
    /** The namespace the statement is written in: a package, a definition, or a usage whose body holds it. */
    at: string;
    /** The text of the file it is written in, whose package's imports are honoured. */
    source?: string;
    /** The name the statement itself declares (`actor cellOperator = …`), which would capture the reference. */
    declaring?: string;
}

/** How `id` is written from `site`: the shortest name that resolves to it there. */
export function referenceName(model: Elements, id: string, site: ReferenceSite, mode: ReferenceMode = 'feature'): string {
    const target = segmentsOf(model, id);
    const scopes = enclosingScopes(model, site.at);
    for (let index = 0; index < scopes.length; index++) {
        const rest = relativeTo(target, scopes[index]);
        if (!rest) continue;
        // Any namespace between the statement and the one the name resolves in may declare the same first name.
        return shadowed(model, rest[0].name, scopes.slice(0, index), site.declaring)
            ? spelled(target.all, mode) : spelled(rest, mode);
    }
    const imported = importedPackage(model, target, scopes, site.source);
    if (imported && !shadowed(model, target.chain[0].name, scopes, site.declaring)
        && !ambiguous(model, target, scopes, site.source)) return spelled(target.chain, mode);
    return spelled(target.all, mode);
}

interface Segment { id: string; name: string; namespace: boolean }

/** An element as the segments that address it: its packages, outermost first, then its owners down to it. */
function segmentsOf(model: Elements, id: string): { packages: Segment[]; chain: Segment[]; all: Segment[] } {
    const chain: Segment[] = [];
    const seen = new Set<string>();
    let at: string | undefined = id;
    while (at && !seen.has(at)) {
        seen.add(at);
        const element: MemoModelDTO['elements'][string] | undefined = model.elements[at];
        if (!element || element.construct === 'package') break;
        chain.unshift({ id: at, name: element.shortName ?? shortNameOf(at), namespace: element.isDefinition === true });
        at = element.owner ?? element.parentAction;
    }
    const pkg = at && model.elements[at]?.construct === 'package' ? at : model.elements[chain[0]?.id ?? id]?.package;
    const packages = pkg ? packageSegments(pkg) : [];
    if (!chain.length) chain.push({ id, name: shortNameOf(id), namespace: true });
    return { packages, chain, all: [...packages, ...chain] };
}

/** `a::b::c` as the packages `a`, `a::b`, `a::b::c`. */
function packageSegments(pkg: string): Segment[] {
    const names = pkg.split('::');
    return names.map((name, index) => ({ id: names.slice(0, index + 1).join('::'), name, namespace: true }));
}

/** The namespaces whose members a name written in `at` can see, innermost first: `at`, its owners, its packages. */
function enclosingScopes(model: Elements, at: string): string[] {
    const scopes: string[] = [];
    let current: string | undefined = at;
    while (current && !scopes.includes(current)) {
        const element: MemoModelDTO['elements'][string] | undefined = model.elements[current];
        if (!element || element.construct === 'package') break;
        scopes.push(current);
        current = element.owner ?? element.parentAction ?? element.package;
    }
    if (current && !scopes.includes(current)) {
        for (const pkg of packageSegments(current).reverse()) scopes.push(pkg.id);
    }
    return scopes;
}

/** The segments after `scope`, when the element lies inside it. */
function relativeTo(target: { all: Segment[] }, scope: string): Segment[] | undefined {
    const index = target.all.findIndex(segment => segment.id === scope);
    return index >= 0 && index < target.all.length - 1 ? target.all.slice(index + 1) : undefined;
}

/** Whether a namespace in `scopes`, or the statement's own name, declares `name` and so captures the reference. */
function shadowed(model: Elements, name: string, scopes: readonly string[], declaring?: string): boolean {
    if (declaring === name) return true;
    const inside = new Set(scopes);
    return Object.values(model.elements).some(element => {
        const holder = element.owner ?? element.parentAction ?? element.package;
        return holder !== undefined && inside.has(holder) && (element.shortName ?? shortNameOf(element.id)) === name;
    });
}

/**
 * The package of the file's one package statement imports the element's package (`import P::*;`) or the element
 * (`import P::name;`), and that package encloses the statement. An import in another package of the same file does
 * not reach it, so a file holding more than one package is not read for imports.
 */
function importedPackage(model: Elements, target: { packages: Segment[]; chain: Segment[] }, scopes: readonly string[], source?: string): string | undefined {
    const pkg = target.packages.at(-1)?.id;
    if (!pkg || !source || (source.match(/^\s*(?:(?:public|private)\s+)?package\b/gm) ?? []).length !== 1) return undefined;
    if (!scopes.some(scope => model.elements[scope]?.construct === 'package' || !model.elements[scope])) return undefined;
    const imports = packageImports(source);
    return imports.includes(`${pkg}::*`) || imports.includes(`${pkg}::${target.chain[0].name}`) ? pkg : undefined;
}

/** Whether another package the file imports whole also has a member of the element's first name. */
function ambiguous(model: Elements, target: { packages: Segment[]; chain: Segment[] }, scopes: readonly string[], source?: string): boolean {
    const own = target.packages.at(-1)?.id;
    const name = target.chain[0].name;
    const others = packageImports(source ?? '').filter(target => target.endsWith('::*'))
        .map(target => target.slice(0, -3)).filter(pkg => pkg !== own && !scopes.includes(pkg));
    return others.some(pkg => Object.values(model.elements).some(element =>
        element.package === pkg && !element.owner && !element.parentAction && (element.shortName ?? shortNameOf(element.id)) === name));
}

/** Segments joined as the mode spells them: `::` into a namespace, `.` through a feature (feature mode only). */
function spelled(segments: readonly Segment[], mode: ReferenceMode): string {
    return segments.map((segment, index) => index === 0 ? segment.name
        : `${mode === 'qualified' || segments[index - 1].namespace ? '::' : '.'}${segment.name}`).join('');
}

/**
 * What the file's package imports: the targets of the `import` statements that are its own members (`P::*`, `P::x`).
 * An import inside a definition or usage body reaches only that body, so it is not one of them.
 */
function packageImports(source: string): string[] {
    const found: string[] = [];
    let depth = 0;
    const text = source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, match => ' '.repeat(match.length));
    const pattern = /[{}]|\bimport\s+([A-Za-z_]\w*(?:::(?:[A-Za-z_]\w*|\*))*)\s*;/g;
    for (const match of text.matchAll(pattern)) {
        if (match[0] === '{') depth++;
        else if (match[0] === '}') depth--;
        else if (depth === 1) found.push(match[1]);
    }
    return found;
}
