// ─── View Deriver ────────────────────────────────────────────────────────────
//
// Derives ViewpointDTO / DiagramDTO entries from views modelled in SysML.
//
// A product model can declare views as part usages of the ontology view kinds
// (DiagramView, DocumentView, and their specializations). Each view carries:
//   - `part viewpointDefinition :>> <ontologyViewpoint>;`  → grouping viewpoint
//   - `part selectionQuery { attribute includeElementKinds = {...}; ... }`
//     → captured by the builder as `selectionQuery.*` prefixed attributes
//
// This module projects those elements into the same DTO shapes the web app
// already consumes for config-defined viewpoints, so SysML-modelled views
// appear in the Diagrams browser with an auto-populated element selection.
// ─────────────────────────────────────────────────────────────────────────────

import { categoryViewpointId, viewpointCategory, type ViewpointCategoryDTO } from './viewpoint-identity.js';
import type { MemoModel, MemoElement, ViewpointDTO, DiagramDTO, MatrixAxisDTO, MatrixDefinitionDTO, MatrixGroupDTO } from './semantic.js';
import type { KindRegistry } from './kind-registry.js';
import { resolveViewKind, VIEW_KIND_SHORT_ID_PREFIX, type ViewKind } from './view-kinds.js';
import { assignSequentialShortIds } from './short-id.js';

/** Kinds whose instances are treated as model-defined views. */
function isViewElement(el: MemoElement, kindRegistry?: KindRegistry): boolean {
    if (el.kind === 'Viewpoint' || el.kind === 'ViewSelectionQuery' || el.kind === 'ViewInclusionRule') return false;
    if (!el.kind.endsWith('View')) return false;
    // Views are declared in the viewpoints group of the ontology; when the
    // registry knows the kind, require that so product kinds named *View
    // (unrelated to the view mechanism) are not swept in.
    const entry = kindRegistry?.getKind(el.kind);
    if (entry && entry.layer !== 'unknown') return entry.layer === 'viewpoints';
    return true;
}

/** A view in a path-derived package with a `samples` segment, surfaced under Model Viewpoint > Samples. */
function isRendererSampleView(el: MemoElement): boolean {
    return el.package
        ? el.package.split('::').some(segment => /(?:^|_)samples(?:_|$)/.test(segment))
        : false;
}

/**
 * The id a view routes by and a saved layout keys on. It uses the view's SHORT name, not its qualified
 * path, because it is user-facing: the path would put the whole package chain in a URL.
 */
function diagramIdOf(el: MemoElement): string {
    return isRendererSampleView(el)
        ? `diag-sample-${el.shortName ?? el.id}`
        : el.attributes['providedId'] || el.attributes['id'] || el.shortName || el.id;
}

/**
 * One of the 8 spec view kinds: an explicit `viewKind` declaration wins, else the legacy diagramType key
 * maps; document-backed views (no diagramType) become browser. A view usage inherits the values its
 * `view def` binds, and its own values win where it declares any.
 */
function viewKindOf(el: MemoElement, kindRegistry?: KindRegistry): ViewKind {
    const inherited = kindRegistry?.getViewDefaults(el.kind) ?? {};
    return resolveViewKind(el.attributes['viewKind'] || inherited['viewKind'], el.attributes['diagramType']);
}

/**
 * Number the views within their standard SysML view-kind family (GEN-1, ACT-1, STM-1), rather than the
 * generic MemoDiagramView element family, and set `viewShortId` on each.
 *
 * Monotonic, as an element's short id is: a view keeps the number `prior` records for it and a new view
 * takes the next one above any handed out in its family. A new view comes in by the id it routes by.
 *
 * `prior` is the numbers, from `priorViewShortIds`, and not the registry: this module also runs in the
 * browser, and the registry's module reads files.
 */
export function assignViewShortIds(
    elements: Iterable<MemoElement>,
    kindRegistry: KindRegistry | undefined,
    prior: ReadonlyMap<string, string>,
): void {
    const viewsByPrefix = new Map<string, MemoElement[]>();
    for (const el of elements) {
        if (!isViewElement(el, kindRegistry)) continue;
        const prefix = VIEW_KIND_SHORT_ID_PREFIX[viewKindOf(el, kindRegistry)] ?? 'BRW';
        viewsByPrefix.set(prefix, [...(viewsByPrefix.get(prefix) ?? []), el]);
    }
    for (const [prefix, views] of viewsByPrefix) {
        const byId = new Map(views.map(view => [view.id, view]));
        const numbers = assignSequentialShortIds(prefix, [...byId.keys()], prior, id => diagramIdOf(byId.get(id)!));
        for (const [id, viewShortId] of numbers) byId.get(id)!.viewShortId = viewShortId;
    }
}

