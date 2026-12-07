import { describe, expect, it } from 'vitest';
import { ApiModel, type ApiElement, type Stage1Output } from '../stage2/api-model.js';
import { KindRegistry } from '../model/kind-registry.js';
import { LANGUAGE_NATIVE_RELATIONS, RelationshipRegistry } from '../model/relationship-registry.js';
import { apiOntologyRegistries, handoffRegistries } from '../stage2/registries-from-api.js';

// A library document of the ontology and a project document, as a stage 1
// compiler's API JSON states them. The library declares kinds and a
// relationship type; the project declares a kind of its own, which the
// ontology registries leave to `withProjectExtensions`.
const ref = (id: string) => ({ '@id': id });
const elements: ApiElement[] = [];
const index: NonNullable<Stage1Output['index']> = {};

function add(element: ApiElement, file: string, role: 'library' | 'project' | 'standard', qualifiedName?: string): ApiElement {
    if (role !== 'standard') elements.push(element);
    index[element['@id']] = { ...(role === 'standard' ? {} : { file }), role, ...(qualifiedName ? { qualifiedName } : {}) };
    return element;
}

/** `owner` owns `member` through a membership of the given metaclass. */
function own(owner: ApiElement, member: ApiElement, file: string, role: 'library' | 'project', metaclass = 'OwningMembership'): void {
    const membership = add({ '@type': metaclass, '@id': `${member['@id']}_om`, ownedRelatedElement: [ref(member['@id'])], memberElement: ref(member['@id']) }, file, role);
    (owner.ownedRelationship as unknown[] ?? (owner.ownedRelationship = [])).push(ref(membership['@id']));
    member.owningRelationship = ref(membership['@id']);
    membership.owningRelatedElement = ref(owner['@id']);
}

function relate(owner: ApiElement, metaclass: string, end: string, target: string, file: string, role: 'library' | 'project'): void {
    const id = `${owner['@id']}_${metaclass}_${target}`;
    add({ '@type': metaclass, '@id': id, [end]: ref(target) }, file, role);
    (owner.ownedRelationship as unknown[] ?? (owner.ownedRelationship = [])).push(ref(id));
}

function valued(owner: ApiElement, name: string, value: ApiElement, file: string, role: 'library' | 'project'): void {
    const attribute = add({ '@type': 'AttributeUsage', '@id': `${owner['@id']}__${name}`, declaredName: name }, file, role);
    own(owner, attribute, file, role, 'FeatureMembership');
    const expression = add({ ...value, '@id': `${attribute['@id']}_value` }, file, role);
    const featureValue = add({ '@type': 'FeatureValue', '@id': `${attribute['@id']}_fv`, ownedRelatedElement: [ref(expression['@id'])] }, file, role);
    attribute.ownedRelationship = [ref(featureValue['@id'])];
}

function bound(range: ApiElement, id: string, literal: ApiElement, file: string): void {
    own(range, add({ ...literal, '@id': id }, file, 'library'), file, 'library');
}

const lib = 'core/risk.sysml';
const prj = 'model/app.sysml';
// The standard library types the ontology specializes, known by name only.
add({ '@type': 'ConnectionDefinition', '@id': 'std-binary' }, '', 'standard', 'Connections::BinaryConnection');
add({ '@type': 'InterfaceDefinition', '@id': 'std-interface' }, '', 'standard', 'Interfaces::Interface');

const libRoot = add({ '@type': 'Namespace', '@id': 'lib-ns' }, lib, 'library');
const pkg = add({ '@type': 'LibraryPackage', '@id': 'memo_risk', declaredName: 'memo_risk' }, lib, 'library', 'memo_risk');
own(libRoot, pkg, lib, 'library');
const base = add({ '@type': 'PartDefinition', '@id': 'memo_risk__RiskItem', declaredName: 'RiskItem', isAbstract: true }, lib, 'library', 'memo_risk::RiskItem');
own(pkg, base, lib, 'library');
const hazard = add({ '@type': 'PartDefinition', '@id': 'memo_risk__Hazard', declaredName: 'Hazard' }, lib, 'library', 'memo_risk::Hazard');
own(pkg, hazard, lib, 'library');
relate(hazard, 'Subclassification', 'superclassifier', base['@id'], lib, 'library');
valued(hazard, 'severity', { '@type': 'LiteralString', '@id': '', value: 'high' }, lib, 'library');
const port = add({ '@type': 'InterfaceDefinition', '@id': 'memo_risk__Link', declaredName: 'Link' }, lib, 'library', 'memo_risk::Link');
own(pkg, port, lib, 'library');
relate(port, 'Subclassification', 'superclassifier', base['@id'], lib, 'library');
relate(port, 'Subclassification', 'superclassifier', 'std-interface', lib, 'library');
// An enumeration definition is a variation, abstract by the metamodel.
const level = add({ '@type': 'EnumerationDefinition', '@id': 'memo_risk__Level', declaredName: 'Level', isAbstract: true, isVariation: true }, lib, 'library', 'memo_risk::Level');
own(pkg, level, lib, 'library');

