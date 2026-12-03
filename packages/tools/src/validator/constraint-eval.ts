// ─── Native Constraint Evaluator (Epic EE) ────────────────────────────────────
//
// Proves the keystone thesis: MEMO evaluates SysML v2 / KerML-style constraint
// EXPRESSIONS directly against the built MemoModel, instead of interpreting the
// proprietary ClosureRule enum (validator/rule-engine.ts) or the predicate-attribute
// pseudo-rules produced by RuleRegistry (validator/rule-registry.ts).
//
// SCOPE (after EE-2 — see docs/design/constraint-evaluator.md and ADR-1-18):
//   - Feature/relationship navigation, including multi-segment feature chains and
//     attribute access (`kind`, `attributes["safetyClass"]`).
//   - Collection operations: ->size()/->notEmpty()/->isEmpty() and the quantifiers
//     ->forAll(expr)/->exists(expr)/->select(expr) (sub-expression evaluated with
//     each collection element as the implicit subject).
//   - Operators: or < and < comparison < additive (+ -) < multiplicative (* /) <
//     not < postfix(->) < primary.
//   - Literals: integer, string ("…"), boolean.
//   - `subject` root reference and `allOfKind("Kind")` extent accessor — these give
//     uniqueAttribute-class rules a native form (EE-3 migration contract).
//   - `sourcesOf(rel)` / `targetsOf(rel)` — the elements at one DECLARED end of a
//     relation's links, and `conformsTo(Kind)` — SysML specialization conformance
//     of the current element. Together these let a rule state what may sit at a
//     relation's end, which is what the ontology asserted through end TYPES until
//     the ends had to be relaxed for ports, behaviours, and actors (ARCADIA plan
//     Track A0). They are generic operators; which relation and which kind come
//     from the ontology rule, never from a table here.
//   - `traced()` — every element the current one reaches over the ontology's
//     trace relations (`isTrace`), either way, transitively.
//   - `owningType` — the element that owns the current one (a port's part), a
//     collection of zero or one.
//   - `typedUsages` — on a definition, the usages typed by it, a collection.
//   - `sourceEnd` / `targetEnd` — the element standing at one end of the current
//     subject when that subject is itself an EDGE: a named, typed flow or
//     interface projected by relationship-subjects.ts. A collection of zero or
//     one, so it composes with `->forAll(construct == 'port')`. It replaces
//     comparing an end id against a kind extent, which the `::`-stripping
//     string comparison turned into a match on short names.
//
// Navigation semantics (matches ClosureRule direction default 'any'):
//   a feature-chain segment resolves to a RELATIONSHIP (collection, either
//   direction) if its lowercased name is a key in model.relationshipsByType,
//   else to an ATTRIBUTE/typed-field scalar on the element. The `attributes`
//   segment is the attribute-map accessor: the following segment (or `["key"]`
//   index) names the attribute key.
// ──────────────────────────────────────────────────────────────────────────────

import { looksLikeQuantity, parseQuantity } from '../model/quantity.js';
import type { MemoModel, MemoElement, MemoRelationship } from '../model/semantic.js';
import type { Violation } from './types.js';
import type { KindRegistry } from '../model/kind-registry.js';
import { withSpecializationExtents } from '../model/kind-extents.js';
import { withRelationshipSubjects } from '../model/relationship-subjects.js';
import { definitionOfUsage } from '../model/workspace-membership.js';

/** A constraint authored as a KerML-subset boolean expression over a subject element. */
export interface NativeConstraint {
    /** Stable rule id, e.g. "EE-ALLOC-001". */
    id: string;
    /** Human-readable description (surfaced in the violation). */
    description: string;
    /** The element kind this constraint quantifies over (the SysML `subject`). */
    appliesToKind: string;
    /** KerML-subset boolean expression; the subject element is implicit. */
    expression: string;
    /** Severity when the expression is false for a subject. */
    severity: 'error' | 'warning' | 'info';
    /** Named specialized evaluator selected by ontology metadata. */
    evaluator?: string;
    /**
     * The `constraint def` name. A rule's stable ID is its audit identity; the
     * def name is what a `RulePolicy` references, so both travel together.
     */
    typeName?: string;
    /** Tailoring class from the rule's own `tailoring` attribute. */
    tailoring?: 'invariant' | 'assurance' | 'methodology';
    /** File the rule is declared in. */
    sourceFile?: string;
    /** Why the rule exists: `modelling`, `medicalDevice` or `organisation`. Absent when the rule states none. */
    domain?: RuleDomain;
    /** `required`, `recommended` or `bestPractice`, as the rule states it. Absent when it states none. */
    obligation?: RuleObligation;
    /**
     * The qualified names of the standard or guidance clauses the rule enforces,
     * as the compiler resolved them. Empty or absent for a rule that traces to none.
     */
    enforces?: string[];
    /**
     * Which elements of the subject kind the rule is about, as a boolean expression over each one. An element it
     * is false for is not a subject: the rule neither judges nor counts it.
     */
    subjectCondition?: string;
    /** The action a finding offers to clear itself. Absent: open the element. */
    fix?: RuleFix;
}

/** The actions a finding can offer, as the ontology's `RuleFixKind` names them. */
export const RULE_FIXES = ['placeUnder', 'allocateTo', 'realizeBy', 'makePrecise', 'yesNo', 'createAndLink'] as const;
export type RuleFix = typeof RULE_FIXES[number];

export type RuleDomain = 'modelling' | 'medicalDevice' | 'organisation';

/** How firmly the rule's source asks for what it checks; a rule that states no severity takes one from it. */
export type RuleObligation = 'required' | 'recommended' | 'bestPractice';

/** Constraint metadata without the expression body — used by the AST entry point. */
export type ConstraintMeta = Omit<NativeConstraint, 'expression'>;