/** Expand a set of kind names with all transitive specializations. */
function expandKinds(kinds: Iterable<string>, kindRegistry?: KindRegistry): Set<string> {
    const expanded = new Set<string>();
    const queue = [...kinds];
    while (queue.length > 0) {
        const k = queue.pop()!;
        if (expanded.has(k)) continue;
        expanded.add(k);
        const entry = kindRegistry?.getKind(k);
        for (const sub of entry?.derivedBy ?? []) queue.push(sub);
    }
    return expanded;
}

function splitList(raw: string | undefined): string[] {
    if (!raw) return [];
    return raw.split(',').map(s => s.trim()).filter(Boolean);
}

/**
 * Push `ownerId`'s owned elements onto `out`; `deep` recurses through the
 * whole subtree. Containment is split across two fields depending on
 * construct — `owner` for nested ports and parts (`extractDefinitionPorts`,
 * `extractNestedParts`), `parentAction` for nested actions
 * (`extractActionUsage`) — so both are checked here or `expose foo::**` would
 * silently drop an entire construct family from the selection.
 */
function collectOwned(ownerId: string, deep: boolean, model: MemoModel, out: string[]): void {
    for (const el of model.elements.values()) {
        if (el.owner !== ownerId && el.parentAction !== ownerId) continue;
        out.push(el.id);
        if (deep) collectOwned(el.id, true, model, out);
    }
}

/**
 * Resolve one native `expose <path>;` member to the element ids it names.
 *
 * `ExposePath` has two shapes (`memo-sysml.langium`'s `ExposePath`):
 *   - a package-qualified name, optionally suffixed `::*` (direct members) or
 *     `::**` (members of the package and any nested package) — the form used
 *     to expose a whole model, e.g. `expose myExample::**;`
 *   - a dotted element reference, optionally suffixed the same way, walking
 *     owned children the way `bind`/`flow` endpoints do — the form used to
 *     expose one part and (with a suffix) its owned ports/nested parts, e.g.
 *     `expose coffeeMachine::**;`
 * No suffix names exactly the one element or the one package member itself
 * (a bare package name with no suffix selects nothing, since a package is not
 * an element).
 */
function resolveExposePath(path: string, model: MemoModel, fromPackage?: string): string[] {
    const suffixMatch = path.match(/::(\*\*|\*)$/);
    const suffix = suffixMatch?.[1] as '*' | '**' | undefined;
    const base = suffixMatch ? path.slice(0, -suffixMatch[0].length) : path;

    const pkg = model.packages.find(p => p.qualifiedName === base);
    if (pkg) {
        if (!suffix) return [];
        const ids: string[] = [];
        for (const el of model.elements.values()) {
            if (el.package === base || (suffix === '**' && el.package?.startsWith(`${base}::`))) {
                ids.push(el.id);
            }
        }
        return ids;
    }

    // The whole path may BE an element's qualified id — `expose
    // someViews::clinician;`, which is how a view says which of several
    // same-named elements it means. Tried first, because splitting it would
    // start the walk at a package name and find nothing.
    const whole = model.elements.lookup(base, { packageName: fromPackage });

    // Otherwise `::` and `.` are the same walk — a qualified name and a
    // feature path both descend the owner chain — so the path is resolved
    // segment by segment against the index rather than by a global search per
    // segment that then checks the owner it found.
    const segments = base.split(/::|\./).filter(Boolean);
    if (segments.length === 0) return [];
    let element = whole ?? model.elements.lookup(segments[0], { packageName: fromPackage });
    if (!element) return [];
    let i = whole ? segments.length : 1;
    while (i < segments.length) {
        const child = model.elements.get(`${element.id}::${segments[i]}`);
        if (!child) break;
        element = child;
        i++;
    }
    const id = element.id;

    // A SysML v2 compiler rejects a bare `expose SomeDefinition;` (it expects
    // a feature and finds a definition) because a definition is not
    // itself a feature, only its members are. `X::**`/`X::*` on a definition
    // is legal, and it means exactly that: the definition's owned features,
    // never the definition itself. A usage, by contrast, IS a feature, so it
    // belongs in its own exposed set the same way `coffeeMachine::**`
    // includes `coffeeMachine`.
    const ids: string[] = !element.kind.endsWith('Definition') ? [id] : [];
    if (suffix) collectOwned(id, suffix === '**', model, ids);
    return ids;
}

