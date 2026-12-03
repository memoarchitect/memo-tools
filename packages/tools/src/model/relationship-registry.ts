// ─── Relationship Registry ──────────────────────────────────────────────────
//
// The relationship types a compiled project declares: its `connection def` and
// `allocation def` nodes, with the layer taken from the file's directory path.
// Populated from a stage 1 handoff (`populateFromApi`). Normalizes PascalCase
// SysML names to camelCase for matching.
//
// Usage:
//   const registry = new RelationshipRegistry();
//   registry.populateFromApi(api, fileOf);
//   const rel = registry.getRelType("mitigates");
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A typed relationship as the registry reports it.
 *
 * Derived from the ontology's `connection def` declarations. The YAML
 * `relationshipTypes:` block that used to declare these is gone.
 */
export interface RelationshipType {
    /** Relationship identifier, e.g. "mitigates" */
    name: string;
    /** Human-readable label, e.g. "Mitigates" */
    label: string;
    /** Architecture layer this relationship belongs to */
    layer: string;
    /** Hex colour for relationship visualization */
    color: string;
}
import type { ApiElement, ApiModel } from '../stage2/api-model.js';
import { apiRelationshipEntries, apiWorkspaceMembership, type WorkspaceMembership } from '../stage2/registries-from-api.js';
import type {
    MultiplicityDTO,
    RelationshipDefinitionDTO,
    RelationshipEndDTO,
} from './relationship-legality.js';

/** One `end` declaration on a connection definition */
export interface RelationshipEnd {
    name: string;
    type?: string;
    /** The SysML construct an element at this end must have, e.g. `port` for an interface's ends. */
    construct?: string;
    /** True when the end is typed by the conjugate of `type` (`end consumerPort : ~LogicalPort`). */
    conjugated?: boolean;
    /** Declared multiplicity, e.g. `end owner : Requirement [0..1];` */
    multiplicity?: MultiplicityDTO;
}

/** Entry in the RelationshipRegistry */
export interface RelationshipRegistryEntry {
    /** Relationship name in PascalCase as defined in SysML (e.g. "Mitigates") */
    sysmlName: string;
    /** Normalized camelCase name for matching (e.g. "mitigates") */
    name: string;
    /** Human-readable label */
    label: string;
    /** Architecture layer derived from directory path */
    layer: string;
    /** Doc comment on the connection definition */
    description?: string;
    /** Abstract definitions (e.g. MemoRelationship) are not instantiable */
    isAbstract?: boolean;
    /**
     * Whether an element may be related to itself by this relation, from the
     * `isReflexive` attribute. Undefined when the ontology does not say.
     */
    isReflexive?: boolean;
    /**
     * Whether the same ordered pair may be linked more than once, from the
     * `isUnique` attribute. Undefined when the ontology does not say.
     */
    isUnique?: boolean;
    /**
     * Whether the relation is a connector between two parts, from the `isConnector` attribute. Undefined when
     * the ontology does not say. Interface and flow usages are connectors by their language construct and have
     * no entry here.
     */
    isConnector?: boolean;
    /** Whether the relation is a trace, from the `isTrace` attribute. Undefined when the ontology does not say. */
    isTrace?: boolean;
    /** Supertype connection definition, when the relationship specializes one */
    superType?: string;
    /**
     * The construct the relation is declared with — `connection def` or
     * `allocation def`. Both produce links and both live in this registry, but
     * they are not interchangeable to a reader: an allocation def carries the
     * standard's allocation semantics and serializes with `allocate`. The
     * keyword-collision lint also needs it, since a name that agrees with its
     * own construct is not a reinvention of the keyword.
     */
    sysmlConstruct?: string;
    /**
     * The SysML v2 keyword that writes this relation natively, when the language
     * already provides one — `satisfy`, `verify`, `allocate`. A relation with a
     * keyword is a *usage*, not a `connection def` instance: it must never be
     * serialized as `connection : X connect a to b`, whatever the ontology
     * happens to still declare alongside it.
     */
    nativeKeyword?: string;
    /** Package-qualified name of the definition; a typed dependency's statement and a typed usage name it. */
    qualifiedName?: string;
    /** End names from the connection definition */
    ends: RelationshipEnd[];
    /**
     * Attribute names declared on the connection definition, e.g.
     * `sectionReference` on `TracesToDocument`. Inherited attributes are not
     * folded in — walk `superType` for those. Absent on a manually registered
     * entry, which is not the same as "declares none".
     */
    attributes?: string[];
}

