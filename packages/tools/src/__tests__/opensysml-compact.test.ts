// ─── OpenSysML's compact api-json, read as the element array ─────────────────
import { describe, expect, it } from 'vitest';
import { convertedElements, expandCompactApiJson, parseApiJson } from '../toolchain/providers/opensysml-compact.js';

const compact = {
    format: 'api-json-compact/1',
    ids: ['P', 'P__m', 'P__A', 'Lib__Base'],
    elementCount: 3,
    elementIdsAreIds: true,
    referenceKeys: ['ownedRelatedElement', 'owningRelatedElement', 'general'],
    elements: [
        { '@type': 'Namespace', ownedRelationship: [{ '@id': 1 }] },
        { '@type': 'OwningMembership', owningRelatedElement: 0, ownedRelatedElement: [2] },
        // `value` carries numbers, so a reference under it is `{ "@id": n }`; a name stays `{ "@ref": … }`.
        { '@type': 'PartDefinition', declaredName: 'A', general: 3, value: 7, subsettedFeature: [{ '@id': 3 }, { '@ref': 'x' }] },
    ],
};

describe('the compact api-json document', () => {
    it('expands to the element array', () => {
        expect(expandCompactApiJson(JSON.stringify(compact))).toEqual([
            { '@type': 'Namespace', '@id': 'P', elementId: 'P', ownedRelationship: [{ '@id': 'P__m' }] },
            { '@type': 'OwningMembership', '@id': 'P__m', elementId: 'P__m', owningRelatedElement: { '@id': 'P' }, ownedRelatedElement: [{ '@id': 'P__A' }] },
            {
                '@type': 'PartDefinition', '@id': 'P__A', elementId: 'P__A', declaredName: 'A',
                general: { '@id': 'Lib__Base' }, value: 7, subsettedFeature: [{ '@id': 'Lib__Base' }, { '@ref': 'x' }],
            },
        ]);
    });

    it('writes an elementId of its own when the document does not say they are the ids', () => {
        const own = { ...compact, elementIdsAreIds: undefined, elements: [{ '@type': 'Namespace', elementId: 'other' }] , elementCount: 1 };
        expect(expandCompactApiJson(JSON.stringify(own))[0]).toEqual({ '@type': 'Namespace', '@id': 'P', elementId: 'other' });
    });

    it('refuses a document of another format', () => {
        expect(() => expandCompactApiJson(JSON.stringify({ ...compact, format: 'api-json-compact/2' }))).toThrow(/api-json-compact\/2/);
    });

    it('reads either form of a conversion', () => {
        const array = [{ '@type': 'Namespace', '@id': 'P' }];
        expect(parseApiJson(JSON.stringify(array))).toEqual(array);
        expect(parseApiJson(JSON.stringify(compact))).toHaveLength(3);
    });
});

describe('the standard library elements a conversion references', () => {
    const subclassification = { '@type': 'Subclassification', '@id': 'M__R_sc0', general: { '@id': 'fe40' } };

    it('reads the table beside the array as the ownerless library elements an older service wrote in it', () => {
        const elements = convertedElements({
            content: JSON.stringify([subclassification]),
            libraryReferences: [{ id: 'fe40', qualifiedName: 'ISQMechanics::VolumeFlowRateValue', type: 'AttributeDefinition' }],
        });
        expect(elements).toEqual([subclassification, {
            '@type': 'AttributeDefinition', '@id': 'fe40', qualifiedName: 'ISQMechanics::VolumeFlowRateValue', isLibraryElement: true,
        }]);
    });

    it('keeps an element the array already holds, and reads an array with no table unchanged', () => {
        const stub = { '@type': 'AttributeDefinition', '@id': 'fe40', qualifiedName: 'ISQMechanics::VolumeFlowRateValue', isLibraryElement: true, declaredName: 'VolumeFlowRateValue' };
        const content = JSON.stringify([subclassification, stub]);
        expect(convertedElements({ content, libraryReferences: [{ id: 'fe40', qualifiedName: 'X', type: 'Type' }] })).toEqual([subclassification, stub]);
        expect(convertedElements({ content })).toEqual([subclassification, stub]);
    });

    it('reads a reference the service left unresolved by name, and keeps one it resolved', () => {
        const unresolved = { '@type': 'Membership', '@id': 'm1', 'sysx:mappingValues': { memberElement: ['plannedSuccessProbability'] } };
        const resolved = { '@type': 'Membership', '@id': 'm2', memberElement: { '@id': 'x' }, 'sysx:mappingValues': { memberElement: ['x'] } };
        const [first, second] = convertedElements({ content: JSON.stringify([unresolved, resolved]) });
        expect(first.memberElement).toEqual({ '@ref': 'plannedSuccessProbability' });
        expect(second.memberElement).toEqual({ '@id': 'x' });
    });
});
