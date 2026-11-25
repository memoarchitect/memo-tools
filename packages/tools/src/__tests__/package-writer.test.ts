// ─── Containment is package membership ───────────────────────────────────────
//
// An Architect explorer's containers are SysML packages, so creating, renaming,
// removing or moving into one has to be a source edit that survives a rebuild.
// What these tests hold down:
//
//   - a created package is a real declaration, and is still there when it
//     declares nothing — an empty container is a container;
//   - removing a package lifts its members into the enclosing scope rather than
//     deleting the subtree, and refuses to orphan a top-level one;
//   - a move is addressed by IR identity, so a move made against a stale
//     revision fails instead of cutting whatever now sits at that position;
//   - every operation parses its result before writing, so no edit can leave a
//     file that does not compile.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { IrIdentityIndex } from '../model/ir-identity.js';
import { outlineIdentityIndex, outlinesFromHandoff } from '../authoring/outline-source.js';
import { modelToDTO } from '../model/semantic.js';
import type { MEMOConfig } from '../model/config.js';
import * as writer from '../server/package-writer.js';
import { saveElementToFile as save } from '../server/persistor.js';
import { compilerConfigured, directoryOutlines, withCompiled } from './helpers/compile-source.js';
import { readdirSync, statSync } from 'node:fs';
import { relative } from 'node:path';
import { shortNameOf } from '../model/element-index.js';

const config: MEMOConfig = { modelName: 'packages' } as MEMOConfig;

// What the fixtures use, declared at the root of the model.
const STUBS = [
    'part def Component { attribute note : ScalarValues::String; }',
    'part def UIElement { attribute note : ScalarValues::String; }',
    'metadata def MemoIdentity { attribute providedId : ScalarValues::String; attribute label : ScalarValues::String; }',
].join('\n');

// The writers take the selected compiler's outlines; these are of the scratch project on disk.
const outlines = () => directoryOutlines(projectRoot, STUBS);
const createPackage = (root: string, request: Parameters<typeof writer.createPackage>[1]) =>
    writer.createPackage(root, request, outlines());
const renamePackage = (root: string, request: Parameters<typeof writer.renamePackage>[1]) =>
    writer.renamePackage(root, request, outlines());
const deletePackage = (root: string, request: Parameters<typeof writer.deletePackage>[1]) =>
    writer.deletePackage(root, request, outlines());
const deletePackageWithContents = (root: string, request: Parameters<typeof writer.deletePackageWithContents>[1]) =>
    writer.deletePackageWithContents(root, request, outlines());
const moveIntoGroupingPackage = (root: string, request: Parameters<typeof writer.moveIntoGroupingPackage>[1]) =>
    writer.moveIntoGroupingPackage(root, request, outlines());
const moveElementToPackage = (root: string, request: Parameters<typeof writer.moveElementToPackage>[1], index: IrIdentityIndex) =>
    writer.moveElementToPackage(root, request, index, outlines());
const moveElementIntoPart = (root: string, request: Parameters<typeof writer.moveElementIntoPart>[1], index: IrIdentityIndex) =>
    writer.moveElementIntoPart(root, request, index, outlines());
const saveElementToFile = (root: string, element: Parameters<typeof save>[1]) => save(root, element, undefined, outlines());

let projectRoot: string;

beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'memo-package-writer-'));
});

afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
});

function writeProjectFile(relativePath: string, contents: string): void {
    const absolute = resolve(projectRoot, relativePath);
    mkdirSync(resolve(absolute, '..'), { recursive: true });
    writeFileSync(absolute, contents, 'utf8');
}

function readProjectFile(relativePath: string): string {
    return readFileSync(resolve(projectRoot, relativePath), 'utf8');
}

function sysmlFiles(dir: string = projectRoot, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) sysmlFiles(full, out);
        else if (name.endsWith('.sysml')) out.push(relative(projectRoot, full).replaceAll('\\', '/'));
    }
    return out.sort();
}