const mitigates = add({ '@type': 'ConnectionDefinition', '@id': 'memo_risk__Mitigates', declaredName: 'Mitigates' }, lib, 'library', 'memo_risk::Mitigates');
own(pkg, mitigates, lib, 'library');
relate(mitigates, 'Subclassification', 'superclassifier', 'std-binary', lib, 'library');
const doc = add({ '@type': 'Documentation', '@id': 'memo_risk__Mitigates_doc', body: 'A control mitigates\na hazard.' }, lib, 'library');
own(mitigates, doc, lib, 'library');
valued(mitigates, 'isReflexive', { '@type': 'LiteralBoolean', '@id': '', value: false }, lib, 'library');
for (const [name, type, bounds] of [
    ['control', base['@id'], [['LiteralInteger', 0], ['LiteralInteger', 1]]],
    ['hazard', hazard['@id'], [['LiteralInteger', 1], ['LiteralInfinity']]],
    ['exact', hazard['@id'], [['LiteralInteger', 3]]],
    ['any', hazard['@id'], [['LiteralInfinity']]],
] as [string, string, [string, number?][]][]) {
    const end = add({ '@type': 'ReferenceUsage', '@id': `memo_risk__Mitigates__${name}`, declaredName: name, isEnd: true }, lib, 'library');
    own(mitigates, end, lib, 'library', 'EndFeatureMembership');
    relate(end, 'FeatureTyping', 'type', type, lib, 'library');
    const range = add({ '@type': 'MultiplicityRange', '@id': `${end['@id']}_mult` }, lib, 'library');
    own(end, range, lib, 'library');
    bounds.forEach(([metaclass, value], i) => bound(range, `${range['@id']}_b${i}`, { '@type': metaclass, '@id': '', ...(value !== undefined ? { value } : {}) }, lib));
}

// A port definition that sends an item and names which one: `out item payload : Msg; ref item topic : Msg;`.
const msg = add({ '@type': 'ItemDefinition', '@id': 'memo_risk__Msg', declaredName: 'Msg' }, lib, 'library', 'memo_risk::Msg');
own(pkg, msg, lib, 'library');
const sender = add({ '@type': 'PortDefinition', '@id': 'memo_risk__Sender', declaredName: 'Sender' }, lib, 'library', 'memo_risk::Sender');
own(pkg, sender, lib, 'library');
for (const [name, extra] of [['payload', { direction: 'out', isComposite: true }], ['topic', {}]] as [string, Record<string, unknown>][]) {
    const item = add({ '@type': 'ItemUsage', '@id': `memo_risk__Sender__${name}`, declaredName: name, ...extra }, lib, 'library');
    own(sender, item, lib, 'library', 'FeatureMembership');
    relate(item, 'FeatureTyping', 'type', msg['@id'], lib, 'library');
}

const view = add({ '@type': 'ViewDefinition', '@id': 'memo_risk__RiskView', declaredName: 'RiskView' }, lib, 'library', 'memo_risk::RiskView');
own(pkg, view, lib, 'library');
valued(view, 'generationRule', { '@type': 'LiteralString', '@id': '', value: 'Include hazards.' }, lib, 'library');

// The project's own kind.
const prjRoot = add({ '@type': 'Namespace', '@id': 'prj-ns' }, prj, 'project');
const app = add({ '@type': 'Package', '@id': 'app', declaredName: 'app' }, prj, 'project', 'app');
own(prjRoot, app, prj, 'project');
const local = add({ '@type': 'PartDefinition', '@id': 'app__Pump', declaredName: 'Pump' }, prj, 'project', 'app::Pump');
own(app, local, prj, 'project');
relate(local, 'Subclassification', 'superclassifier', hazard['@id'], prj, 'project');
const localLink = add({ '@type': 'ConnectionDefinition', '@id': 'app__Refines', declaredName: 'Refines' }, prj, 'project', 'app::Refines');
own(app, localLink, prj, 'project');
relate(localLink, 'Subclassification', 'superclassifier', 'std-binary', prj, 'project');