/**
 * The relations SysML v2 already writes with a keyword, and the MEMO trace edge
 * each one produces.
 *
 * The end names and types mirror `memo_core_relationships`' `SatisfiedBy`,
 * `VerifiedBy`, and `AllocatedTo`, because both spellings must produce the same
 * graph — a model that says `satisfy r by p;` and one that says
 * `connection : SatisfiedBy connect requiredElement ::> r to satisfyingElement
 * ::> p;` are the same statement, and nothing downstream should be able to tell
 * them apart.
 *
 * The ends that the ontology relaxed are relaxed here too, and for the same
 * reason (ARCADIA plan Track A0): a part-typed end cannot admit a port, a
 * behaviour, or an actor, and MEMO needs all three. The strictness did not move
 * into this table — it moved to CR-ONT-060..073 in the ontology's own rules,
 * where it can be stated across metaclasses. Re-tightening these ends would
 * silently re-impose the constraint A0 removed, on the day the connection defs
 * are retired and this table stops being a fallback.
 */
export const LANGUAGE_NATIVE_RELATIONS: Record<string, {
    keyword: string;
    sysmlName: string;
    /** What a reader calls it, when the metaclass name is not that (`BindingConnector` is a binding). */
    label?: string;
    layer: string;
    description: string;
    /** Whether the relation is a trace. A native relation has no connection def to state `isTrace` on. */
    isTrace?: boolean;
    ends: RelationshipEnd[];
}> = {
    satisfiedBy: {
        keyword: 'satisfy',
        sysmlName: 'SatisfiedBy',
        layer: 'core',
        isTrace: true,
        description: 'A requirement is satisfied by an architecture element. '
            + 'Written natively as `satisfy <requirement> by <element>;`.',
        ends: [
            { name: 'requiredElement', type: 'MemoRequirementElement' },
            { name: 'satisfyingElement' },
        ],
    },
    verifiedBy: {
        keyword: 'verify',
        sysmlName: 'VerifiedBy',
        layer: 'core',
        isTrace: true,
        description: 'An element is verified by a verification case. '
            + 'Written natively as `verify <requirement>;` inside the case.',
        ends: [
            { name: 'verificationTarget' },
            { name: 'verificationCase', type: 'MemoVerificationCase' },
        ],
    },
    allocatedTo: {
        keyword: 'allocate',
        sysmlName: 'AllocatedTo',
        layer: 'core',
        description: 'A function is allocated to an architecture element. '
            + 'Written natively as `allocate <source> to <target>;`.',
        ends: [
            { name: 'function' },
            { name: 'allocatedElement' },
        ],
    },

    // ── The ARCADIA mechanisms (plan §8, Track B) ──
    //
    // Same contract as the three above: the keyword and the connection def are
    // two spellings of one statement, and the builder must make them
    // indistinguishable downstream. What differs from `satisfy` is WHICH end is
    // written: `perform`, `include`, `exhibit` and `frame` all name their
    // TARGET and take their source from the owner, which is the `verify` shape
    // with the ends swapped.
    performs: {
        keyword: 'perform',
        sysmlName: 'Performs',
        layer: 'core',
        description: 'An entity performs an activity or function (ARCADIA operational analysis). '
            + 'Written natively as `perform <action>;` inside the performer. '
            + 'Distinct from `allocatedTo`: `performs` says WHO does it, `allocatedTo` says WHERE it runs.',
        ends: [
            { name: 'performer' },
            { name: 'performed', type: 'MemoAction' },
        ],
    },
    includesStep: {
        keyword: 'include',
        sysmlName: 'IncludesStep',
        layer: 'functional',
        description: 'A flow or case includes a step or sub-case. '
            + 'Written natively as `include <step>;` inside the including element.',
        // Both ends are untyped, like `performs` above, because native
        // `include` is owner-rooted and deliberately polymorphic:
        // `resolveOwnerRootedUsage` is owner-type-agnostic, so it projects
        // UseCase -> UseCase inclusion exactly as it projects an action
        // including another. That is why `connection def Includes` was deleted
        // in R10-S6 and both spellings unified here. (A functional flow's steps
        // are nested actions now, not included ones.)
        //
        // No single type can carry it: the kinds this relation joins sit in
        // unrelated families — a FunctionalFlow is a MemoAction, a UseCase a
        // MemoUseCase, and MEMO has no root above the metaclasses. Naming two of them made every use-case `include` a
        // well-formedness error: 132 of them in one real model, on a construct the
        // design intends.
        ends: [
            { name: 'functionalFlow' },
            { name: 'step' },
        ],
    },
    subsets: {
        keyword: ':>',
        sysmlName: 'Subsets',
        layer: 'core',
        description: 'A step subsets the function it carries out. '
            + 'Written natively as `action <step> :> <function>;` inside a flow. '
            + 'Distinct from `performs`: the flow performs the function, the step is the flow\'s own position of it.',
        ends: [
            { name: 'step' },
            { name: 'subsettedFunction' },
        ],
    },
    dependency: {
        keyword: 'dependency',
        sysmlName: 'Dependency',
        layer: 'core',
        description: 'One element depends on another, with no further claim '
            + '(R10-S6). Collapses MEMO\'s former `ModuleUses`/`MonitorsChannel` '
            + 'split, which native `dependency` does not distinguish. Written '
            + 'natively as `dependency <client> to <supplier>;`. `#refinement '
            + 'dependency` additionally produces a `realizes` edge — a '
            + 'refinement IS a dependency, so both edges are emitted.',
        ends: [
            { name: 'client' },
            { name: 'supplier' },
        ],
    },
    participatesIn: {
        keyword: 'actor',
        sysmlName: 'ParticipatesIn',
        layer: 'operational',
        description: 'An actor participates in a use case (R10-S6). Collapses '
            + 'MEMO\'s former `ParticipatesIn`/`Initiates` split, which native '
            + '`actor` does not distinguish. Written natively as '
            + '`actor <role> = <existingElement>;` inside the use case.',
        ends: [
            { name: 'participatingActor', type: 'OperationalParticipant' },
            { name: 'useCase', type: 'UseCase' },
        ],
    },
    exhibitsMode: {
        keyword: 'exhibit',
        sysmlName: 'ExhibitsMode',
        layer: 'logical',
        description: 'A component exhibits a mode or state. '
            + 'Written natively as `exhibit <state>;` inside the component.',
        ends: [
            { name: 'component', type: 'LogicalComponent' },
            { name: 'mode', type: 'MemoState' },
        ],
    },
    framesConcern: {
        keyword: 'frame',
        sysmlName: 'FramesConcern',
        layer: 'operational',
        description: 'A viewpoint frames a stakeholder concern (ISO 42010). '
            + 'Written natively as `frame <concern>;` inside the viewpoint.',
        ends: [
            // Mirrors the ontology exactly. `MemoPart` is right here and stays
            // right: MEMO's Viewpoint is a `part def` by a recorded decision
            // (ISO 42010 viewpoints carry allowedElementKinds and governing
            // concerns, which the SysML `viewpoint` usage does not), so this is
            // not one of the part-typed ends A0 had to relax.
            { name: 'framingViewpoint', type: 'MemoPart' },
            { name: 'framedConcern', type: 'MemoPart' },
        ],
    },
    // ── Requirement membership ──
    //
    // An assume/guarantee contract is a requirement whose subject is the
    // component and whose assumptions and guarantees are `assume`/`require`
    // members (AGREE's shape). All three are owner-rooted, like `perform`: the
    // enclosing requirement is the source and the written reference the target.
    hasSubject: {
        keyword: 'subject',
        sysmlName: 'HasSubject',
        layer: 'core',
        description: 'A requirement or a use case is about a subject — for a contract, the component it '
            + 'constrains; for a use case, the system or system of systems it is carried out with. '
            + 'Written natively as `subject <name> = <element>;` inside the requirement or use case. '
            + 'The same keyword inside a verification case is `verifiedBy`, not this.',
        // The source is untyped for the reason `includesStep`'s is: a
        // requirement and a use case sit in unrelated families
        // (MemoRequirementElement, MemoUseCase) with no root above both.
        ends: [
            { name: 'subjectOwner' },
            { name: 'subject' },
        ],
    },
    assumes: {
        keyword: 'assume',
        sysmlName: 'Assumes',
        layer: 'core',
        description: 'A requirement assumes another holds — a contract\'s assumption. '
            + 'Written natively as `assume <requirement>;` inside the requirement.',
        ends: [
            { name: 'contract', type: 'MemoRequirementElement' },
            { name: 'assumption', type: 'MemoRequirementElement' },
        ],
    },
    requires: {
        keyword: 'require',
        sysmlName: 'Requires',
        layer: 'core',
        description: 'A requirement requires another — a contract\'s guarantee. '
            + 'Written natively as `require <requirement>;` inside the requirement.',
        ends: [
            { name: 'contract', type: 'MemoRequirementElement' },
            { name: 'guarantee', type: 'MemoRequirementElement' },
        ],
    },
    // The one row whose native spelling is NOT a connection. A refinement is a
    // `Dependency` — n clients, n suppliers, no ends to redefine, annotated by
    // a PREFIX metadata rather than by a `metadata def` on a connection def. So
    // `nativeKeyword` here does not mean "write this as a connection usage with
    // a keyword"; it means "do not write this as a connection at all".
    // Like `realizes` below, this row's native spelling is not a connection —
    // it is NESTING. `Composes` specialized `Connections::BinaryConnection`,
    // i.e. "a link between two things within some containing structure", which
    // is the wrong category for the containment itself: SysML models
    // composition as composite feature ownership, and the corpus has no
    // composition connection to specialize. The builder synthesizes this edge
    // from every nested part and item, so the graph is unchanged and every
    // consumer — CR-ONT-075, the DSM, traceability — keeps reading `composes`.
    // The row exists because the `connection def` is gone (R10-S7): without it
    // the edge type would vanish from the registry along with the definition.
    composes: {
        keyword: 'nesting',
        sysmlName: 'Composes',
        layer: 'core',
        description: 'A whole contains a part. Written natively by NESTING the child '
            + 'inside the parent — `part enclosure { part board; }` — not as a connection. '
            + 'The composes edge is synthesized from the nesting.',
        ends: [
            { name: 'parent' },
            { name: 'child' },
        ],
    },
    realizes: {
        keyword: 'dependency',
        sysmlName: 'Realizes',
        layer: 'core',
        description: 'A concrete element realizes a more abstract one. '
            + 'Written natively as `#refinement dependency <realizing> to <realized>;`, '
            + 'which is a Dependency and not a connection — see ModelingMetadata::Refinement.',
        ends: [
            { name: 'realizing' },
            { name: 'realized' },
        ],
    },
    // The order of an action's steps. Both ends are steps, so they are actions whatever their kind: a step is
    // often a usage typed by a library action, which no MEMO kind names.
    succession: {
        keyword: 'succession',
        sysmlName: 'Succession',
        layer: 'core',
        description: 'One step of an action follows another. '
            + 'Written natively as `succession first <earlier> then <later>;` inside the action that owns both.',
        ends: [
            { name: 'earlierOccurrence', construct: 'action' },
            { name: 'laterOccurrence', construct: 'action' },
        ],
    },
    // Delegation: a part's boundary port is a port of a part inside it, exposed. Nothing passes between them, so it
    // is not a connection (`memo_architecture_logical_interfaces`, "Transport, delegation, and the choice").
    bind: {
        keyword: 'bind',
        sysmlName: 'BindingConnector',
        label: 'Binding',
        layer: 'core',
        description: 'A boundary port is the port of a part inside it, seen from outside. '
            + 'Written natively as `bind <outer> = <inner>;` inside the part that holds both.',
        ends: [
            { name: 'outer', construct: 'port' },
            { name: 'inner', construct: 'port' },
        ],
    },
};