/** The model the project on disk compiles to, with the outlines its identities are minted from. */
async function build() {
    return withCompiled(
        sysmlFiles().map(filePath => ({ filePath, source: readFileSync(join(projectRoot, filePath), 'utf8') })),
        { config, asGiven: true, stubs: STUBS },
        ({ model, api, root }) => ({ built: model, dto: modelToDTO(model), outlines: outlinesFromHandoff(root, api), root }),
    );
}

/** Compile and index identities, which is what a move resolves against. */
async function compile(): Promise<IrIdentityIndex> {
    const { built, outlines: compiled, root } = await build();
    return outlineIdentityIndex(compiled, built.elements.values(), root);
}

const PROJECT = `package Plant {
    part pump : Component {
        attribute :>> note = "pump";
    }
    part valve : Component {
        attribute :>> note = "valve";
    }
}
`;

describe.runIf(compilerConfigured)('createPackage', () => {
    it('nests a package inside its parent and reports the qualified name', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);

        const result = await createPackage(projectRoot, {
            file: 'model/plant.sysml', parent: 'Plant', name: 'Hydraulics',
        });

        expect(result.success).toBe(true);
        expect(result.qualifiedName).toBe('Plant::Hydraulics');
        expect(readProjectFile('model/plant.sysml')).toContain('package Hydraulics {');
        // The parent's existing members are untouched by the insertion.
        expect(readProjectFile('model/plant.sysml')).toContain('part pump : Component {');
    });

    it('reports a package that declares nothing, so an empty container is visible', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);
        await createPackage(projectRoot, { file: 'model/plant.sysml', parent: 'Plant', name: 'Hydraulics' });

        const { built } = await build();

        expect(built.packages.map(pkg => pkg.qualifiedName)).toContain('Plant::Hydraulics');
        const created = built.packages.find(pkg => pkg.qualifiedName === 'Plant::Hydraulics');
        expect(created).toMatchObject({ name: 'Hydraulics', parent: 'Plant', file: 'model/plant.sysml' });
    });

    it('appends a top-level package when no parent is named', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);

        const result = await createPackage(projectRoot, { file: 'model/plant.sysml', name: 'Spares' });

        expect(result.success).toBe(true);
        expect(result.qualifiedName).toBe('Spares');
        const { built } = await build();
        expect(built.packages.map(pkg => pkg.qualifiedName)).toContain('Spares');
    });

    it('refuses a name that is not a SysML identifier', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);

        const result = await createPackage(projectRoot, { file: 'model/plant.sysml', name: 'Hydraulics & Air' });

        expect(result.success).toBe(false);
        expect(result.error).toContain('not a valid package name');
        expect(readProjectFile('model/plant.sysml')).toBe(PROJECT);
    });

    it('refuses a duplicate qualified name rather than declaring it twice', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);

        const result = await createPackage(projectRoot, { file: 'model/plant.sysml', name: 'Plant' });

        expect(result.success).toBe(false);
        expect(result.error).toContain('already exists');
    });
});

describe.runIf(compilerConfigured)('element placement on create', () => {
    it('declares a new element inside the package the request names', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);
        await createPackage(projectRoot, { file: 'model/plant.sysml', parent: 'Plant', name: 'Hydraulics' });

        const result = await saveElementToFile(projectRoot, {
            id: 'strainer', name: 'Strainer', kind: 'Component', construct: 'part',
            file: 'model/plant.sysml', package: 'Plant::Hydraulics',
        });

        expect(result, JSON.stringify(result)).toMatchObject({ success: true });
        const { built } = await build();
        expect(built.elements.lookup('strainer')?.package).toBe('Plant::Hydraulics');
    });

    // A UI region belongs inside its screen: containment is the part tree, not a link authored afterwards.
    it('declares a new element inside the part the request names', async () => {
        writeProjectFile('model/ui.sysml', `package Ui {\n    ${STUBS.split('\n').join('\n    ')}\n    part screen : UIElement {\n    }\n}\n`);

        const result = await saveElementToFile(projectRoot, {
            id: 'region', name: 'Region', kind: 'UIElement', construct: 'part',
            file: 'model/ui.sysml', package: 'Ui::screen',
        });

        expect(result, JSON.stringify(result)).toMatchObject({ success: true });
        const text = readProjectFile('model/ui.sysml');
        expect(text).toMatch(/part screen : UIElement \{[^}]*part region : UIElement/s);
    });

    it('refuses to place an element in a package the file does not declare', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);

        const result = await saveElementToFile(projectRoot, {
            id: 'strainer', name: 'Strainer', kind: 'Component', construct: 'part',
            file: 'model/plant.sysml', package: 'Plant::Missing',
        });

        expect(result.success).toBe(false);
        expect(readProjectFile('model/plant.sysml')).toBe(PROJECT);
    });
});

