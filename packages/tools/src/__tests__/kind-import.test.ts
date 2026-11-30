import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { appendToLastPackage, kindTypeName, saveElementToFile } from '../server/persistor.js';
import { compilerConfigured, directoryOutlines } from './helpers/compile-source.js';

// A created element is typed by its kind, so the file it lands in must see the kind. A writer never adds an import
// (AGENTS.md, "one style"): it names the kind by its short name where the file can see it, by its qualified name where
// it cannot.

const KIND = 'memo_architecture_implementation_hardware_common::PhysicalAssembly';

describe('naming a new element\'s kind', () => {
    it('qualifies the kind when the file neither imports its package nor uses it', () => {
        expect(kindTypeName('package p {\n    part a : Other;\n}\n', KIND, 'PhysicalAssembly')).toBe(KIND);
    });

    it('names it short when the file imports the package, the kind itself or the ontology, or already types a usage by it', () => {
        expect(kindTypeName('package p {\n    private import memo_architecture_implementation_hardware_common::*;\n}\n', KIND, 'PhysicalAssembly')).toBe('PhysicalAssembly');
        expect(kindTypeName(`package p {\n    private import ${KIND};\n}\n`, KIND, 'PhysicalAssembly')).toBe('PhysicalAssembly');
        expect(kindTypeName('package p {\n    private import memo::*;\n}\n', KIND, 'PhysicalAssembly')).toBe('PhysicalAssembly');
        expect(kindTypeName('package p {\n    part frame : PhysicalAssembly;\n}\n', KIND, 'PhysicalAssembly')).toBe('PhysicalAssembly');
    });

    it('does not take a qualified use or a redefinition for a visible kind', () => {
        expect(kindTypeName('package p {\n    part frame : x::PhysicalAssembly;\n}\n', KIND, 'PhysicalAssembly')).toBe(KIND);
        expect(kindTypeName('package p {\n    part :>> PhysicalAssembly;\n}\n', KIND, 'PhysicalAssembly')).toBe(KIND);
    });

    it('keeps the kind as given when the server named no definition', () => {
        expect(kindTypeName('package p {\n}\n', undefined, 'PhysicalAssembly')).toBe('PhysicalAssembly');
        expect(kindTypeName('package p {\n}\n', 'PhysicalAssembly', 'PhysicalAssembly')).toBe('PhysicalAssembly');
    });

    it('appends the usage alone, inside the package', () => {
        expect(appendToLastPackage('package p {\n}\n', `part gripper : ${KIND};`)).toBe(`package p {\n    part gripper : ${KIND};\n}\n`);
    });
});

describe.runIf(compilerConfigured)('a new element in a file that cannot see its kind', () => {
    let root: string;
    beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'memo-kind-name-')); });
    afterEach(() => rmSync(root, { recursive: true, force: true }));
    const write = (file: string, text: string) => { mkdirSync(resolve(root, file, '..'), { recursive: true }); writeFileSync(resolve(root, file), text, 'utf8'); };

    it('is typed by the kind\'s qualified name inside the part body, and no import is written', async () => {
        write('model/kinds.sysml', 'package Kinds {\n    part def Subsystem;\n}\n');
        const hardware = 'package Hw {\n    part arm {\n        part base;\n    }\n}\n';
        write('model/hw.sysml', hardware);
        const result = await saveElementToFile(root, {
            id: 'Hw::arm::joints', shortName: 'joints', name: 'joints', kind: 'Subsystem', kindDefinition: 'Kinds::Subsystem',
            construct: 'part', file: 'model/hw.sysml', package: 'Hw::arm',
        }, undefined, directoryOutlines(root));
        expect(result.success, result.error).toBe(true);
        const written = readFileSync(resolve(root, 'model/hw.sysml'), 'utf8');
        expect(written).not.toContain('import');
        expect(written).toBe('package Hw {\n    part arm {\n        part base;\n        part joints : Kinds::Subsystem {\n        }\n    }\n}\n');
    });
});