/**
 * The metadata that makes a `dependency` a refinement, and the keyword that
 * introduces it (`Domain Libraries/Metadata/ModelingMetadata.sysml:132`).
 *
 * A bare `dependency a to b;` is an unclassified dependency and means less than
 * `Realizes` does; only the annotated form carries realization. Naming it once
 * here keeps the builder, the serializer, and the tests reading the same word.
 */
export const REFINEMENT_METADATA = 'refinement';

/**
 * Convert PascalCase to camelCase.
 * "Mitigates" → "mitigates", "TraceTo" → "traceTo", "HasSubProcedure" → "hasSubProcedure"
 */
export function pascalToCamelCase(name: string): string {
    if (!name) return name;
    return name[0].toLowerCase() + name.slice(1);
}

/** Strip the `doc /* … *​/` wrapper and per-line asterisks from a doc comment. */
export function cleanDocComment(content: string): string | undefined {
    const text = content
        .replace(/^doc\s+\/\*\s*/, '')
        .replace(/\s*\*\/$/, '')
        .replace(/\n\s*\*\s?/g, ' ')
        .trim();
    return text || undefined;
}

/** Project one registry end (possibly absent) into its DTO. */
function toEndDTO(end: RelationshipEnd | undefined, fallbackName: string): RelationshipEndDTO {
    if (!end) return { name: fallbackName };
    return { name: end.name || fallbackName, type: end.type, ...(end.construct ? { construct: end.construct } : {}), ...(end.conjugated ? { conjugated: true } : {}), multiplicity: end.multiplicity };
}