describe.runIf(compilerConfigured)('renamePackage', () => {
    it('renames the declaration and says what it did not update', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);

        const result = await renamePackage(projectRoot, {
            file: 'model/plant.sysml', qualifiedName: 'Plant', name: 'Facility',
        });

        expect(result.success).toBe(true);
        expect(result.qualifiedName).toBe('Facility');
        expect(result.warnings?.[0].code).toBe('package-edit-is-text-only');
        const source = readProjectFile('model/plant.sysml');
        expect(source).toContain('package Facility {');
        expect(source).toContain('part pump : Component {');
    });
});

describe.runIf(compilerConfigured)('deletePackageWithContents', () => {
    it('removes the package and every member it declares', async () => {
        writeProjectFile('model/plant.sysml', `package Plant {
    package Hydraulics {
        part pump : Component {
            attribute :>> note = "pump";
        }
    }
}
`);
        const result = await deletePackageWithContents(projectRoot, { file: 'model/plant.sysml', qualifiedName: 'Plant::Hydraulics' });

        expect(result.success).toBe(true);
        expect(result.warnings?.map(w => w.code)).toEqual(['package-contents-deleted']);
        expect(readProjectFile('model/plant.sysml')).not.toContain('pump');
        const { built } = await build();
        expect(built.packages.map(pkg => pkg.qualifiedName)).not.toContain('Plant::Hydraulics');
        expect(built.elements.lookup('pump')).toBeUndefined();
    });

    it('refuses a package the file does not declare', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);
        const result = await deletePackageWithContents(projectRoot, { file: 'model/plant.sysml', qualifiedName: 'Nope' });
        expect(result.success).toBe(false);
    });
});

describe.runIf(compilerConfigured)('deletePackage', () => {
    it('lifts members into the enclosing package instead of deleting them', async () => {
        writeProjectFile('model/plant.sysml', `package Plant {
    package Hydraulics {
        part pump : Component {
            attribute :>> note = "pump";
        }
    }
}
`);

        const result = await deletePackage(projectRoot, {
            file: 'model/plant.sysml', qualifiedName: 'Plant::Hydraulics',
        });

        expect(result.success).toBe(true);
        const { built } = await build();
        expect(built.packages.map(pkg => pkg.qualifiedName)).not.toContain('Plant::Hydraulics');
        expect(built.elements.lookup('pump')?.package).toBe('Plant');
    });

    it('removes an empty package outright', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);
        await createPackage(projectRoot, { file: 'model/plant.sysml', parent: 'Plant', name: 'Hydraulics' });

        const result = await deletePackage(projectRoot, {
            file: 'model/plant.sysml', qualifiedName: 'Plant::Hydraulics',
        });

        expect(result.success).toBe(true);
        const { built } = await build();
        expect(built.packages.map(pkg => pkg.qualifiedName)).not.toContain('Plant::Hydraulics');
        expect(built.elements.lookup('pump')?.package).toBe('Plant');
    });

    it('refuses to remove a top-level package, which would orphan its members', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);

        const result = await deletePackage(projectRoot, { file: 'model/plant.sysml', qualifiedName: 'Plant' });

        expect(result.success).toBe(false);
        expect(result.error).toContain('top-level package');
        expect(readProjectFile('model/plant.sysml')).toBe(PROJECT);
    });
});