/**
 * Resolve every `expose` path declared on a view to the element ids it
 * selects. A view exposing its own enclosing package (`expose
 * myPackage::*;`, e.g. a document view scoping to "everything declared
 * alongside me") would otherwise select the view element itself — excluded
 * here the same way the kind/layer selection above excludes it.
 */
export function resolveExposeIds(view: MemoElement, model: MemoModel): string[] {
    const ids = new Set<string>();
    splitList(view.attributes['expose']).forEach((path, index) => {
        const filter = view.attributes[`exposeFilter.${index}`];
        for (const id of resolveExposePath(path, model, view.package)) {
            if (id === view.id) continue;
            if (filter && !matchesMetaclass(model.elements.get(id), filter)) continue;
            ids.add(id);
        }
    });
    // `perform a;` is a PerformActionUsage the scenario owns (SysML-textual-bnf.kebnf:948),
    // so `expose` reaches it. The builder records it as a `performs` edge rather than an
    // element, so the action it stands for is added here, or the exposed usage vanishes.
    // A step that subsets the action (`action s :> fnX;`) is already an element, so fnX is not added.
    const stepped = new Set(model.relationships
        .filter(r => r.type === 'subsets' && ids.has(r.sourceId)).map(r => r.targetId));
    // Only within the same layer: an operational step that performs a system function must not pull
    // the function into an operational view, which stays a black box.
    const performed = new Set(model.relationships
        .filter(r => r.type === 'performs' && ids.has(r.sourceId) && !stepped.has(r.targetId)
            && model.elements.get(r.sourceId)?.construct === 'action'
            && model.elements.get(r.targetId)?.layer === model.elements.get(r.sourceId)?.layer)
        .map(r => r.targetId));
    for (const id of performed) if (model.elements.has(id)) ids.add(id);
    return [...ids];
}

/**
 * Whether an element is classified by a SysML metaclass, as a filter condition
 * `[@SysML::PortUsage]` asks. The metaclass names a construct and says whether
 * it is the usage or the definition: `PortUsage` is a port that is not a
 * definition, `PartDefinition` a part that is. A bare construct name (`Port`)
 * admits both.
 */
function matchesMetaclass(element: MemoElement | undefined, metaclass: string): boolean {
    if (!element) return false;
    const name = metaclass.split('::').pop()!.trim();
    const match = name.match(/^(.*?)(Usage|Definition)?$/)!;
    const construct = match[1].replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
    if (element.construct !== construct) return false;
    if (match[2] === 'Usage') return !element.isDefinition;
    if (match[2] === 'Definition') return !!element.isDefinition;
    return true;
}

/**
 * Resolve the element ids a view selects.
 *
 * Membership comes from two declared sources, both owned by the model:
 *   1. `selectionQuery.includeElementKinds` (specializations included); when no
 *      kinds are given, `includeLayers` selects whole layers instead
 *   2. native `expose` members (see `resolveExposeIds`) — the sole source of
 *      explicit per-element membership since R10-S4 retired `IncludedIn`
 */
/**
 * The element a view is the view OF.
 *
 * A wildcard `expose <pkg>::*` is scope — it says what MAY be drawn. A
 * specifically named one is the subject. `includeElementIds` is the fallback,
 * matched on providedId as well as id.
 */
function viewSubjectId(view: MemoElement, model: MemoModel): string | undefined {
    const find = (reference: string): string | undefined => {
        const trimmed = reference.trim();
        if (!trimmed) return undefined;
        const found = model.elements.lookup(trimmed) ?? model.elements.lookup(view.package
            ? `${view.package}::${trimmed}` : trimmed);
        if (found) return found.id;
        const short = trimmed.split('::').pop()!.trim();
        for (const element of model.elements.values()) {
            if (element.name === short || element.attributes.providedId === short) return element.id;
        }
        return undefined;
    };
    for (const entry of (view.attributes['expose'] ?? '').split(',')) {
        if (entry.trim().endsWith('::*')) continue;
        const found = find(entry);
        if (found) return found;
    }
    for (const entry of (view.attributes['selectionQuery.includeElementIds'] ?? '').split(',')) {
        const found = find(entry);
        if (found) return found;
    }
    return undefined;
}

/** Composition, in the same set the explorer and the diagram templates use. */
const COMPOSITION_TYPES = new Set(['composedOf', 'composes', 'decomposedBy', 'aggregation']);