/** The relationship types a compiled project declares. */
export class RelationshipRegistry {
    private readonly relTypes = new Map<string, RelationshipRegistryEntry>();

    /** Number of registered relationship types */
    get size(): number {
        return this.relTypes.size;
    }

    /**
     * Look up a relationship type by camelCase name.
     * Returns undefined if not registered.
     */
    getRelType(name: string): RelationshipRegistryEntry | undefined {
        return this.relTypes.get(name);
    }

    /**
     * Convert a registry entry to a RelationshipType (for backward compat).
     * Uses empty string for color since SysML doesn't define colors —
     * colors come from memo.rendering.yaml.
     */
    toRelationshipType(name: string): RelationshipType | undefined {
        const entry = this.relTypes.get(name);
        if (!entry) return undefined;
        return {
            name: entry.name,
            label: entry.label,
            layer: entry.layer,
            color: '',
        };
    }

    /**
     * Get all registered relationship types as RelationshipType[],
     * matching the shape of config.relationshipTypes for backward compatibility.
     */
    toRelationshipTypesArray(): RelationshipType[] {
        return Array.from(this.relTypes.values()).map(entry => ({
            name: entry.name,
            label: entry.label,
            layer: entry.layer,
            color: '',
        }));
    }

    /** Check if a relationship type is registered */
    has(name: string): boolean {
        return this.relTypes.has(name);
    }