// ─── Grouping packages inside a usage body ───────────────────────────────────
//
// A package nested in a part groups without decomposing — the members stay
// contained by the part, and the package only labels the grouping. The user
// creates these from the explorer to organise a screen or a leaf of the model,
// so the writer has to be able to put one inside a usage as well as inside a
// package, and to move a declaration into it afterwards.
const SCREEN = `package Ui {
    part scrHome : UIElement {
        part btnBack : UIElement {
            attribute :>> note = "back";
        }
        part btnClose : UIElement;
    }
}
`;

describe.runIf(compilerConfigured)('a grouping package inside a usage body', () => {
    it('is created inside the part the parent names', async () => {
        writeProjectFile('model/ui.sysml', SCREEN);

        const result = await createPackage(projectRoot, {
            file: 'model/ui.sysml', parent: 'Ui::scrHome', name: 'grpHeader',
        });

        expect(result.success).toBe(true);
        expect(result.qualifiedName).toBe('Ui::scrHome::grpHeader');
        expect(readProjectFile('model/ui.sysml')).toContain('package grpHeader {');
        // Inside the part, not beside it: the part still declares its buttons.
        const source = readProjectFile('model/ui.sysml');
        expect(source.indexOf('package grpHeader')).toBeGreaterThan(source.indexOf('part scrHome'));
        expect(source.indexOf('package grpHeader')).toBeLessThan(source.lastIndexOf('}'));
    });

    it('takes a member without taking ownership of it', async () => {
        writeProjectFile('model/ui.sysml', SCREEN);
        await createPackage(projectRoot, { file: 'model/ui.sysml', parent: 'Ui::scrHome', name: 'grpHeader' });

        const result = await moveIntoGroupingPackage(projectRoot, {
            file: 'model/ui.sysml',
            qualifiedName: 'Ui::scrHome::btnBack',
            targetPackage: 'Ui::scrHome::grpHeader',
        });

        expect(result.error).toBeUndefined();
        expect(result.success).toBe(true);
        const { built } = await build();
        const moved = built.elements.lookup('btnBack');
        // The package groups; the screen still owns. That distinction is the
        // whole reason a grouping package is not a namespace package.
        expect(shortNameOf(moved?.owner)).toBe('scrHome');
        expect(moved?.attributes['elementPackage']).toBe('grpHeader');
        expect(built.elements.lookup('btnClose')?.attributes['elementPackage']).toBeUndefined();
        // Moved verbatim, not regenerated.
        expect(readProjectFile('model/ui.sysml')).toContain('attribute :>> note = "back"');
    });

    it('refuses to file a declaration inside itself', async () => {
        writeProjectFile('model/ui.sysml', SCREEN);
        await createPackage(projectRoot, { file: 'model/ui.sysml', parent: 'Ui::scrHome::btnBack', name: 'grpInner' });

        const result = await moveIntoGroupingPackage(projectRoot, {
            file: 'model/ui.sysml',
            qualifiedName: 'Ui::scrHome::btnBack',
            targetPackage: 'Ui::scrHome::btnBack::grpInner',
        });

        expect(result.success).toBe(false);
        expect(result.error).toContain('cannot group itself');
        expect(readProjectFile('model/ui.sysml')).toContain('part btnBack : UIElement {');
    });
});