/** A constraint whose boolean body has already been parsed to an evaluator AST. */
export interface CompiledConstraint extends ConstraintMeta {
    /** Parsed boolean body; the subject element is the implicit root. */
    ast: ConstraintNode;
}

/** Evaluate one native constraint (expression as source string) against its subject kind. */
export function evaluateNativeConstraint(
    constraint: NativeConstraint,
    model: MemoModel,
    kindRegistry?: KindRegistry,
): Violation[] {
    const ast = parseConstraintExpression(constraint.expression);
    const { expression: _drop, ...meta } = constraint;
    return evaluateConstraintNode(meta, ast, model, kindRegistry);
}

/**
 * Evaluate a pre-parsed constraint body against every element of its subject kind.
 * This is the shared core used by both the string entry point (above) and the
 * rule loader, which compiles `constraint def` bodies.
 */
export function evaluateConstraintNode(
    meta: ConstraintMeta,
    ast: ConstraintNode,
    model: MemoModel,
    kindRegistry?: KindRegistry,
    inScope?: (element: MemoElement) => boolean,
): Violation[] {
    return evaluateConstraintSubjects(meta, ast, model, kindRegistry, inScope).violations;
}

/**
 * A boolean expression over values already substituted into it (string literals, numbers, quantities as
 * text), as a model constraint reaches this evaluator: it names no feature of its own, so it has no subject.
 */
export function evaluateClosedExpression(source: string, model: MemoModel): boolean {
    const none = { id: '__constraint__', name: '', kind: '', construct: 'constraint', layer: '', file: '', attributes: {} } as MemoElement;
    return toBool(evalNode(parseConstraintExpression(source), { root: none, current: none }, model));
}

/**
 * {@link evaluateConstraintNode}, plus how many subjects the rule ran on.
 *
 * The count is what tells a pass from a vacuous one. Both return no
 * violations; only one of them tested anything.
 */
export function evaluateConstraintSubjects(
    meta: ConstraintMeta,
    ast: ConstraintNode,
    model: MemoModel,
    kindRegistry?: KindRegistry,
    inScope?: (element: MemoElement) => boolean,
    /** Elements whose trace edges are not evidence here (another system's, under `--workspace`). */
    foreign?: ReadonlySet<string>,
): { violations: Violation[]; subjectCount: number } {
    // Two projections, in this order. A named typed flow or interface usage is
    // a rule subject of its declared kind — the read-only facade §9.1 of the
    // architecture plan asks for — and that has to happen BEFORE specialization
    // extents, or a flow typed `FunctionalExchange` would reach a rule scoped
    // to it but not one scoped to a supertype of it.
    const withSubjects = withRelationshipSubjects(model, kindRegistry);
    const extended = kindRegistry
        ? withSpecializationExtents(withSubjects, kindRegistry)
        : withSubjects;
    const evaluationModel = foreign && foreign.size > 0 ? withoutForeignEvidence(extended, foreign) : extended;
    // Methodology scope restricts which elements a rule is evaluated ON. It must
    // NOT restrict the graph the rule navigates or the type extents it tests:
    // narrowing `elements` made every trace navigation return nothing, and
    // narrowing `elementsByKind` made `conformsTo` reject in-scope elements
    // whose kind bucket had been pruned. Both produced confident, wrong answers.
    // Which elements are subjects does not depend on what evidence a workspace keeps: a step stays a step when
    // the function it subsets is another system's.
    const all = ruleSubjectsIn(meta, extended);
    const subjects = inScope ? all.filter(e => e.id === '__model__' || inScope(e)) : all;
    const violations: Violation[] = [];
    // A bare name the rule reads (`patientContact`, `verifiedBy`) is a relation when the model knows it as one, and
    // an attribute otherwise, as `resolveSegments` reads it.
    const bare = relationsRead(ast);
    const relations = bare.filter(name => isRelType(evaluationModel, name));
    const fields = [...new Set([...attributesRead(ast), ...bare.filter(name => !relations.includes(name) && !Object.hasOwn(STRUCTURAL, name))])];

    for (const element of subjects) {
        const ok = toBool(evalNode(ast, { root: element, current: element }, evaluationModel));
        if (!ok) {
            violations.push({
                ruleId: meta.id,
                description: meta.description,
                severity: meta.severity,
                elementId: element.id,
                elementKind: element.kind,
                elementName: element.name,
                layer: element.layer,
                ...(fields.length ? { attributes: fields } : {}),
                ...(relations.length ? { relations } : {}),
                ...(meta.fix ? { fix: meta.fix } : {}),
            });
        }
    }
    return { violations, subjectCount: subjects.length };
}

/**
 * The same model with every trace edge that touches a foreign element removed from the adjacency
 * maps a rule navigates. Elements, extents and the edge list stay whole: narrowing those is what
 * once hid 110 satisfy edges. Only what counts as EVIDENCE for a subject changes.
 */
function withoutForeignEvidence(model: MemoModel, foreign: ReadonlySet<string>): MemoModel {
    const keep = (rel: { sourceId: string; targetId: string }) => !foreign.has(rel.sourceId) && !foreign.has(rel.targetId);
    const filtered = (index: ReadonlyMap<string, MemoRelationship[]>) =>
        new Map([...index].map(([id, rels]) => [id, rels.filter(keep)] as const));
    return { ...model, outgoing: filtered(model.outgoing), incoming: filtered(model.incoming) };
}

/**
 * The elements a rule judges: its scope's extent, less those its `subjectCondition` is false for. One function,
 * so the validator and the Guide's subject count cannot disagree.
 */