const api = new ApiModel({
    format: 'memo-stage1/1', provider: 'test', clean: true, index,
    documents: [
        { file: lib, role: 'library', elements: elements.filter(e => index[e['@id']]?.file === lib) },
        { file: prj, role: 'project', elements: elements.filter(e => index[e['@id']]?.file === prj) },
    ],
});
// The absolute files resolution read: the layer comes from `src/<layer>/`.
const fileOf = (element: ApiElement) => `/work/memo/src/${api.source(element['@id'])?.file ?? ''}`;

describe('ontology registries read from a stage 1 handoff', () => {
    const kinds = new KindRegistry();
    kinds.populateFromApi(api, fileOf);
    const relationships = new RelationshipRegistry();
    relationships.populateFromApi(api, fileOf);

    it('registers the library kinds, not the project\'s own', () => {
        expect(kinds.kindNames().sort()).toEqual(['Hazard', 'Level', 'Link', 'Msg', 'RiskItem', 'Sender']);
    });

    it('reads a kind as the parse reader does', () => {
        expect(kinds.getKind('Hazard')).toMatchObject({
            sysmlConstruct: 'part def',
            superType: 'RiskItem',
            qualifiedName: 'memo_risk::Hazard',
            attributeNames: ['severity'],
            sourceFile: '/work/memo/src/core/risk.sysml',
            layer: 'core',
        });
        expect(kinds.getKind('RiskItem')?.isAbstract).toBe(true);
    });

    it('reads the items a port definition declares: which way each moves, and the one it only names', () => {
        expect(kinds.getKind('Sender')?.items).toEqual([
            { name: 'payload', direction: 'out', type: 'Msg' },
            { name: 'topic', isReference: true, type: 'Msg' },
        ]);
        expect(kinds.toDefinitionDTOs().find(k => k.name === 'Sender')?.items).toHaveLength(2);
    });

    it('records the abstract keyword, not the abstractness a variation has by the metamodel', () => {
        expect(kinds.getKind('Level')).toMatchObject({ sysmlConstruct: 'enum def' });
        expect(kinds.getKind('Level')?.isAbstract).toBeUndefined();
    });

    it('keeps further supertypes by simple name', () => {
        expect(kinds.getKind('Link')).toMatchObject({ superType: 'RiskItem', additionalSuperTypes: ['Interface'] });
    });

    it('reads a view definition\'s defaults', () => {
        expect(kinds.getViewDefaults('RiskView')).toEqual({ generationRule: 'Include hazards.' });
    });

    it('reads a relationship type: library supertype by qualified name, ends, bounds, doc and flags', () => {
        const entry = relationships.getRelType('mitigates');
        expect(entry).toMatchObject({
            sysmlName: 'Mitigates',
            label: 'Mitigates',
            sysmlConstruct: 'connection def',
            superType: 'Connections::BinaryConnection',
            description: 'A control mitigates a hazard.',
            isReflexive: false,
            attributes: ['isReflexive'],
            layer: 'core',
        });
        expect(entry?.ends).toEqual([
            { name: 'control', type: 'RiskItem', multiplicity: { lower: 0, upper: 1 } },
            { name: 'hazard', type: 'Hazard', multiplicity: { lower: 1, upper: null } },
            { name: 'exact', type: 'Hazard', multiplicity: { lower: 3, upper: 3 } },
            { name: 'any', type: 'Hazard', multiplicity: { lower: 0, upper: null } },
        ]);
    });

    it('extends a copy with the project\'s own kinds, placed by their library supertype', () => {
        const extended = kinds.withProjectExtensionsFromApi(api, fileOf);
        expect(extended.getKind('Pump')).toMatchObject({ superType: 'Hazard', layer: 'core', qualifiedName: 'app::Pump' });
        expect(kinds.has('Pump')).toBe(false);
    });

    it('builds stage 2\'s registries from the handoff, keeping the base\'s provenance', () => {
        const provenance = new Map() as never;
        const parsed = { kindRegistry: new KindRegistry(), relationshipRegistry: new RelationshipRegistry(), provenance };
        const registries = handoffRegistries(api, parsed, undefined);
        expect(registries.provenance).toBe(provenance);
        expect(registries.kindRegistry).not.toBe(parsed.kindRegistry);
        expect(registries.kindRegistry?.kindNames().sort()).toEqual(['Hazard', 'Level', 'Link', 'Msg', 'RiskItem', 'Sender']);
        expect(registries.relationshipRegistry?.has('mitigates')).toBe(true);
    });

    it('registers the language-native relations', () => {
        for (const name of Object.keys(LANGUAGE_NATIVE_RELATIONS)) expect(relationships.has(name)).toBe(true);
    });

    it('reads the project\'s own definitions too when resolution asks, as MEMO\'s loader reads its closure', () => {
        expect(relationships.has('refines')).toBe(false);
        const resolved = apiOntologyRegistries(api, fileOf, undefined, ['library', 'project']);
        expect(resolved.kindRegistry.has('Pump')).toBe(true);
        expect(resolved.relationshipRegistry.getRelType('refines')).toMatchObject({ sysmlName: 'Refines', superType: 'Connections::BinaryConnection' });
    });

    it('restricts library kind discovery to memo_ packages so external AADL kinds do not overwrite MEMO\'s', () => {
        const localElements: ApiElement[] = [];
        const localIndex: NonNullable<Stage1Output['index']> = {};
        const addLocal = (element: ApiElement, file: string, qualifiedName?: string): ApiElement => {
            localElements.push(element);
            localIndex[element['@id']] = { file, role: 'library', ...(qualifiedName ? { qualifiedName } : {}) };
            return element;
        };
        const ownLocal = (owner: ApiElement, member: ApiElement, file: string): void => {
            const om = addLocal({
                '@type': 'OwningMembership', '@id': `${member['@id']}_om`,
                ownedRelatedElement: [ref(member['@id'])], memberElement: ref(member['@id']),
            }, file);
            (owner.ownedRelationship as unknown[] ?? (owner.ownedRelationship = [])).push(ref(om['@id']));
            member.owningRelationship = ref(om['@id']);
            om.owningRelatedElement = ref(owner['@id']);
        };

        const memoFile = 'src/architecture/logical/structure/memo_logical_structure.sysml';
        const memoNs = addLocal({ '@type': 'Namespace', '@id': 'ns-memo' }, memoFile);
        const memoPkg = addLocal({ '@type': 'Package', '@id': 'pkg-memo', declaredName: 'memo_architecture_logical_structure' }, memoFile, 'memo_architecture_logical_structure');
        ownLocal(memoNs, memoPkg, memoFile);
        const memoSystem = addLocal({ '@type': 'PartDefinition', '@id': 'memo-sys', declaredName: 'System' }, memoFile, 'memo_architecture_logical_structure::System');
        ownLocal(memoPkg, memoSystem, memoFile);

        const aadlFile = 'externals/sysmlv2-aadl/aadl.library/AADL.sysml';
        const aadlNs = addLocal({ '@type': 'Namespace', '@id': 'ns-aadl' }, aadlFile);
        const aadlPkg = addLocal({ '@type': 'LibraryPackage', '@id': 'pkg-aadl', declaredName: 'AADL' }, aadlFile, 'AADL');
        ownLocal(aadlNs, aadlPkg, aadlFile);
        for (const name of ['System', 'Process', 'Memory', 'Data', 'Device', 'Bus']) {
            const def = addLocal({ '@type': 'PartDefinition', '@id': `aadl-${name}`, declaredName: name }, aadlFile, `AADL::${name}`);
            ownLocal(aadlPkg, def, aadlFile);
        }
        const aadlPort = addLocal({ '@type': 'PortDefinition', '@id': 'aadl-DataPort', declaredName: 'DataPort' }, aadlFile, 'AADL::DataPort');
        ownLocal(aadlPkg, aadlPort, aadlFile);

        const combined = new ApiModel({
            format: 'memo-stage1/1', provider: 'test', clean: true, index: localIndex,
            documents: [
                { file: memoFile, role: 'library', elements: localElements.filter(e => localIndex[e['@id']]?.file === memoFile) },
                { file: aadlFile, role: 'library', elements: localElements.filter(e => localIndex[e['@id']]?.file === aadlFile) },
            ],
        });
        const { kindRegistry } = apiOntologyRegistries(combined, e => combined.source(e['@id'])?.file ?? '');
        expect(kindRegistry.getKind('System')?.qualifiedName).toBe('memo_architecture_logical_structure::System');
        expect(kindRegistry.getCollisions()).toEqual([]);
        expect(kindRegistry.has('Process')).toBe(false);
        expect(kindRegistry.has('Memory')).toBe(false);
        expect(kindRegistry.has('Bus')).toBe(false);
        expect(kindRegistry.has('DataPort')).toBe(false);
    });
});