/**
 * Grow a selection along composition, `depth` levels down.
 *
 * A view that says `attribute depth = 2` is saying "the subject and two levels
 * of what it is made of". That was never read, so authors listed every id by
 * hand instead — and an L1 function view listed the root and eight
 * grandchildren while omitting the level between them, leaving a diagram whose
 * elements shared no composition edge at all.
 *
 * Depth is measured FROM THE SUBJECT, not from everything already selected.
 * Growing two levels below every listed element compounds: it took that same
 * view from 11 elements to 147, and the IMS software decomposition from 138 to
 * 498, because each element already deep in the tree started its own two-level
 * expansion. A view is a view OF something, and its depth is depth beneath
 * that thing.
 *
 * A usage inherits its definition's parts, because SysML declares composition
 * on the definition: `sysDeliverIrrigation` has no parts of its own, and the
 * twelve it is made of hang off `DeliverIrrigation`. Walking usages alone stops
 * one level in, which is the same hop the block diagram makes to draw the tree.
 */
function expandByDepth(
    ids: Set<string>,
    model: MemoModel,
    depth: number,
    from: readonly string[],
): void {
    if (depth <= 0 || from.length === 0) return;
    const definitions = new Map<string, MemoElement>();
    for (const element of model.elements.values()) {
        if (!element.isDefinition) continue;
        definitions.set(element.id, element);
        if (!definitions.has(element.name)) definitions.set(element.name, element);
    }
    const childrenOf = new Map<string, string[]>();
    for (const relationship of model.relationships) {
        if (!COMPOSITION_TYPES.has(relationship.type)) continue;
        const list = childrenOf.get(relationship.sourceId);
        if (list) list.push(relationship.targetId);
        else childrenOf.set(relationship.sourceId, [relationship.targetId]);
    }
    const partsOf = (id: string): string[] => {
        const own = childrenOf.get(id);
        if (own?.length) return own;
        const element = model.elements.get(id);
        if (!element || element.isDefinition) return [];
        const typeName = (element.attributes.usageType ?? element.attributes.actionType ?? '')
            .split('::').pop()?.trim();
        const definition = typeName ? definitions.get(typeName) : undefined;
        return definition ? childrenOf.get(definition.id) ?? [] : [];
    };

    let frontier = [...from];
    for (let level = 0; level < depth && frontier.length > 0; level++) {
        const next: string[] = [];
        for (const id of frontier) {
            for (const child of partsOf(id)) {
                if (!model.elements.has(child) || ids.has(child)) continue;
                ids.add(child);
                next.push(child);
            }
        }
        frontier = next;
    }
}

export function resolveViewElementIds(
    view: MemoElement,
    model: MemoModel,
    kindRegistry?: KindRegistry
): string[] {
    const kindList = splitList(view.attributes['selectionQuery.includeElementKinds']);
    const explicitIdList = splitList(view.attributes['selectionQuery.includeElementIds']);
    const layerList = splitList(view.attributes['selectionQuery.includeLayers']);

    const kinds = expandKinds(kindList, kindRegistry);
    const layers = new Set(layerList);

    const ids = new Set<string>();
    // Authored views may offer kinds in their palette without drawing every matching element.
    if (view.attributes.autoPopulate !== 'false' && (kindList.length > 0 || layerList.length > 0)) {
        for (const el of model.elements.values()) {
            if (el.id === view.id) continue;
            if (kinds.size > 0 && !kinds.has(el.kind)) continue;
            if (kinds.size === 0 && layers.size > 0 && !layers.has(el.layer)) continue;
            ids.add(el.id);
        }
    }
    for (const reference of explicitIdList) {
        const direct = model.elements.lookup(reference, { packageName: view.package });
        if (direct) { ids.add(direct.id); continue; }
        const authored = [...model.elements.values()].find(
            element => (element.attributes.providedId || element.attributes.id) === reference);
        if (authored) ids.add(authored.id);
    }
    for (const id of resolveExposeIds(view, model)) ids.add(id);

    // `depth` grows the selection along composition rather than making every
    // author list a subtree by hand — and get it wrong.
    const declaredDepth = Number.parseInt(view.attributes['depth'] ?? '', 10);
    if (Number.isFinite(declaredDepth) && declaredDepth > 0) {
        const subject = viewSubjectId(view, model);
        if (subject) expandByDepth(ids, model, declaredDepth, [subject]);
    }
    return [...ids];
}