export function ruleSubjects(meta: Pick<ConstraintMeta, 'appliesToKind' | 'subjectCondition'>, model: MemoModel, kindRegistry?: KindRegistry): MemoElement[] {
    const withSubjects = withRelationshipSubjects(model, kindRegistry);
    return ruleSubjectsIn(meta, kindRegistry ? withSpecializationExtents(withSubjects, kindRegistry) : withSubjects);
}

function ruleSubjectsIn(meta: Pick<ConstraintMeta, 'appliesToKind' | 'subjectCondition'>, model: MemoModel): MemoElement[] {
    const all = subjectsForScope(meta.appliesToKind, model);
    if (!meta.subjectCondition) return all;
    const condition = parseConstraintExpression(meta.subjectCondition);
    return all.filter(element => toBool(evalNode(condition, { root: element, current: element }, model)));
}

/** Resolve `Kind` or `Kind[attribute=value]` scope declarations. */
function subjectsForScope(scope: string, model: MemoModel): MemoElement[] {
    if (scope === 'Model') {
        return [{
            id: '__model__', name: 'Model', kind: 'Model', construct: 'model',
            layer: 'model', file: '', attributes: {},
        }];
    }
    const match = /^([A-Za-z_]\w*)(?:\[([A-Za-z_]\w*)=([^\]]+)\])?$/.exec(scope);
    if (!match) return [];
    const [, kind, attribute, expected] = match;
    const extent = model.elementsByKind.get(kind) ?? [];
    if (!attribute) return extent;
    return extent.filter(element => normalizeEnum(element.attributes[attribute] ?? '') === normalizeEnum(expected));
}

/**
 * The subject's attributes a rule reads (`attributes.acceptability`), so a finding can be shown on the field it
 * concerns. Inside a quantifier's body the implicit element is another one, so only the subject's own count there.
 */
export function attributesRead(ast: ConstraintNode): string[] {
    const found = new Set<string>();
    const visit = (value: unknown, inBody: boolean): void => {
        if (Array.isArray(value)) { for (const item of value) visit(item, inBody); return; }
        if (!value || typeof value !== 'object') return;
        const node = value as Record<string, unknown>;
        if (node.kind === 'feature') {
            const segments = node.segments as string[];
            if (segments[0] === 'attributes' && segments[1] && (node.root === 'subject' || !inBody)) found.add(segments[1]);
            return;
        }
        for (const [key, child] of Object.entries(node)) visit(child, inBody || key === 'body');
    };
    visit(ast, false);
    return [...found];
}

/**
 * The relations a rule navigates from its subject (`verifiedBy->size() >= 1`), so a finding can offer to make the
 * missing link. A feature chain's first step that is not an attribute or a typed field names a relation (or an owned
 * feature: the caller keeps only names the relationship registry knows). Inside a quantifier's body the implicit
 * element is another one, so only the subject's own count there.
 */
export function relationsRead(ast: ConstraintNode): string[] {
    const found = new Set<string>();
    const visit = (value: unknown, inBody: boolean): void => {
        if (Array.isArray(value)) { for (const item of value) visit(item, inBody); return; }
        if (!value || typeof value !== 'object') return;
        const node = value as Record<string, unknown>;
        if (node.kind === 'feature') {
            const first = (node.segments as string[])[0];
            if (first && first !== 'attributes' && !TYPED_FIELDS.has(first) && (node.root === 'subject' || !inBody)) found.add(first);
            return;
        }
        for (const [key, child] of Object.entries(node)) visit(child, inBody || key === 'body');
    };
    visit(ast, false);
    return [...found];
}

// ─── AST ────────────────────────────────────────────────────────────────────

type CmpOp = '==' | '!=' | '>=' | '<=' | '>' | '<';
type ArithOp = '+' | '-' | '*' | '/';

type Node =
    | { kind: 'bool'; value: boolean }
    | { kind: 'int'; value: number }
    | { kind: 'str'; value: string }
    /** Feature chain resolved against the current element (or the root subject). */
    | { kind: 'feature'; root: 'current' | 'subject'; segments: string[] }
    /** All elements of a named kind (the kind extent). */
    | { kind: 'allOfKind'; kindName: string }
    | { kind: 'acyclic'; relationshipType: string }
    /** Elements standing at one declared end of every link of a relation. */
    | { kind: 'endsOf'; relationshipType: string; side: 'source' | 'target' }
    /** The LINKS of a relation, as id-bearing values a quantifier can range over. */
    | { kind: 'linksOf'; relationshipType: string }
    /** The element at one end of the current subject, when that subject is an edge. */
    | { kind: 'edgeEnd'; side: 'source' | 'target' }
    /** True when the current element's kind is, or specializes, a named kind. */
    | { kind: 'conformsTo'; kindName: string }
    /**
     * Transitive DIRECTIONAL navigation from the current element.
     *
     * The bare relation-name segment is bidirectional on purpose (see
     * `navigate`), which is right for "is this hazard mitigated" but useless
     * for a chain: from a requirement, `derivesFrom` returns its drivers AND
     * everything derived from it in one undifferentiated collection, so no rule
     * can ask "what is upstream of this".
     *
     * These are the additive directional tokens `navigate`'s comment
     * prescribes. `upstream` walks incoming edges (this element as target),
     * `downstream` walks outgoing edges (this element as source); both are
     * transitive and both exclude the element itself, so a cycle terminates
     * rather than hanging.
     */
    | { kind: 'reach'; relationshipType: string; direction: 'upstream' | 'downstream' }
    /**
     * `traced()`: every element the current one reaches through the relations the ontology declares traces
     * (`isTrace`), in either direction, transitively, the current element excluded. Which relations are traces is
     * the ontology's to say; the model carries the set.
     */
    | { kind: 'traced' }
    /** True when two collections share at least one element, compared by id. */
    | { kind: 'intersects'; target: Node; other: Node }
    /**
     * A feature chain hanging off an arbitrary expression rather than off a
     * bare identifier root — `downstream(derivesFrom).satisfiedBy`. Without it
     * a directional walk is a dead end: you can reach the ancestors but not
     * navigate on from them, and the trace rules need exactly that second hop.
     */
    | { kind: 'chain'; target: Node; segments: string[] }
    | { kind: 'method'; target: Node; name: 'size' | 'notEmpty' | 'isEmpty' }
    | { kind: 'quant'; target: Node; name: 'forAll' | 'exists' | 'select'; body: Node }
    | { kind: 'arith'; op: ArithOp; left: Node; right: Node }
    | { kind: 'cmp'; op: CmpOp; left: Node; right: Node }
    | { kind: 'and'; left: Node; right: Node }
    | { kind: 'or'; left: Node; right: Node }
    | { kind: 'not'; operand: Node };

