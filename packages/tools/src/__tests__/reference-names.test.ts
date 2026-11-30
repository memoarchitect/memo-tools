import { describe, expect, it } from 'vitest';
import { referenceName } from '../server/reference-names.js';
import type { MemoElement, MemoModelDTO } from '../model/semantic.js';

/** A package `Sys` with a system definition, a function tree, and a package `Shared` it imports. */
function model(): Pick<MemoModelDTO, 'elements'> {
    const at = (id: string, construct: MemoElement['construct'], extra: Partial<MemoElement> = {}): MemoElement => ({
        id, name: id.split('::').pop()!, kind: 'MemoPart', construct, layer: 'logical', file: 'sys.sysml',
        package: id.startsWith('Shared') ? 'Shared' : 'Sys', attributes: {}, shortName: id.split('::').pop(), ...extra,
    });
    const elements = [
        at('Sys', 'package'), at('Shared', 'package'),
        at('Sys::Arm', 'part', { isDefinition: true }),
        at('Sys::Arm::ctrl', 'part', { owner: 'Sys::Arm' }),
        at('Sys::Arm::drives', 'part', { owner: 'Sys::Arm' }),
        at('Sys::Arm::drives::shoulder', 'part', { owner: 'Sys::Arm::drives' }),
        at('Sys::root', 'action'),
        at('Sys::root::plan', 'action', { parentAction: 'Sys::root' }),
        at('Sys::useCase', 'use case'),
        at('Shared::operator', 'part'),
        at('Shared::technician', 'part'),
    ];
    return { elements: Object.fromEntries(elements.map(element => [element.id, element])) };
}

const onePackage = 'package Sys {\n    private import memo::*;\n    private import Shared::*;\n}\n';

describe('referenceName: the shortest name that resolves where a statement is written', () => {
    it('names an element of the package it is written in without the package', () => {
        expect(referenceName(model(), 'Sys::root::plan', { at: 'Sys' })).toBe('root.plan');
        expect(referenceName(model(), 'Sys::Arm', { at: 'Sys' })).toBe('Arm');
    });

    it('names a feature of a definition from inside it by its chain', () => {
        expect(referenceName(model(), 'Sys::Arm::drives::shoulder', { at: 'Sys::Arm' })).toBe('drives.shoulder');
        expect(referenceName(model(), 'Sys::root::plan', { at: 'Sys::Arm' })).toBe('root.plan');
    });

    it('crosses into a definition with `::` and through features with `.`', () => {
        expect(referenceName(model(), 'Sys::Arm::drives::shoulder', { at: 'Other' })).toBe('Sys::Arm::drives.shoulder');
    });

    it('writes a qualified name, never a chain, for a dependency end or a type', () => {
        expect(referenceName(model(), 'Sys::root::plan', { at: 'Sys' }, 'qualified')).toBe('root::plan');
        expect(referenceName(model(), 'Sys::root::plan', { at: 'Other' }, 'qualified')).toBe('Sys::root::plan');
    });

    it('names an element of a package the file imports by its own name', () => {
        expect(referenceName(model(), 'Shared::operator', { at: 'Sys::useCase', source: onePackage })).toBe('operator');
    });

    it('keeps the qualification where nothing imports the package', () => {
        expect(referenceName(model(), 'Shared::operator', { at: 'Sys', source: 'package Sys {\n}\n' })).toBe('Shared::operator');
    });

    it('keeps the qualification where the statement declares the same name, which would capture it', () => {
        expect(referenceName(model(), 'Shared::operator', { at: 'Sys::useCase', source: onePackage, declaring: 'operator' }))
            .toBe('Shared::operator');
    });

    it('keeps the qualification where an enclosing namespace declares the same name', () => {
        const shadowing = model();
        shadowing.elements['Sys::operator'] = { ...shadowing.elements['Shared::operator'], id: 'Sys::operator', package: 'Sys' };
        expect(referenceName(shadowing, 'Shared::operator', { at: 'Sys', source: onePackage })).toBe('Shared::operator');
    });

    it('does not read an import inside a definition body, which reaches only that body', () => {
        const inBody = 'package Sys {\n    part def Arm {\n        private import Shared::*;\n    }\n}\n';
        expect(referenceName(model(), 'Shared::operator', { at: 'Sys', source: inBody })).toBe('Shared::operator');
        expect(referenceName(model(), 'Shared::operator', { at: 'Sys', source: `// import Shared::*;\n${inBody}` })).toBe('Shared::operator');
    });

    it('does not read an import from another package of the same file', () => {
        const twoPackages = `${onePackage}package Other {\n}\n`;
        expect(referenceName(model(), 'Shared::operator', { at: 'Sys', source: twoPackages })).toBe('Shared::operator');
    });
});