/** The name a viewpoint reference ends in: `vpSoS.vpPump` and `pkg::vpPump` are both `vpPump`. */
const nameOfRef = (ref: string): string => {
    const tail = ref.slice(ref.lastIndexOf('.') + 1);
    return tail.includes('::') ? tail.slice(tail.lastIndexOf('::') + 2) : tail;
};

const withCategory = (category: ViewpointCategoryDTO | undefined) => category ? { category } : {};

/** One authored viewpoint, resolved from the element that declares it. */
interface ResolvedViewpoint {
    id: string;
    label: string;
    ref: string;
    group?: string;
    /** Its category (viewpoint-identity.ts), its own or its parent's. */
    category?: ViewpointCategoryDTO;
    explorerLane?: string;
    explorerOrder?: number;
    parentId?: string;
    /** The element that declares it, when a document does; the address a delete is made at. */
    elementId?: string;
    /** False for a viewpoint a library declares: read-only, so it cannot be deleted from here. */
    writable?: boolean;
    stakeholders: string[];
}

/**
 * The DTO id of a viewpoint: its authored id, else the reference that names it.
 *
 * The fallback is deliberately NOT the element's qualified id. A viewpoint id
 * is user-facing — it routes, it is written in a view's binding — so an
 * undeclared one falls back to the short name the source wrote.
 */
function viewpointId(authored: MemoElement | undefined, ref: string): string {
    return authored?.displayId && authored.construct === 'viewpoint' && authored.attributes['idCode'] ? authored.displayId
        : authored?.attributes['providedId']
        || authored?.attributes['id']
        || authored?.shortName
        || ref;
}

/**
 * Read one viewpoint element as a resolved viewpoint.
 *
 * `authored` is absent for a viewpoint no document declares — a view may bind
 * to a reference that resolves nowhere — and the reference then stands in for
 * every field the element would have carried.
 */
/**
 * The stakeholders a viewpoint is written for, by usage name
 * (`safetyEngineer`). A project's own viewpoint states them as an element; a
 * library viewpoint is not a project element, so its are the registry's.
 */
function viewpointStakeholders(
    authored: MemoElement | undefined, ref: string, kindRegistry?: KindRegistry,
): string[] {
    const leaf = (name: string) => name.split(/::|\./).pop() ?? name;
    const names = authored
        ? splitList(authored.attributes['memoStakeholders'])
        : kindRegistry?.getViewpointStakeholders(leaf(ref)) ?? [];
    return [...new Set(names.map(leaf))];
}

/** A resolved viewpoint as the list carries it, before any view adds what it shows. */
function viewpointEntry(resolved: ResolvedViewpoint): ViewpointDTO {
    return {
        id: resolved.id,
        name: nameOfRef(resolved.ref),
        label: resolved.label,
        group: resolved.group,
        ...withCategory(resolved.category),
        explorerLane: resolved.explorerLane,
        explorerOrder: resolved.explorerOrder,
        ...(resolved.parentId ? { parentId: resolved.parentId } : {}),
        ...(resolved.elementId ? { elementId: resolved.elementId, writable: resolved.writable } : {}),
        stakeholders: resolved.stakeholders,
        visibleKinds: [],
        visibleRelationships: [],
        visibleLayers: [],
    };
}

function readViewpoint(
    authored: MemoElement | undefined, ref: string, model: MemoModel, kindRegistry?: KindRegistry,
): ResolvedViewpoint {
    // Nesting is ownership: `viewpoint vpSoS { viewpoint vpPump; }` puts the
    // system-of-systems viewpoint in the child's `owner`. Only a viewpoint can
    // be a viewpoint's parent — a viewpoint declared inside anything else is
    // still a root of the viewpoint tree.
    const owner = authored?.owner ? model.elements.get(authored.owner) : undefined;
    const parent = owner?.construct === 'viewpoint' ? owner : undefined;
    return {
        id: viewpointId(authored, ref),
        // Its `@MemoIdentity` label when it states one, else its declared name: the element's name.
        label: authored?.name || nameOfRef(ref),
        group: authored?.attributes['group'],
        ...(authored ? withCategory(viewpointCategory(authored, model.elements)) : {}),
        // The viewpoint's own `includedLayers`, as authored. Distinct from
        // the DTO's `visibleLayers`, which is accumulated from the views
        // that bind to it — a viewpoint states which layers it frames even
        // before any view exists.
        explorerLane: authored?.attributes['explorerLane'],
        explorerOrder: Number.isFinite(Number(authored?.attributes['explorerOrder']))
            ? Number(authored?.attributes['explorerOrder'])
            : undefined,
        ...(parent ? { parentId: viewpointId(parent, parent.id) } : {}),
        ...(authored ? { elementId: authored.id, writable: authored.provenance?.declaration.writable !== false } : {}),
        stakeholders: viewpointStakeholders(authored, ref, kindRegistry),
        ref,
    };
}