    /** Get all relationship type names (camelCase) */
    relTypeNames(): string[] {
        return Array.from(this.relTypes.keys());
    }

    /**
     * The workspace-membership table the ontology declares (relation name to direction).
     * Covers the registry's relations and the edges the builder synthesizes from SysML keywords,
     * so it is keyed by edge type, not by registry entry.
     */
    workspaceMembership(): ReadonlyMap<string, WorkspaceMembership> {
        return this.membership;
    }

    private membership = new Map<string, WorkspaceMembership>();

    /** Whether a relation type, by its edge name, is declared a connector, directly or by a supertype. */
    isConnector(type: string): boolean {
        const entry = this.relTypes.get(type);
        return entry ? this.inherited(entry, 'isConnector') === true : false;
    }

    /** Whether a relation type, by its edge name, is declared a trace, directly or by a supertype. */
    isTrace(type: string): boolean {
        const entry = this.relTypes.get(type);
        return entry ? this.inherited(entry, 'isTrace') === true : false;
    }

    /** Get all entries */
    entries(): RelationshipRegistryEntry[] {
        return Array.from(this.relTypes.values());
    }

    /**
     * Project the registry into serializable definitions for the web client.
     * The first declared end becomes the source, the second the target; a
     * definition with fewer than two ends still yields a definition with the
     * missing end untyped, so it accepts any kind rather than disappearing.
     */
    toDefinitionDTOs(): RelationshipDefinitionDTO[] {
        return Array.from(this.relTypes.values()).map(entry => ({
            name: entry.name,
            sysmlName: entry.sysmlName,
            label: entry.label,
            description: entry.description,
            layer: entry.layer,
            isAbstract: entry.isAbstract,
            isReflexive: this.inherited(entry, 'isReflexive'),
            isUnique: this.inherited(entry, 'isUnique'),
            isTrace: this.inherited(entry, 'isTrace'),
            isConnector: this.inherited(entry, 'isConnector'),
            nativeKeyword: entry.nativeKeyword,
            ...(entry.sysmlConstruct === 'allocation def' || entry.sysmlConstruct === 'interface def' || entry.sysmlConstruct === 'flow def' ? { sysmlConstruct: entry.sysmlConstruct } : {}),
            ...(entry.sysmlConstruct === 'metadata def' && entry.qualifiedName ? { typedDependency: entry.qualifiedName } : {}),
            ...(entry.sysmlConstruct !== 'metadata def' && entry.qualifiedName ? { qualifiedName: entry.qualifiedName } : {}),
            sourceEnd: toEndDTO(entry.ends[0], 'source'),
            targetEnd: toEndDTO(entry.ends[1], 'target'),
        }));
    }

