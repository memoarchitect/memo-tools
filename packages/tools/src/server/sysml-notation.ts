// ─── Standard SysML textual notation for authored relationships ─────────────
//
// What the canvas writes when you draw an edge. One rule governs the whole
// module: **emit the notation the SysML v2 language already has for this
// relationship**, not a MEMO encoding of it. A succession drawn between two
// actions has to come out as `succession first a if g then b;`, because that is
// what a succession is in SysML — writing it as a typed `connection` would be a
// MEMO dialect that only MEMO can read back.
//
// Why the form table lives here rather than in the ontology: these are SysML
// *language productions*, fixed by the specification and by the grammar, not
// MEMO kinds. The ontology decides which relationships exist and what they may
// connect (`relationship-legality.ts` reads all of that from it); this module
// only decides how the chosen one is spelled. The one place the two meet is
// `notationFor`, which asks the ontology definition what native form it names
// and falls back to the general one.
// ─────────────────────────────────────────────────────────────────────────────

import type { RelationshipDefinitionDTO } from '../model/relationship-legality.js';

/** The SysML production a relationship is written as. */
export type RelationshipNotation =
    'succession' | 'bind' | 'flow' | 'satisfy' | 'verify' | 'allocate' | 'typedAllocation' | 'typedDependency' | 'connection' | 'interface' | 'typedFlow';

export interface RelationshipNotationRequest {
    /** Connection usage name, when the form carries one. */
    id: string;
    definition: RelationshipDefinitionDTO;
    sourceId: string;
    targetId: string;
    /** Guard expression, for the forms that accept one. */
    guard?: string;
    /** Item or information carried, for the forms that accept one. */
    flowItem?: string;
    /** Indentation of the line the declaration will occupy. */
    indent?: string;
    /** Spell the type by its short name: the file the declaration goes into imports the ontology (`memo::*`). */
    shortType?: boolean;
}

/**
 * SysML metaclasses whose relationships have their own notation.
 *
 * Keyed by the metaclass the grammar produces, so the table and the parser
 * cannot drift apart silently: a form named here that the grammar does not
 * produce fails the notation round-trip test.
 */
const NATIVE_FORMS: Record<string, RelationshipNotation> = {
    SuccessionUsage: 'succession',
    FlowConnectionUsage: 'flow',
};

/**
 * Which notation to write this relationship in.
 *
 * The ontology names the SysML construct in `sysmlName`; a definition whose
 * name is a native relationship metaclass is written in that form, and
 * everything else is a typed connection usage, which is the general case.
 */
export function notationFor(definition: RelationshipDefinitionDTO): RelationshipNotation {
    // `satisfy` and `allocate` have complete two-ended package-member forms. The other native requirement
    // relations need an owning case, so their authoring paths are deliberately not guessed here. A connection
    // definition may remain in the ontology during the migration, but its registry metadata is the authority
    // for how a new satisfaction is written.
    if (definition.nativeKeyword === 'satisfy') return 'satisfy';
    // `verify <element>;` is a member of a verification case's objective; the writer places it there.
    if (definition.nativeKeyword === 'verify') return 'verify';
    // An allocation has its own usage form, `allocate a to b;`, with no connection def behind it.
    if (definition.nativeKeyword === 'allocate') return 'allocate';
    // A binding connector has its own usage form, `bind a = b;` (BindingConnectorAsUsage, SysML-textual-bnf.kebnf:706).
    if (definition.nativeKeyword === 'bind') return 'bind';
    // A typed dependency is a Dependency (SysML-textual-bnf.kebnf:51-59) whose prefix metadata names it.
    if (definition.typedDependency) return 'typedDependency';
    // An exchange the ontology declares as an `interface def` or a `flow def` is a usage typed by it.
    if (definition.sysmlConstruct === 'allocation def') return 'typedAllocation';
    if (definition.sysmlConstruct === 'interface def') return 'interface';
    if (definition.sysmlConstruct === 'flow def') return 'typedFlow';
    return NATIVE_FORMS[definition.sysmlName]
        ?? NATIVE_FORMS[`${definition.sysmlName}Usage`]
        ?? 'connection';
}