/** Public alias for the evaluator AST node (the compiled form of a constraint body). */
export type ConstraintNode = Node;

/** A scalar element, a collection of elements, or a primitive. */
type Value = boolean | number | string | MemoElement | MemoElement[];

/** Evaluation scope: `root` is the constraint subject; `current` is the implicit
 *  subject of the innermost quantifier body (equals `root` outside quantifiers). */
interface Env {
    root: MemoElement;
    current: MemoElement;
}

/** Typed fields on MemoElement that a bare feature segment may resolve to. */
const TYPED_FIELDS = new Set(['kind', 'layer', 'construct', 'allocatedTo', 'name', 'id', 'package', 'shortId', 'isDefinition']);

// ─── Tokenizer ────────────────────────────────────────────────────────────────

type Token = { t: string; v?: string };

function tokenize(src: string): Token[] {
    const tokens: Token[] = [];
    const re = /\s*(->|==|!=|>=|<=|"[^"]*"|'[^']*'|[<>()[\].+\-*/]|[A-Za-z_][A-Za-z0-9_]*|\d+)/y;
    let m: RegExpExecArray | null;
    let pos = 0;
    while (pos < src.length) {
        re.lastIndex = pos;
        m = re.exec(src);
        if (!m) throw new Error(`Constraint parse error near: "${src.slice(pos)}"`);
        pos = re.lastIndex;
        const raw = m[1];
        if (/^\d+$/.test(raw)) tokens.push({ t: 'int', v: raw });
        else if (raw[0] === '"' || raw[0] === "'") tokens.push({ t: 'str', v: raw.slice(1, -1) });
        else if (/^[A-Za-z_]/.test(raw)) tokens.push({ t: 'ident', v: raw });
        else tokens.push({ t: raw });
    }
    tokens.push({ t: 'eof' });
    return tokens;
}

// ─── Parser ───────────────────────────────────────────────────────────────────
// Precedence (loosest→tightest): or < and < cmp < add < mul < not < postfix < primary.

const KEYWORDS = new Set(['and', 'or', 'not', 'true', 'false']);
const COLLECTION_OPS = new Set(['size', 'notEmpty', 'isEmpty']);
const QUANTIFIER_OPS = new Set(['forAll', 'exists', 'select']);
const BINARY_COLLECTION_OPS = new Set(['intersects']);