    /**
     * Resolve a structural property up the specialization chain: a connection
     * def that says nothing inherits whatever its supertype declared, so a
     * value set once on MemoRelationship reaches every relation.
     */
    private inherited(
        entry: RelationshipRegistryEntry,
        property: 'isReflexive' | 'isUnique' | 'isConnector' | 'isTrace',
    ): boolean | undefined {
        let current: RelationshipRegistryEntry | undefined = entry;
        const seen = new Set<string>();
        while (current && !seen.has(current.sysmlName)) {
            if (current[property] !== undefined) return current[property];
            seen.add(current.sysmlName);
            const superName: string | undefined = current.superType;
            // Supertypes are keyed by camelCase name like every other entry.
            current = superName
                ? this.relTypes.get(pascalToCamelCase(superName))
                : undefined;
        }
        return undefined;
    }

    /** Register a relationship type manually (for testing or config fallback) */
    register(entry: RelationshipRegistryEntry): void {
        this.relTypes.set(entry.name, entry);
    }

    /**
     * Populate the registry from a stage 1 handoff (`apiRelationshipEntries`):
     * the `connection def` and `allocation def` declarations, then the
     * language-native relations.
     */
    populateFromApi(
        api: ApiModel,
        fileOf: (element: ApiElement) => string,
        include?: (namespace: ApiElement) => boolean,
        role: 'library' | 'project' = 'library',
    ): void {
        for (const entry of apiRelationshipEntries(api, fileOf, include, role)) this.relTypes.set(entry.name, entry);
        this.registerLanguageNatives();
        for (const [relation, direction] of apiWorkspaceMembership(api)) this.membership.set(relation, direction);
    }

    /**
     * Record the three relations SysML v2 spells with a keyword.
     *
     * The registry otherwise derives everything from `connection def`s, and
     * `satisfy` / `verify` / `allocate` are usages — there is no definition to
     * walk, so nothing would report them. That is not a cosmetic gap: the
     * writer decides how to serialize a relation from its registry entry, and
     * an entry that looks like every other connection def gets written as
     * `connection : SatisfiedBy connect …` even when the source said `satisfy`.
     *
     * While the ontology still declares `SatisfiedBy` / `VerifiedBy` /
     * `AllocatedTo` the derived entry is kept and only stamped with its
     * keyword — the ends, layer, and doc comment it carries are real ontology
     * facts and are better than anything invented here. When those definitions
     * are deleted the synthetic entry stands on its own, so the relation does
     * not vanish from the registry along with its retired spelling.
     */
    private registerLanguageNatives(): void {
        for (const [name, native] of Object.entries(LANGUAGE_NATIVE_RELATIONS)) {
            const existing = this.relTypes.get(name);
            if (existing) {
                existing.nativeKeyword = native.keyword;
                existing.isTrace ??= native.isTrace;
                continue;
            }
            this.relTypes.set(name, {
                sysmlName: native.sysmlName,
                name,
                label: native.label ?? native.sysmlName,
                layer: native.layer,
                description: native.description,
                nativeKeyword: native.keyword,
                isTrace: native.isTrace,
                ends: native.ends,
            });
        }
    }
}