/** Resolve the authored ISO 42010 viewpoint usage referenced by a view. */
function resolveViewpoints(
    view: MemoElement,
    model: MemoModel,
    kindRegistry?: KindRegistry,
): ResolvedViewpoint[] {
    // `viewpointDefinition` is the canonical property declared by MemoView.
    // Keep the former `viewpoint` spelling as a compatibility fallback for
    // projects authored before the ontology adopted the ISO 42010 vocabulary.
    const raw = view.attributes['viewpointDefinition'] || view.attributes['viewpoint'];
    if (!raw) return [];

    // A viewpoint nested in another is bound by its path (`vpSoS.vpPump`): the
    // compiler writes a chain, and the element is the one its last step names.
    const resolve = (ref: string) =>
        model.elements.lookup(ref) ?? (ref.includes('.') ? model.elements.lookup(ref.slice(ref.lastIndexOf('.') + 1)) : undefined);
    return splitList(raw).map(ref => readViewpoint(resolve(ref), ref, model, kindRegistry));
}

/** Scenario links are authored on the view; they are never inferred from content. */
function resolveScenarioIds(view: MemoElement, model: MemoModel): string[] {
    return splitList(view.attributes['scenario'])
        .map(reference => model.elements.lookup(reference)?.id ?? reference);
}

export interface DerivedViews {
    viewpoints: ViewpointDTO[];
    diagrams: DiagramDTO[];
}

/** The last segment of an enum value, however qualified it was written. */
const enumMember = (raw: string | undefined): string | undefined =>
    raw ? raw.split('::').pop()!.trim() || undefined : undefined;

/**
 * What a matrix view declares, read from the attributes the builder flattened
 * off its `part :>> rowAxis { … }` redefinitions (`rowAxis.query`, `axis.includeElementIds`)
 * and its own attributes. Absent when the view declares none of them, so every
 * other view keeps a DTO without a `matrix`.
 */
export function readMatrixDefinition(attributes: Record<string, string>, groups: MatrixGroupDTO[] = []): MatrixDefinitionDTO | undefined {
    const axis = (name: string): MatrixAxisDTO | undefined => {
        const query = attributes[`${name}.query`]?.trim();
        const elementIds = splitList(attributes[`${name}.includeElementIds`]);
        if (!query && elementIds.length === 0) return undefined;
        return { ...(query ? { query } : {}), ...(elementIds.length > 0 ? { elementIds } : {}) };
    };
    const list = (name: string) => { const values = splitList(attributes[name]); return values.length > 0 ? values : undefined; };
    const definition: MatrixDefinitionDTO = {
        system: attributes['system']?.trim() || undefined,
        rowAxis: axis('rowAxis'), columnAxis: axis('columnAxis'), axis: axis('axis'),
        linkTypes: list('linkTypes'), dependencyTypes: list('dependencyTypes'), containmentTypes: list('containmentTypes'),
        symmetric: attributes['symmetric'] === undefined ? undefined : attributes['symmetric'] === 'true',
        ordering: enumMember(attributes['ordering']) as MatrixDefinitionDTO['ordering'],
        criticalElements: axis('criticalElements'),
        groups: groups.length > 0 ? groups : undefined,
    };
    const declared = Object.fromEntries(Object.entries(definition).filter(([, value]) => value !== undefined));
    return Object.keys(declared).length > 0 ? declared as MatrixDefinitionDTO : undefined;
}

/**
 * Derive viewpoint and diagram DTOs from view elements modelled in SysML.
 * Views are grouped by their `viewpointDefinition` binding. The binding and
 * the authored `id`/`title` attributes come from the ontology's ISO 42010
 * viewpoint usage; they are not inferred from filenames or display names.
 */
