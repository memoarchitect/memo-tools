import { describe, it, expect } from 'vitest';
import { interfaceParts, portFamilyByKind, portTypesByKind, typedPortFamilies } from '../analysis/interface-parts.js';
import { interfacesOf } from '../analysis/interfaces-between.js';
import type { MemoElement, MemoModelDTO, MemoRelationship } from '../model/semantic.js';

const part = (id: string, layer: string, owner?: string, kind = 'Thing'): MemoElement =>
    ({ id, name: id.split('::').pop()!, kind, layer, construct: 'part' as const, doc: '', attributes: {}, file: 'a.sysml', owner });
const port = (id: string, owner: string, kind: string): MemoElement =>
    ({ id, name: id.split('::').pop()!, kind, layer: 'implementation', construct: 'port' as const, doc: '', attributes: {}, file: 'a.sysml', owner });
const rel = (id: string, type: string, sourceId: string, targetId: string): MemoRelationship =>
    ({ id, type, sourceId, targetId, sourceEnd: '', targetEnd: '', file: '' } as MemoRelationship);

/**
 * A system with a logical subsystem; a hardware assembly with a board; a software system composing a node by
 * reference; a screen that owns no port. Ports: physical on the board, software on the node.
 */
function model(): MemoModelDTO {
    return {
        errors: [],
        elements: {
            sys: part('sys', 'logical'),
            'sys::sub': part('sys::sub', 'logical', 'sys'),
            'sys::sub::p': port('sys::sub::p', 'sys::sub', 'LogicalPort'),
            box: part('box', 'implementation'),
            'box::board': part('box::board', 'implementation', 'box'),
            'box::board::j1': port('box::board::j1', 'box::board', 'UsbPort'),
            'box::cable': part('box::cable', 'implementation', 'box'),
            sw: part('sw', 'implementation'),
            node: part('node', 'implementation'),
            'node::pub': port('node::pub', 'node', 'Publisher'),
            screen: part('screen', 'implementation'),
            other: part('other', 'implementation'),
            'other::sub': port('other::sub', 'other', 'Publisher'),
        },
        relationships: [
            rel('c1', 'composes', 'sw', 'node'),
            rel('i1', 'interface', 'node::pub', 'other::sub'),
            rel('i2', 'interface', 'other::sub', 'box::board::j1'),
            rel('inner', 'connect', 'box::board::j1', 'box::board'),
        ],
        registries: {
            relationships: [],
            kinds: [
                { name: 'Thing', label: 'Thing', layer: 'logical', construct: 'part def' },
                { name: 'MemoPort', label: 'Port', layer: 'core', construct: 'port def' },
                { name: 'LogicalPort', label: 'Logical port', layer: 'logical', construct: 'port def', superType: 'MemoPort' },
                { name: 'PhysicalPort', label: 'Physical port', layer: 'implementation', construct: 'port def', superType: 'MemoPort' },
                { name: 'SoftwarePort', label: 'Software port', layer: 'implementation', construct: 'port def', superType: 'MemoPort' },
                { name: 'UsbPort', label: 'USB', layer: 'implementation', construct: 'port def', superType: 'PhysicalPort' },
                { name: 'Publisher', label: 'Publisher', layer: 'implementation', construct: 'port def', superType: 'SoftwarePort' },
            ],
        },
        workspaceMembership: {
            workspaces: [{ root: 'SysDef', scope: 'system', name: 'System' }],
            membership: { sys: ['SysDef'], 'sys::sub': ['SysDef'] },
            shared: [], unassigned: [], definitionOf: {}, missingSystem: false,
        },
    } as MemoModelDTO;
}

describe('port families', () => {
    it('reads each port kind up to the kind just under the root port definition', () => {
        const families = portFamilyByKind(model());
        expect(families.get('UsbPort')).toBe('PhysicalPort');
        expect(families.get('Publisher')).toBe('SoftwarePort');
        expect(families.get('MemoPort')).toBe('MemoPort');
    });
    it('judges by the ontology\'s families only: not the root, not a project port definition under it', () => {
        const m = model();
        m.registries!.kinds.push({ name: 'CablePort', label: 'Cable', layer: 'implementation', construct: 'port def', superType: 'MemoPort', origin: 'project' });
        expect([...typedPortFamilies(m)].sort()).toEqual(['LogicalPort', 'PhysicalPort', 'SoftwarePort']);
    });
});