describe.runIf(compilerConfigured)('moveElementIntoPart', () => {
    it('places a loose part in the body of its parent, and gives a part written without a body one', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);
        const index = await compile();

        const result = await moveElementIntoPart(projectRoot, {
            elementId: 'Plant::valve', irIdentity: index.byMemoElement['Plant::valve'],
            sourceFile: 'model/plant.sysml', targetFile: 'model/plant.sysml', targetPart: 'Plant::pump',
        }, index);

        expect(result.success).toBe(true);
        const { built } = await build();
        expect(built.elements.get('Plant::pump::valve')?.owner).toBe('Plant::pump');
        expect(built.elements.get('Plant::valve')).toBeUndefined();
        // The declaration moves verbatim.
        expect(readProjectFile('model/plant.sysml')).toContain('attribute :>> note = "valve"');

        writeProjectFile('model/plant.sysml', 'package Plant {\n    part pump : Component;\n    part valve : Component;\n}\n');
        const bare = await compile();
        const placed = await moveElementIntoPart(projectRoot, {
            elementId: 'Plant::valve', irIdentity: bare.byMemoElement['Plant::valve'],
            sourceFile: 'model/plant.sysml', targetFile: 'model/plant.sysml', targetPart: 'Plant::pump',
        }, bare);
        expect(placed.success).toBe(true);
        expect((await build()).built.elements.get('Plant::pump::valve')?.owner).toBe('Plant::pump');
    });

    it('moves a part into a parent declared in another file', async () => {
        writeProjectFile('model/plant.sysml', 'package Plant {\n    part pump : Component {\n    }\n}\n');
        writeProjectFile('model/loose.sysml', 'package Loose {\n    part valve : Component;\n}\n');
        const index = await compile();
        const result = await moveElementIntoPart(projectRoot, {
            elementId: 'Loose::valve', irIdentity: index.byMemoElement['Loose::valve'],
            sourceFile: 'model/loose.sysml', targetFile: 'model/plant.sysml', targetPart: 'Plant::pump',
        }, index);
        expect(result.success).toBe(true);
        expect(readProjectFile('model/loose.sysml')).not.toContain('valve');
        expect((await build()).built.elements.get('Plant::pump::valve')?.owner).toBe('Plant::pump');
    });

    it('re-points what names the part, in every file, and leaves comments and other names alone', async () => {
        writeProjectFile('model/plant.sysml', 'package Plant {\n    part pump : Component {\n    }\n}\n');
        writeProjectFile('model/loose.sysml', 'package Loose {\n    part valve : Component {\n        port inlet;\n    }\n}\n');
        writeProjectFile('model/links.sysml', [
            'package Links {',
            '    private import Loose::*;',
            '    private import Plant::*;',
            '    // the valve is allocated to the pump — one link per end, “quoted”',
            '    allocate pump to valve;',
            '    connect pump to Loose::valve.inlet;',
            '    dependency from valve to pump;',
            '    part record : Component { attribute :>> note = "Loose::valve::inlet"; }',
            '}',
            '',
        ].join('\n'));
        const { dto } = await build();
        const index = await compile();
        const naming = dto.relationships.filter(relationship => [relationship.sourceId, relationship.targetId]
            .some(id => id === 'Loose::valve' || id.startsWith('Loose::valve::')));
        expect(naming.length).toBe(3);
        const result = await moveElementIntoPart(projectRoot, {
            elementId: 'Loose::valve', irIdentity: index.byMemoElement['Loose::valve'],
            sourceFile: 'model/loose.sysml', targetFile: 'model/plant.sysml', targetPart: 'Plant::pump',
            newPath: 'Plant::pump.valve', newId: 'Plant::pump::valve',
            references: naming.map(relationship => ({ file: relationship.file, offset: relationship.sourceRange!.offset, length: relationship.sourceRange!.length })),
            idFiles: ['model/links.sysml'],
        }, index);
        expect(result.success, result.error).toBe(true);
        const links = readProjectFile('model/links.sysml');
        expect(links).toContain('allocate pump to Plant::pump.valve;');
        expect(links).toContain('connect pump to Plant::pump.valve.inlet;');
        // A dependency names its ends by qualified name, never by a feature path.
        expect(links).toContain('dependency from Plant::pump::valve to pump;');
        expect(links).toContain('// the valve is allocated to the pump — one link per end, “quoted”');
        expect(links).toContain('"Plant::pump::valve::inlet"');
        const moved = (await build()).dto;
        expect(moved.elements['Plant::pump::valve']).toBeDefined();
        const ends = moved.relationships.flatMap(relationship => [relationship.sourceId, relationship.targetId]);
        expect(ends).toEqual(expect.arrayContaining(['Plant::pump::valve', 'Plant::pump::valve::inlet']));
        expect(ends.some(id => id.startsWith('Loose::'))).toBe(false);
    });

    it('moves a package-level statement that names the part into its new parent, when that is inside a definition', async () => {
        writeProjectFile('model/arm.sysml', [
            'package Arm {',
            '    action plan;',
            '    part def ArmSystem {',
            '        part gripper : Component {',
            '        }',
            '    }',
            '    part changer : Component;',
            '    allocate plan to changer;',
            '}',
            '',
        ].join('\n'));
        const { dto } = await build();
        const index = await compile();
        const naming = dto.relationships.filter(relationship => relationship.targetId === 'Arm::changer');
        expect(naming.length).toBe(1);
        const result = await moveElementIntoPart(projectRoot, {
            elementId: 'Arm::changer', irIdentity: index.byMemoElement['Arm::changer'],
            sourceFile: 'model/arm.sysml', targetFile: 'model/arm.sysml', targetPart: 'Arm::ArmSystem::gripper',
            newPath: 'Arm::ArmSystem::gripper.changer', newId: 'Arm::ArmSystem::gripper::changer',
            references: naming.map(relationship => ({ file: relationship.file, offset: relationship.sourceRange!.offset, length: relationship.sourceRange!.length })),
            intoDefinition: true,
        }, index);
        expect(result.success, result.error).toBe(true);
        const written = readProjectFile('model/arm.sysml');
        // A package-level `allocate plan to Arm::ArmSystem::gripper.changer;` is not an accessible feature; inside the
        // gripper the part is reached by its name.
        expect(written).toMatch(/part gripper : Component \{\n {12}part changer : Component;\n {12}allocate plan to changer;\n {8}\}/);
        expect(written.match(/allocate/g)?.length).toBe(1);
        const moved = (await build()).dto;
        expect(moved.relationships.some(relationship => relationship.targetId === 'Arm::ArmSystem::gripper::changer')).toBe(true);
    });

    it('moves a placed part into a sibling, and re-points the connection written beside it', async () => {
        writeProjectFile('model/arm.sysml', [
            'package Arm {',
            '    part def ArmSystem {',
            '        part controller : Component;',
            '        part endEffector : Component {',
            '        }',
            '        part gripperDrive : Component;',
            '        connect controller to gripperDrive;',
            '    }',
            '}',
            '',
        ].join('\n'));
        const { dto } = await build();
        const index = await compile();
        const naming = dto.relationships.filter(relationship => relationship.type !== 'composes'
            && relationship.targetId === 'Arm::ArmSystem::gripperDrive');
        expect(naming.length).toBe(1);
        const result = await moveElementIntoPart(projectRoot, {
            elementId: 'Arm::ArmSystem::gripperDrive', irIdentity: index.byMemoElement['Arm::ArmSystem::gripperDrive'],
            sourceFile: 'model/arm.sysml', targetFile: 'model/arm.sysml', targetPart: 'Arm::ArmSystem::endEffector',
            newPath: 'Arm::ArmSystem::endEffector.gripperDrive', newId: 'Arm::ArmSystem::endEffector::gripperDrive',
            references: naming.map(relationship => ({ file: relationship.file, offset: relationship.sourceRange!.offset, length: relationship.sourceRange!.length })),
            intoDefinition: true,
        }, index);
        expect(result.success, result.error).toBe(true);
        const written = readProjectFile('model/arm.sysml');
        // Inside the definition the moved part is reached from its new parent, with nothing qualified.
        expect(written).toContain('        connect controller to endEffector.gripperDrive;\n');
        expect(written).toMatch(/part endEffector : Component \{\n {12}part gripperDrive : Component;\n {8}\}/);
        const moved = (await build()).dto;
        expect(moved.elements['Arm::ArmSystem::endEffector::gripperDrive']?.owner).toBe('Arm::ArmSystem::endEffector');
        expect(moved.relationships.some(relationship => relationship.targetId === 'Arm::ArmSystem::endEffector::gripperDrive')).toBe(true);
    });

    it('refuses a move whose references cannot be re-pointed, and writes nothing', async () => {
        writeProjectFile('model/plant.sysml', 'package Plant {\n    part pump : Component {\n    }\n    part valve : Component;\n    allocate pump to valve;\n}\n');
        const { dto } = await build();
        const index = await compile();
        const before = readProjectFile('model/plant.sysml');
        const allocation = dto.relationships.find(relationship => relationship.targetId === 'Plant::valve')!;
        const result = await moveElementIntoPart(projectRoot, {
            elementId: 'Plant::valve', irIdentity: index.byMemoElement['Plant::valve'],
            sourceFile: 'model/plant.sysml', targetFile: 'model/plant.sysml', targetPart: 'Plant::pump',
            // A range that does not hold the reference.
            references: [{ file: allocation.file, offset: 0, length: 14 }], newPath: 'Plant::pump.valve',
        }, index);
        expect(result.success).toBe(false);
        expect(readProjectFile('model/plant.sysml')).toBe(before);
    });
});