export function deriveModelViews(model: MemoModel, kindRegistry?: KindRegistry): DerivedViews {
    const viewpointsById = new Map<string, ViewpointDTO>();
    const diagrams: DiagramDTO[] = [];

    // A matrix view's named groups are typed parts it contains, each with its own
    // attributes; one pass collects them by owner.
    const groupsByView = new Map<string, MatrixGroupDTO[]>();
    for (const child of model.elements.values()) {
        if (!child.owner || !child.attributes['groupName']) continue;
        groupsByView.set(child.owner, [...(groupsByView.get(child.owner) ?? []), {
            name: child.attributes['groupName'],
            groupedBy: (enumMember(child.attributes['groupedBy']) ?? 'owningPackage') as MatrixGroupDTO['groupedBy'],
            ...(child.attributes['expression'] ? { expression: child.attributes['expression'] } : {}),
        }]);
    }

    for (const el of model.elements.values()) {
        if (!isViewElement(el, kindRegistry)) continue;

        // Explicit renderer samples live in path-derived packages containing
        // a `samples` segment and are surfaced under Model Viewpoint > Samples.
        const isRendererSample = isRendererSampleView(el);

        const authoredViewpoints = resolveViewpoints(el, model, kindRegistry);
        // A renderer sample without a binding remains in Model > Samples, but
        // an authored ISO 42010 binding is always authoritative. In
        // particular, a real project may legitimately contain `samples` in
        // its package name and still organize its views by viewpoint.
        const usesRendererSampleFallback = isRendererSample && authoredViewpoints.length === 0;
        // A view with no viewpoint binding is genuinely unassigned. Do not
        // misclassify it as a "Document View" merely because its binding was
        // absent or could not be resolved.
        const vpIds = usesRendererSampleFallback
            ? ['__model']
            : authoredViewpoints.length > 0
                ? authoredViewpoints.map(vp => vp.id)
                : ['__unassigned'];
        const vpId = vpIds[0];
        for (const authoredViewpoint of authoredViewpoints.length > 0
            ? authoredViewpoints
            : [{ id: '__unassigned', label: 'Unassigned Views', ref: '__unassigned', stakeholders: [] }]) {
            if (!usesRendererSampleFallback && !viewpointsById.has(authoredViewpoint.id)) {
                viewpointsById.set(authoredViewpoint.id, viewpointEntry(authoredViewpoint));
            }
        }
        const vps = vpIds.map(id => viewpointsById.get(id)).filter((vp): vp is ViewpointDTO => Boolean(vp));

        const queryKinds = splitList(el.attributes['selectionQuery.includeElementKinds']);
        // Carried in the spelling SOURCE used — `Composes` for a MEMO
        // `connection def`, `flow`/`bind` for a native keyword — because this
        // list is a declaration, and a viewpoint that says "Composes" should
        // read back as "Composes". A `MemoRelationship.type` is lowerCamelCase,
        // so any consumer that MATCHES against the model must normalize first
        // with `toModelType` / `toModelTypeSet` from `model/naming.ts`. Do not
        // normalize here: it would lowercase what the UI displays.
        const queryRels = splitList(el.attributes['selectionQuery.includeRelationshipKinds']);
        for (const vp of vps) {
            // Palette/filter eligibility follows the ontology specialization
            // closure, so a user FirmwareComponent specializing
            // SoftwareComponent is recognized automatically.
            for (const k of expandKinds(queryKinds, kindRegistry)) {
                if (!vp.visibleKinds.includes(k)) vp.visibleKinds.push(k);
            }
            for (const l of splitList(el.attributes['selectionQuery.includeLayers'])) {
                if (!vp.visibleLayers.includes(l)) vp.visibleLayers.push(l);
            }
            for (const r of queryRels) {
                if (!vp.visibleRelationships.includes(r)) vp.visibleRelationships.push(r);
            }
        }

        // A view usage inherits the attribute values its `view def` binds, and
        // a binding feature value cannot be restated on the usage, so the definition is the
        // only place they can live. The usage's own values still win where it
        // declares any.
        const inherited = kindRegistry?.getViewDefaults(el.kind) ?? {};
        const attr = (name: string): string | undefined => el.attributes[name] || inherited[name];

        // Presentation hints declared on the view — the renderer stays dumb and
        // just honors them
        const properties: Record<string, string> = {};
        // The view's own display declarations travel with it. They used to live
        // only in the layout companion, which meant a view could not state what
        // it shows — only where its boxes had been dragged to.
        for (const hint of [
            'layoutHint', 'styleHint', 'presentationKind',
            'portDisplay', 'connectionDisplay', 'showPortText', 'showConnectionText',
            'flowAnimation', 'rendererProfile',
        ] as const) {
            const value = attr(hint);
            if (value) properties[hint] = value;
        }

        const viewKind = viewKindOf(el, kindRegistry);
        const groups = groupsByView.get(el.id) ?? [];
        const matrix = readMatrixDefinition(el.attributes, groups);

        diagrams.push({
            id: diagramIdOf(el),
            ...(el.viewShortId ? { shortId: el.viewShortId } : {}),
            // The view's own declaration, for mutations that address elements
            // rather than authored ids.
            elementId: el.id,
            // `name` remains the user-facing title in the transport DTO; the
            // stable authored ID above owns routing and persistence.
            name: el.name,
            diagramType: el.attributes['diagramType'] || 'bdd',
            viewKind,
            viewpointId: vpId,
            viewpointIds: vpIds,
            group: el.attributes['group'],
            ...(resolveScenarioIds(el, model).length > 0 ? { scenarioIds: resolveScenarioIds(el, model) } : {}),
            auto: true,
            description: el.attributes['shortDescription'] || el.doc,
            ...(Object.keys(properties).length > 0 ? { properties } : {}),
            elementIds: resolveViewElementIds(el, model, kindRegistry),
            relationshipTypes: queryRels,
            // This view's own admitted kinds, not the viewpoint's. A viewpoint
            // accumulates the kinds of every view under it, so an IBD sharing the
            // logical viewpoint with a state-machine view would otherwise offer
            // StateMachine and Transition as shapes to draw on an IBD.
            ...(queryKinds.length > 0
                ? { elementKinds: [...expandKinds(queryKinds, kindRegistry)] }
                : {}),
            viewDefinition: el.kind,
            ...(matrix ? { matrix } : {}),
            sourceFile: el.file,
            package: el.package,
        });
    }

    // A nesting viewpoint need not be bound by any view of its own: the
    // system-of-systems viewpoint frames the constituent viewpoints and leaves
    // the drawing to them. Only views put viewpoints in the map above, so walk
    // each parent chain and add the ancestors, or a nested viewpoint would name
    // a parent the consumer cannot find and would render as a root.
    for (const vp of [...viewpointsById.values()]) {
        let parentId = vp.parentId;
        while (parentId && !viewpointsById.has(parentId)) {
            const element = [...model.elements.values()].find(
                candidate => candidate.construct === 'viewpoint' && viewpointId(candidate, candidate.id) === parentId,
            );
            if (!element) break;
            const resolved = readViewpoint(element, element.id, model);
            viewpointsById.set(resolved.id, viewpointEntry(resolved));
            parentId = resolved.parentId;
        }
    }

    // A viewpoint in a category is listed whether or not a view binds to it yet: its id is the
    // category's, its dashboard is reachable, and the category's section on the Home names it.
    for (const element of model.elements.values()) {
        if (element.construct !== 'viewpoint' || !categoryViewpointId(element, model.elements)) continue;
        const resolved = readViewpoint(element, element.id, model);
        if (!viewpointsById.has(resolved.id)) viewpointsById.set(resolved.id, viewpointEntry(resolved));
    }

    return { viewpoints: [...viewpointsById.values()], diagrams };
}