describe('port types', () => {
    it('answers each port kind with itself and every type it specializes, never the root', () => {
        const types = portTypesByKind(model());
        expect(types.get('UsbPort')).toEqual(['UsbPort', 'PhysicalPort']);
        expect(types.get('MemoPort')).toEqual([]);
    });
    it('lists the types in use as a tree with counts, and gathers each part\'s types upward', () => {
        const found = interfaceParts(model());
        expect(found.portTypes).toEqual([
            { name: 'Publisher', label: 'Publisher', ports: 2, parent: 'SoftwarePort' },
            { name: 'SoftwarePort', label: 'Software port', ports: 2 },
            { name: 'LogicalPort', label: 'Logical port', ports: 1 },
            { name: 'PhysicalPort', label: 'Physical port', ports: 1 },
            { name: 'UsbPort', label: 'USB', ports: 1, parent: 'PhysicalPort' },
        ]);
        expect(found.parts.box.portTypes).toEqual(['PhysicalPort', 'UsbPort']);
    });
});

describe('interfaceParts', () => {
    it('nests parts by ownership and by composes, and leaves out what has no port on the way down', () => {
        const { parts, layers } = interfaceParts(model());
        expect(layers).toEqual([
            { layer: 'logical', roots: ['sys'] },
            { layer: 'implementation', roots: ['box', 'other', 'sw'] },
        ]);
        expect(parts.box.children).toEqual(['box::board']);
        expect(parts.sw.children).toEqual(['node']);
        expect(parts.node.parent).toBe('sw');
        expect(parts.screen).toBeUndefined();
        expect(parts['box::cable']).toBeUndefined();
    });
    it('gathers port families upward and counts a part\'s own ports', () => {
        const { parts, families } = interfaceParts(model());
        expect(parts.box.families).toEqual(['PhysicalPort']);
        expect(parts.box.ports).toBe(0);
        expect(parts['box::board'].ports).toBe(1);
        expect(parts.sw.families).toEqual(['SoftwarePort']);
        expect(families.map(f => [f.name, f.label, f.ports, f.typed])).toEqual([
            ['SoftwarePort', 'Software port', 2, true], ['LogicalPort', 'Logical port', 1, true], ['PhysicalPort', 'Physical port', 1, true],
        ]);
    });
    it('takes no parent from another layer, and leaves out a stand-in usage of a placed definition', () => {
        const m = model();
        m.elements.context = part('context', 'operational');
        m.elements['context::p'] = port('context::p', 'context', 'LogicalPort');
        m.elements.SubDef = { ...part('SubDef', 'logical'), isDefinition: true };
        m.elements['SubDef::q'] = port('SubDef::q', 'SubDef', 'LogicalPort');
        m.elements.soiSub = part('soiSub', 'logical', undefined, 'SubDef');
        m.elements['sys::sub'] = { ...m.elements['sys::sub'], kind: 'SubDef' };
        m.relationships.push(rel('c2', 'composes', 'context', 'sys'));
        const { parts, layers } = interfaceParts(m);
        expect(parts.sys.parent).toBeUndefined();
        expect(layers.find(l => l.layer === 'logical')?.roots).toEqual(['sys']);
        expect(parts.soiSub).toBeUndefined();
        // The placed usage counts its definition's port.
        expect(parts['sys::sub'].ports).toBe(2);
    });
    it('says which systems hold a part, and none for a part no system holds', () => {
        const { parts } = interfaceParts(model());
        expect(parts['sys::sub'].systems).toEqual(['SysDef']);
        expect(parts.box.systems).toEqual([]);
    });
});

describe('interfacesOf', () => {
    it('finds every interface across one element\'s boundary, naming the part on the other side', () => {
        const found = interfacesOf(model(), 'other');
        expect(found.map(f => f.id)).toEqual(['i1', 'i2']);
        const i1 = found.find(f => f.id === 'i1')!;
        expect(i1.from.ownerId).toBe('node');
        expect(i1.to).toEqual({ portId: 'other::sub', ownerId: 'other' });
        expect(i1.reversed).toBe(true);
        expect(found.find(f => f.id === 'i2')!.to.ownerId).toBe('box::board');
    });
    it('counts a nested part\'s ports as the element\'s, and leaves out what stays inside it', () => {
        expect(interfacesOf(model(), 'box').map(f => f.id)).toEqual(['i2']);
    });
});