/** True when the form gives the relationship a name of its own. */
export function notationIsNameable(notation: RelationshipNotation): boolean {
    return notation === 'connection' || notation === 'typedAllocation' || notation === 'interface' || notation === 'typedFlow';
}

/**
 * Render one relationship as SysML source.
 *
 * Some forms are anonymous: SysML's succession production takes no declared name, nor does
 * the bare `flow of Item from a to b;` this module writes for the native flow, so a relationship
 * written in one is addressable by position rather than by ID. `writeRelationship` reports that
 * back rather than inventing a name the language cannot carry. A flow DEFINITION's usage is named
 * (`flow lfX : FunctionalExchange from a to b;`, `FlowDeclaration` begins with `UsageDeclaration`,
 * SysML-textual-bnf.kebnf:838-843), and so is an interface.
 */
export function renderRelationship(request: RelationshipNotationRequest): string {
    const notation = notationFor(request.definition);
    switch (notation) {
        case 'succession':
            return renderSuccession(request);
        case 'flow':
            return renderFlow(request);
        case 'satisfy':
            return renderSatisfy(request);
        case 'verify':
            return `verify ${request.sourceId};`;
        case 'allocate':
            return `allocate ${request.sourceId} to ${request.targetId};`;
        case 'bind':
            return `bind ${request.sourceId} = ${request.targetId};`;
        case 'typedAllocation':
            return `allocation${named(request)} : ${typeName(request)} allocate ${request.sourceId} to ${request.targetId};`;
        case 'typedDependency':
            return `#${request.definition.typedDependency} dependency from ${request.sourceId} to ${request.targetId};`;
        case 'interface':
            return `interface${named(request)} : ${typeName(request)} connect ${request.sourceId} to ${request.targetId};`;
        case 'typedFlow':
            return renderTypedFlow(request);
        default:
            return renderConnection(request);
    }
}

/** `satisfy requirement by satisfyingElement;` */
function renderSatisfy(request: RelationshipNotationRequest): string {
    // The registry deliberately gives satisfaction the same direction as the
    // native form: requirement first, satisfying element second. That is also
    // the builder's `satisfiedBy` edge, so a write and rebuild is lossless.
    return `satisfy ${request.sourceId} by ${request.targetId};`;
}

/** `succession first source [if guard] then target;` */
function renderSuccession(request: RelationshipNotationRequest): string {
    const guard = request.guard?.trim();
    const first = guard ? `${request.sourceId} if ${guard}` : request.sourceId;
    return `succession first ${first} then ${request.targetId};`;
}

/** `flow of Item from source to target;` */
function renderFlow(request: RelationshipNotationRequest): string {
    const item = request.flowItem?.trim() || request.definition.sourceEnd.type || 'Item';
    return `flow of ${item} from ${request.sourceId} to ${request.targetId};`;
}

/** `flow id : Def [of Item] from source to target;` */
function renderTypedFlow(request: RelationshipNotationRequest): string {
    const item = request.flowItem?.trim();
    return `flow${named(request)} : ${typeName(request)}${item ? ` of ${item}` : ''} `
        + `from ${request.sourceId} to ${request.targetId};`;
}

/**
 * The definition as a usage names its type: by its short name in a file that imports the ontology, else qualified
 * when the registry knows the package, so the usage resolves from any file.
 */
const typeName = (request: Pick<RelationshipNotationRequest, 'definition' | 'shortType'>) =>
    request.shortType ? request.definition.sysmlName : request.definition.qualifiedName ?? request.definition.sysmlName;

/** ` name` for a named usage, nothing for an anonymous one (`allocation : RealizedBy allocate a to b;`). */
const named = (request: Pick<RelationshipNotationRequest, 'id'>) => request.id ? ` ${request.id}` : '';

/** `connection id : Def connect source to target;`: a connection binds its ends by position. */
function renderConnection(request: RelationshipNotationRequest): string {
    const { sourceId, targetId } = request;
    const head = `connection${named(request)} : ${typeName(request)} connect `
        + `${sourceId} to ${targetId}`;
    const item = request.flowItem?.trim();
    if (!item) return `${head};`;
    const inner = `${request.indent ?? '    '}    `;
    return `${head} {\n${inner}attribute transportedItem = ${JSON.stringify(item)};\n${request.indent ?? '    '}}`;
}