/** Every role some viewpoint is written for, in name order: the stakeholders the viewpoints bind. */
export function viewpointRoles(viewpoints: readonly ViewpointDTO[]): string[] {
    return [...new Set(viewpoints.flatMap(viewpoint => viewpoint.stakeholders ?? []))].sort();
}

/**
 * The viewpoints written for a role: those whose `stakeholders` name it, and
 * no others. A viewpoint that names no stakeholder is written for nobody in
 * particular, so it is not one of a role's; a consumer filtering a list by role
 * decides for itself whether to keep those visible.
 */
export function viewpointsForRole(
    viewpoints: readonly ViewpointDTO[], role: string,
    /** A method's role views (plan O12): for a role one names, they are what it sees instead. */
    roleViews: readonly RoleViewDTO[] = [],
): ViewpointDTO[] {
    const override = roleViews.filter(view => view.stakeholder === role);
    if (override.length > 0) {
        // A later role view for the same stakeholder replaces an earlier one: the last one wins.
        const named = new Set(override[override.length - 1].viewpoints);
        return viewpoints.filter(viewpoint => (viewpoint.name !== undefined && named.has(viewpoint.name)) || named.has(viewpoint.id));
    }
    return viewpoints.filter(viewpoint => viewpoint.stakeholders?.includes(role));
}

/** What a methodology says a role works with: a stakeholder usage name and the viewpoints it names. */
export interface RoleViewDTO {
    stakeholder: string;
    viewpoints: string[];
}