export function parseConstraintExpression(src: string): Node {
    const tokens = tokenize(src);
    let i = 0;
    const peek = () => tokens[i];
    const next = () => tokens[i++];
    const expect = (t: string) => {
        if (peek().t !== t) throw new Error(`Expected '${t}', got '${peek().t}'`);
        return next();
    };

    function parseOr(): Node {
        let left = parseAnd();
        while (peek().t === 'ident' && peek().v === 'or') { next(); left = { kind: 'or', left, right: parseAnd() }; }
        return left;
    }
    function parseAnd(): Node {
        let left = parseCmp();
        while (peek().t === 'ident' && peek().v === 'and') { next(); left = { kind: 'and', left, right: parseCmp() }; }
        return left;
    }
    function parseCmp(): Node {
        const left = parseAdd();
        const op = peek().t;
        if (op === '==' || op === '!=' || op === '>=' || op === '<=' || op === '>' || op === '<') {
            next();
            return { kind: 'cmp', op, left, right: parseAdd() };
        }
        return left;
    }
    function parseAdd(): Node {
        let left = parseMul();
        while (peek().t === '+' || peek().t === '-') {
            const op = next().t as ArithOp;
            left = { kind: 'arith', op, left, right: parseMul() };
        }
        return left;
    }
    function parseMul(): Node {
        let left = parseNot();
        while (peek().t === '*' || peek().t === '/') {
            const op = next().t as ArithOp;
            left = { kind: 'arith', op, left, right: parseNot() };
        }
        return left;
    }
    function parseNot(): Node {
        if (peek().t === 'ident' && peek().v === 'not') { next(); return { kind: 'not', operand: parseNot() }; }
        return parsePostfix();
    }
    function parsePostfix(): Node {
        let node = parsePrimary();
        while (peek().t === '->') {
            next();
            const name = expect('ident').v!;
            expect('(');
            if (COLLECTION_OPS.has(name)) {
                expect(')');
                node = { kind: 'method', target: node, name: name as 'size' | 'notEmpty' | 'isEmpty' };
            } else if (QUANTIFIER_OPS.has(name)) {
                const body = parseOr();
                expect(')');
                node = { kind: 'quant', target: node, name: name as 'forAll' | 'exists' | 'select', body };
            } else if (BINARY_COLLECTION_OPS.has(name)) {
                // The argument is evaluated in the ENCLOSING scope, unlike a
                // quantifier body: `->intersects(subject.satisfiedBy)` has to
                // mean the subject's collection, not the current element's.
                const other = parseOr();
                expect(')');
                node = { kind: 'intersects', target: node, other };
            } else {
                throw new Error(`Unsupported collection op '->${name}()'`);
            }
        }
        return node;
    }
    function parsePrimary(): Node {
        const tok = peek();
        if (tok.t === '(') { next(); const e = parseOr(); expect(')'); return e; }
        if (tok.t === 'int') { next(); return { kind: 'int', value: parseInt(tok.v!, 10) }; }
        if (tok.t === 'str') { next(); return { kind: 'str', value: tok.v! }; }
        if (tok.t === 'ident') {
            if (tok.v === 'true' || tok.v === 'false') { next(); return { kind: 'bool', value: tok.v === 'true' }; }
            if (tok.v === 'allOfKind') {
                next();
                expect('(');
                const arg = peek();
                if (arg.t !== 'str') throw new Error(`allOfKind expects a string kind name, got '${arg.t}'`);
                next();
                expect(')');
                return { kind: 'allOfKind', kindName: arg.v! };
            }
            if (tok.v === 'acyclic') {
                next();
                expect('(');
                const relationshipType = expect('ident').v!;
                expect(')');
                return { kind: 'acyclic', relationshipType };
            }
            // `sourcesOf(rel)` / `targetsOf(rel)` quantify over the LINKS of a
            // relation rather than over elements of one kind, which is what a
            // rule about a relation's ends needs and what no element-scoped
            // predicate can reach. Bare identifier argument, like `acyclic`.
            if (tok.v === 'sourcesOf' || tok.v === 'targetsOf') {
                const side = tok.v === 'sourcesOf' ? 'source' : 'target';
                next();
                expect('(');
                const relationshipType = expect('ident').v!;
                expect(')');
                return { kind: 'endsOf', relationshipType, side };
            }
            // `linksOf(rel)` ranges over the LINKS themselves, where `sourcesOf`
            // and `targetsOf` range over the elements at their ends. A rule that
            // has to match a link BY IDENTITY — rather than by what sits at
            // either end — cannot be written with the other two. Generic: it
            // knows no MEMO name, and which relation comes from the ontology.
            // `upstream(rel)` / `downstream(rel)` navigate the relation from
            // the CURRENT element in one direction, transitively. Same bare
            // identifier argument as `acyclic` and `sourcesOf`.
            if (tok.v === 'traced' && tokens[i + 1]?.t === '(') {
                next();
                expect('(');
                expect(')');
                return { kind: 'traced' };
            }
            if (tok.v === 'upstream' || tok.v === 'downstream') {
                const direction = tok.v;
                next();
                expect('(');
                const relationshipType = expect('ident').v!;
                expect(')');
                const reach: Node = { kind: 'reach', relationshipType, direction };
                // Allow the walk to be navigated onward: `.satisfiedBy` etc.
                const segments: string[] = [];
                while (peek().t === '.') { next(); segments.push(expect('ident').v!); }
                return segments.length > 0 ? { kind: 'chain', target: reach, segments } : reach;
            }
            if (tok.v === 'sourceEnd' || tok.v === 'targetEnd') {
                next();
                return { kind: 'edgeEnd', side: tok.v === 'sourceEnd' ? 'source' : 'target' };
            }
            if (tok.v === 'linksOf') {
                next();
                expect('(');
                const relationshipType = expect('ident').v!;
                expect(')');
                return { kind: 'linksOf', relationshipType };
            }
            // `conformsTo(Kind)` is SysML specialization, not kind equality:
            // it holds for the named kind and everything that specializes it.
            // Without it a rule could only compare `kind == "SoftwareModule"`,
            // which is an enumeration of subtypes hardcoded in the ontology —
            // the thing type-checking existed to avoid.
            if (tok.v === 'conformsTo') {
                next();
                expect('(');
                const kindName = expect('ident').v!;
                expect(')');
                return { kind: 'conformsTo', kindName };
            }
            if (KEYWORDS.has(tok.v!)) throw new Error(`Unexpected keyword '${tok.v}'`);
            return parseFeature();
        }
        throw new Error(`Unexpected token '${tok.t}'`);
    }
    function parseFeature(): Node {
        const first = next().v!;
        const root: 'current' | 'subject' = first === 'subject' ? 'subject' : 'current';
        const segments: string[] = first === 'subject' ? [] : [first];
        for (;;) {
            if (peek().t === '.') { next(); segments.push(expect('ident').v!); continue; }
            if (peek().t === '[') { next(); segments.push(expect('str').v!); expect(']'); continue; }
            break;
        }
        return { kind: 'feature', root, segments };
    }

    const ast = parseOr();
    if (peek().t !== 'eof') throw new Error(`Trailing tokens after expression: '${peek().t}'`);
    return ast;
}

// ─── Evaluator ────────────────────────────────────────────────────────────────