describe.runIf(compilerConfigured)('moveElementToPackage', () => {
    it('moves a declaration into another package in the same file', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);
        await createPackage(projectRoot, { file: 'model/plant.sysml', parent: 'Plant', name: 'Hydraulics' });
        const index = await compile();

        const result = await moveElementToPackage(projectRoot, {
            elementId: 'Plant::pump',
            irIdentity: index.byMemoElement['Plant::pump'],
            sourceFile: 'model/plant.sysml',
            targetFile: 'model/plant.sysml',
            targetPackage: 'Plant::Hydraulics',
        }, index);

        expect(result.success).toBe(true);
        const { built } = await build();
        expect(built.elements.lookup('pump')?.package).toBe('Plant::Hydraulics');
        expect(built.elements.lookup('valve')?.package).toBe('Plant');
        // The declaration is moved, not regenerated: its body survives intact.
        expect(readProjectFile('model/plant.sysml')).toContain('attribute :>> note = "pump"');
    });

    it('moves a declaration into a package in another file', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);
        writeProjectFile('model/spares.sysml', 'package Spares {\n}\n');
        const index = await compile();

        const result = await moveElementToPackage(projectRoot, {
            elementId: 'Plant::valve',
            irIdentity: index.byMemoElement['Plant::valve'],
            sourceFile: 'model/plant.sysml',
            targetFile: 'model/spares.sysml',
            targetPackage: 'Spares',
        }, index);

        expect(result.success).toBe(true);
        expect(result.filePaths).toEqual(['model/spares.sysml', 'model/plant.sysml']);
        const { built } = await build();
        expect(built.elements.lookup('valve')?.package).toBe('Spares');
        expect(built.elements.lookup('valve')?.file).toBe('model/spares.sysml');
        expect(readProjectFile('model/plant.sysml')).not.toContain('valve');
    });

    it('fails loudly when the quoted identity is stale', async () => {
        writeProjectFile('model/plant.sysml', PROJECT);
        const index = await compile();
        const stale = index.byMemoElement.pump;
        // The revision the identity was minted against no longer exists.
        writeProjectFile('model/plant.sysml', 'package Plant {\n}\n');
        await createPackage(projectRoot, { file: 'model/plant.sysml', parent: 'Plant', name: 'Hydraulics' });

        const result = await moveElementToPackage(projectRoot, {
            elementId: 'pump',
            irIdentity: stale,
            sourceFile: 'model/plant.sysml',
            targetFile: 'model/plant.sysml',
            targetPackage: 'Plant::Hydraulics',
        }, index);

        expect(result.success).toBe(false);
        expect(result.stale).toBe(true);
    });
});