function evalNode(node: Node, env: Env, model: MemoModel): Value {
    switch (node.kind) {
        case 'bool': return node.value;
        case 'int': return node.value;
        case 'str': return node.value;
        case 'feature': return resolveFeature(node.root === 'subject' ? env.root : env.current, node.segments, model);
        case 'allOfKind': return model.elementsByKind.get(node.kindName) ?? [];
        case 'acyclic': return relationshipAcyclic(model, node.relationshipType);
        case 'endsOf': return relationshipEnds(model, node.relationshipType, node.side);
        case 'linksOf': return relationshipLinks(model, node.relationshipType);
        case 'edgeEnd': return edgeEnd(env.current, node.side, model);
        case 'conformsTo': return kindExtent(model, node.kindName).has(env.current.id);
        case 'reach': return reachable(env.current, node.relationshipType, node.direction, model);
        case 'traced': return traced(env.current, model);
        case 'chain': return resolveSegments(evalNode(node.target, env, model), node.segments, model);
        case 'intersects': {
            const mine = new Set(asCollection(evalNode(node.target, env, model)).map(e => e.id));
            return asCollection(evalNode(node.other, env, model)).some(e => mine.has(e.id));
        }
        case 'method': {
            const len = lengthOf(evalNode(node.target, env, model));
            if (node.name === 'size') return len;
            if (node.name === 'notEmpty') return len > 0;
            return len === 0; // isEmpty
        }
        case 'quant': {
            const coll = asCollection(evalNode(node.target, env, model));
            if (node.name === 'forAll') return coll.every(e => toBool(evalNode(node.body, { root: env.root, current: e }, model)));
            if (node.name === 'exists') return coll.some(e => toBool(evalNode(node.body, { root: env.root, current: e }, model)));
            return coll.filter(e => toBool(evalNode(node.body, { root: env.root, current: e }, model))); // select
        }
        case 'arith': {
            const l = toNumber(evalNode(node.left, env, model));
            const r = toNumber(evalNode(node.right, env, model));
            switch (node.op) {
                case '+': return l + r;
                case '-': return l - r;
                case '*': return l * r;
                case '/': return l / r;
            }
        }
        // eslint-disable-next-line no-fallthrough
        case 'cmp': return compare(node.op, evalNode(node.left, env, model), evalNode(node.right, env, model));
        case 'and': return toBool(evalNode(node.left, env, model)) && toBool(evalNode(node.right, env, model));
        case 'or': return toBool(evalNode(node.left, env, model)) || toBool(evalNode(node.right, env, model));
        case 'not': return !toBool(evalNode(node.operand, env, model));
    }
}

/**
 * The elements standing at one DECLARED end of every link of a relation.
 *
 * Directional on purpose, unlike {@link navigate}: a rule about what may sit at
 * a relation's source end is a different statement from one about its target
 * end, and reading both through the bidirectional name would make the two
 * indistinguishable. Duplicates are dropped — an element that is the source of
 * forty links is one subject for a type question.
 */
/**
 * The links of a relation, shaped so a quantifier can read `id`, `sourceId`,
 * and `targetId` off them the same way it reads properties off an element.
 * They are not elements and are never added to the model; this is a read-only
 * projection for rules that must match a link by identity.
 */
function relationshipLinks(model: MemoModel, relationshipType: string): MemoElement[] {
    const want = relationshipType.toLowerCase();
    return model.relationships
        .filter(r => r.type.toLowerCase() === want)
        .map(r => ({
            id: r.id, name: r.id, kind: r.type, construct: 'connection', layer: 'unknown',
            file: r.file ?? '', attributes: { sourceId: r.sourceId, targetId: r.targetId, ...(r.attributes ?? {}) },
        }) as unknown as MemoElement);
}

/**
 * The element at one end of an edge subject, as a collection of zero or one.
 *
 * Only a projected edge has ends: its id is a relationship's, so it is not in
 * the elements map, and relationship-subjects.ts writes its `sourceId` and
 * `targetId`. An element that happens to carry an attribute of that name is
 * not an edge and has no end, so it answers empty rather than being read as
 * one.
 */
function edgeEnd(current: MemoElement, side: 'source' | 'target', model: MemoModel): MemoElement[] {
    if (model.elements.get(current.id)) return [];
    const element = model.elements.get(current.attributes[side === 'source' ? 'sourceId' : 'targetId'] ?? '');
    return element ? [element] : [];
}

/**
 * The elements at one end of every link of a relation. An end may be a named
 * relationship — a trust boundary crossed by an interface — and that end is
 * its projected subject (relationship-subjects.ts), the same view a rule
 * scoped to its kind runs on. Dropping it would make `->forAll` over the ends
 * pass without having looked at it.
 */
function relationshipEnds(model: MemoModel, relationshipType: string, side: 'source' | 'target'): MemoElement[] {
    const want = relationshipType.toLowerCase();
    const out = new Map<string, MemoElement>();
    for (const relationship of model.relationships) {
        if (relationship.type.toLowerCase() !== want) continue;
        const id = side === 'source' ? relationship.sourceId : relationship.targetId;
        const element = model.elements.get(id) ?? projectedSubjects(model).get(id);
        if (element) out.set(element.id, element);
    }
    return [...out.values()];
}

/** The projected relationship subjects in a model's subject selector, by id. */
const projectedCache = new WeakMap<MemoModel, Map<string, MemoElement>>();
function projectedSubjects(model: MemoModel): Map<string, MemoElement> {
    let byId = projectedCache.get(model);
    if (!byId) {
        byId = new Map();
        for (const extent of model.elementsByKind.values()) {
            for (const element of extent) if (!model.elements.get(element.id)) byId.set(element.id, element);
        }
        projectedCache.set(model, byId);
    }
    return byId;
}

/**
 * Element ids conforming to a kind, including everything that specializes it.
 *
 * `elementsByKind` already carries the inherited extents when the caller passed
 * a KindRegistry (see {@link withSpecializationExtents}); the exact-kind bucket
 * is unioned in so a leaf kind with no subtypes still answers. Cached per model
 * because a `->forAll(conformsTo(…))` asks the same question once per end.
 */
const kindExtentCache = new WeakMap<MemoModel, Map<string, Set<string>>>();
function kindExtent(model: MemoModel, kindName: string): Set<string> {
    let perModel = kindExtentCache.get(model);
    if (!perModel) kindExtentCache.set(model, perModel = new Map());
    let extent = perModel.get(kindName);
    if (!extent) {
        extent = new Set((model.elementsByKind.get(kindName) ?? []).map(element => element.id));
        perModel.set(kindName, extent);
    }
    return extent;
}

function relationshipAcyclic(model: MemoModel, relationshipType: string): boolean {
    const adjacency = new Map<string, string[]>();
    for (const relationship of model.relationships) {
        if (relationship.type.toLowerCase() !== relationshipType.toLowerCase()) continue;
        adjacency.set(relationship.sourceId, [...(adjacency.get(relationship.sourceId) ?? []), relationship.targetId]);
    }
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (id: string): boolean => {
        if (visiting.has(id)) return false;
        if (visited.has(id)) return true;
        visiting.add(id);
        for (const target of adjacency.get(id) ?? []) if (!visit(target)) return false;
        visiting.delete(id);
        visited.add(id);
        return true;
    };
    return [...adjacency.keys()].every(visit);
}

/**
 * True if `seg` names a relationship type, compared case-insensitively (keys
 * are camelCase).
 *
 * `relationshipsByType` only holds types that have at least one LINK, so a
 * relation with no instances in this model was not recognised here and the
 * segment fell through to attribute lookup — yielding a scalar, which then
 * crashed the first quantifier applied to it with "Quantifier applied to
 * non-collection value". A minimal project with no containment at all took
 * down `memo validate` entirely the moment a `composes->forAll(…)` rule
 * existed. A relation MEMO knows about is a collection that happens to be
 * empty, so the registry decides, not the current model's link census.
 */
function isRelType(model: MemoModel, seg: string, kindRegistry?: KindRegistry): boolean {
    if (model.relationshipsByType.has(seg)) return true;
    const low = seg.toLowerCase();
    for (const k of model.relationshipsByType.keys()) if (k.toLowerCase() === low) return true;
    return model.declaredRelationTypes?.has(low) ?? false;
}

/**
 * The element that owns the current one, as a collection of zero or one: a port's part, a nested part's parent.
 * KerML's name for it, since `owner` is an attribute some kinds declare. Ownership is not a relationship in the
 * model (a port declared in a part usage has no `composes` edge to it), so no relation reaches it.
 */
const OWNING_TYPE = 'owningType';
/**
 * The usages a definition types, as a collection: `part navigation : NavigationSystem` is one of
 * `NavigationSystem`'s. Typing is not a relationship in the model either; it is read as workspace
 * membership reads it (`definitionOfUsage`).
 */
const TYPED_USAGES = 'typedUsages';

/** Navigation over ownership and typing, which the model carries as fields, not relationships. */
const STRUCTURAL: Record<string, (element: MemoElement, model: MemoModel) => MemoElement[]> = {
    [OWNING_TYPE]: (element, model) => {
        const owner = element.owner ? model.elements.get(element.owner) : undefined;
        return owner ? [owner] : [];
    },
    [TYPED_USAGES]: (element, model) => element.isDefinition
        ? [...model.elements.values()].filter(e => definitionOfUsage(model, e) === element.id)
        : [],
};

/** Resolve a feature chain starting from `start`. See navigation semantics in header. */
function resolveFeature(start: MemoElement, segments: string[], model: MemoModel): Value {
    return resolveSegments(start, segments, model);
}

/** `resolveFeature`, rooted at any value rather than at an element. */
function resolveSegments(start: Value, segments: string[], model: MemoModel): Value {
    let val: Value = start;
    for (let k = 0; k < segments.length; k++) {
        const seg = segments[k];
        if (isElement(val)) {
            if (seg === 'attributes') {
                const key = segments[++k];
                if (key === undefined) throw new Error("'attributes' must be followed by an attribute key");
                val = val.attributes[key] ?? '';
            } else if ((seg === 'sourceEnd' || seg === 'targetEnd') && !model.elements.get(val.id)) {
                // `subject.sourceEnd`: the same end the bare `sourceEnd`
                // primary answers, reachable from the root subject inside a
                // quantifier over some other collection.
                val = edgeEnd(val, seg === 'sourceEnd' ? 'source' : 'target', model);
            } else if (Object.hasOwn(STRUCTURAL, seg)) {
                val = STRUCTURAL[seg](val, model);
            } else if (isRelType(model, seg)) {
                val = navigate(val, seg.toLowerCase(), model);
            } else if (TYPED_FIELDS.has(seg)) {
                // `isDefinition` is a boolean on the element; a rule compares it as 'true' or 'false'.
                const typed = (val as unknown as Record<string, string | boolean | undefined>)[seg];
                val = typeof typed === 'boolean' ? String(typed) : typed ?? '';
            } else {
                val = val.attributes[seg] ?? '';
            }
        } else if (Array.isArray(val)) {
            if (!Object.hasOwn(STRUCTURAL, seg) && !isRelType(model, seg)) {
                throw new Error(`Cannot resolve attribute '${seg}' on a collection; only relationship navigation chains across collections`);
            }
            val = val.flatMap(e => Object.hasOwn(STRUCTURAL, seg) ? STRUCTURAL[seg](e, model) : navigate(e, seg.toLowerCase(), model));
        } else {
            throw new Error(`Cannot navigate '${seg}' on a primitive value`);
        }
    }
    return val;
}

/**
 * Elements related to `subject` by a relationship of `relType`, in either direction.
 *
 * Navigation is bidirectional by the relation's single forward name on purpose:
 * a rule reaches the edge from either endpoint under one name (e.g. a Hazard
 * satisfies `mitigatesHazard->size() >= 1` via the incoming scan, even though the
 * edge is authored riskControl → hazard). This is load-bearing for the rule packs;
 * do not make the bare name forward-only.
 *
 * There is deliberately no per-edge inverse name: an inverse reading is the same
 * fact viewed from the other end, not a distinct relation. If a reflexive relation
 * ever needs its two readings separated (e.g. `derivesInto` ancestors vs
 * descendants), add it as an *additive* directional token plus a `reverseName` on
 * the relation type in the registry — keeping the bare name bidirectional — rather
 * than reviving a stored inverse field.
 */
function navigate(subject: MemoElement, relType: string, model: MemoModel): MemoElement[] {
    const out: MemoElement[] = [];
    // A relationship matches the requested name by its (forward) type; we then
    // return the element at the opposite end, scanning both directions so the
    // single forward name is navigable from either endpoint.
    // Case-insensitive: relationshipsByType is keyed by camelCase rel.type
    // (e.g. "verifiedBy"), but nav segments arrive lowercased.
    const want = relType.toLowerCase();
    const matches = (rel: { type: string }) => rel.type.toLowerCase() === want;
    for (const rel of model.outgoing.get(subject.id) ?? []) {
        if (matches(rel)) {
            const e = model.elements.get(rel.targetId);
            if (e) out.push(e);
        }
    }
    for (const rel of model.incoming.get(subject.id) ?? []) {
        if (matches(rel)) {
            const e = model.elements.get(rel.sourceId);
            if (e) out.push(e);
        }
    }
    return out;
}

/**
 * Every element transitively reachable from `subject` along one direction of a
 * relation. Excludes `subject`, and visits each element once so a cyclic trace
 * graph terminates instead of hanging the validator.
 */
function reachable(
    subject: MemoElement,
    relType: string,
    direction: 'upstream' | 'downstream',
    model: MemoModel,
): MemoElement[] {
    const want = relType.toLowerCase();
    const seen = new Set<string>([subject.id]);
    const out: MemoElement[] = [];
    const queue = [subject];
    while (queue.length > 0) {
        const here = queue.shift()!;
        const edges = (direction === 'upstream' ? model.incoming : model.outgoing).get(here.id) ?? [];
        for (const rel of edges) {
            if (rel.type.toLowerCase() !== want) continue;
            const nextId = direction === 'upstream' ? rel.sourceId : rel.targetId;
            if (seen.has(nextId)) continue;
            seen.add(nextId);
            const next = model.elements.get(nextId);
            if (!next) continue;
            out.push(next);
            queue.push(next);
        }
    }
    return out;
}

/** The elements `subject` reaches over trace edges, either way, transitively; itself excluded. */
function traced(subject: MemoElement, model: MemoModel): MemoElement[] {
    const traces = model.traceRelationTypes;
    if (!traces) throw new Error('traced() needs the ontology\'s relationship registry; the model was built without it');
    const seen = new Set<string>([subject.id]);
    const out: MemoElement[] = [];
    const queue = [subject.id];
    while (queue.length > 0) {
        const here = queue.shift()!;
        const edges = [...(model.outgoing.get(here) ?? []), ...(model.incoming.get(here) ?? [])];
        for (const rel of edges) {
            if (!traces.has(rel.type.toLowerCase())) continue;
            const nextId = rel.sourceId === here ? rel.targetId : rel.sourceId;
            if (seen.has(nextId)) continue;
            seen.add(nextId);
            const next = model.elements.get(nextId);
            if (!next) continue;
            out.push(next);
            queue.push(nextId);
        }
    }
    return out;
}

function compare(op: CmpOp, l: Value, r: Value): boolean {
    // Two values written as quantities (`10 [milli*second]`) compare as numbers in their dimension's
    // base unit: as text, "10 …" sorts before "2.5 …".
    if (typeof l === 'string' && typeof r === 'string' && looksLikeQuantity(l) && looksLikeQuantity(r)) {
        const lq = parseQuantity(l)!;
        const rq = parseQuantity(r)!;
        if (lq.dimension !== rq.dimension) throw new Error(`Cannot compare ${l} (${lq.dimension}) with ${r} (${rq.dimension})`);
        l = lq.value;
        r = rq.value;
    }
    if (typeof l === 'string' || typeof r === 'string') {
        const ls = normalizeEnum(toStringValue(l));
        const rs = normalizeEnum(toStringValue(r));
        switch (op) {
            case '==': return ls === rs;
            case '!=': return ls !== rs;
            case '>=': return ls >= rs;
            case '<=': return ls <= rs;
            case '>': return ls > rs;
            case '<': return ls < rs;
        }
    }
    const ln = toNumber(l);
    const rn = toNumber(r);
    switch (op) {
        case '==': return ln === rn;
        case '!=': return ln !== rn;
        case '>=': return ln >= rn;
        case '<=': return ln <= rn;
        case '>': return ln > rn;
        case '<': return ln < rn;
    }
}

/** Compare enum values by literal, regardless of qualified storage form. */
function normalizeEnum(value: string): string {
    const trimmed = value.trim();
    const separator = trimmed.lastIndexOf('::');
    // A name that is a SysML keyword is written quoted (`ModuleKind::'item'`):
    // the quotes belong to the spelling, the name is `item`.
    return (separator >= 0 ? trimmed.slice(separator + 2) : trimmed).replace(/^['"]|['"]$/g, '');
}

function isElement(v: Value): v is MemoElement {
    return typeof v === 'object' && !Array.isArray(v);
}
function asCollection(v: Value): MemoElement[] {
    if (Array.isArray(v)) return v;
    throw new Error('Quantifier applied to non-collection value');
}
/** Length of a collection or string; the basis for size/notEmpty/isEmpty. */
function lengthOf(v: Value): number {
    if (Array.isArray(v)) return v.length;
    if (typeof v === 'string') return v.length;
    throw new Error('Collection operation applied to a non-collection, non-string value');
}
function toBool(v: Value): boolean {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    if (typeof v === 'string') return v.length > 0;
    if (Array.isArray(v)) return v.length > 0; // a bare collection is truthy iff non-empty
    return true; // a single element is truthy
}
function toNumber(v: Value): number {
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'string') { const n = Number(v); return Number.isNaN(n) ? 0 : n; }
    if (Array.isArray(v)) return v.length; // a bare collection compares by size
    return 1;
}
function toStringValue(v: Value): string {
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (Array.isArray(v)) return String(v.length);
    return v.id;
}

