import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
    CANONICAL_RELATIONSHIP_FILE,
    generateRelationshipDeclaration,
    generateRelationshipId,
    isWritableRelationshipFile,
    removeRelationship,
    resolveRelationshipPlacement,
    updateRelationship,
    writeRelationship,
    type RelationshipWriterOptions,
} from '../server/relationship-writer.js';
import type {
    RelationshipCreateRequest,
    RelationshipDefinitionDTO,
} from '../model/relationship-legality.js';
import type { MemoElement, MemoModelDTO, MemoRelationship } from '../model/semantic.js';
import { compilerConfigured, directoryOutlines, modelFromSources } from './helpers/compile-source.js';
import type { MEMOConfig } from '../model/config.js';

// ─── Fixtures ───────────────────────────────────────────────────────────────

const satisfiedBy: RelationshipDefinitionDTO = {
    name: 'satisfiedBy',
    sysmlName: 'SatisfiedBy',
    label: 'Satisfied By',
    layer: 'requirements',
    sourceEnd: { name: 'satisfyingElement', type: 'MemoPart' },
    targetEnd: { name: 'requiredElement', type: 'VerifiableElement' },
};

const nativeSatisfiedBy: RelationshipDefinitionDTO = {
    ...satisfiedBy,
    nativeKeyword: 'satisfy',
};

const flowDefinition: RelationshipDefinitionDTO = {
    name: 'flow',
    sysmlName: 'FlowConnectionUsage',
    label: 'Flow',
    layer: 'logical',
    sourceEnd: { name: 'source' },
    targetEnd: { name: 'target' },
};

/** What the fixtures use, declared at the root of the model. */
const STUBS = [
    'package memo_core;',
    'part def MemoPart;',
    'part def SoftwareComponent :> MemoPart;',
    'requirement def SoftwareRequirement;',
    'connection def SatisfiedBy { end satisfyingElement; end requiredElement; }',
    'verification def CaseDef;',
].join('\n');

/** A package that declares what the fixtures relate. */
const PUMP = 'package Pump {\n    part controller : SoftwareComponent;\n    requirement sr104 : SoftwareRequirement;\n    requirement sr105 : SoftwareRequirement;\n}\n';

/** The model of a project file as it is on disk now, as a rebuild would build it. */
async function rebuilt(relativePath: string) {
    return modelFromSources(
        [{ filePath: relativePath, source: readProjectFile(relativePath) }], { asGiven: true, stubs: STUBS });
}

let projectRoot: string;

function options(overrides: Partial<RelationshipWriterOptions> = {}): RelationshipWriterOptions {
    return { projectRoot, outlines: directoryOutlines(projectRoot, STUBS), ...overrides };
}

function element(id: string, kind: string, file: string, pkg?: string): MemoElement {
    return {
        id, name: id, kind, construct: 'part', layer: 'logical',
        file, package: pkg, attributes: {},
    };
}

function model(
    elements: MemoElement[],
    relationships: MemoRelationship[] = [],
): Pick<MemoModelDTO, 'elements' | 'relationships'> {
    return {
        elements: Object.fromEntries(elements.map(el => [el.id, el])),
        relationships,
    };
}

function request(overrides: Partial<RelationshipCreateRequest> = {}): RelationshipCreateRequest {
    return {
        requestId: 'req-1',
        type: 'satisfiedBy',
        sourceId: 'controller',
        targetId: 'sr104',
        direction: 'outgoing',
        ...overrides,
    };
}

/** Write a project file, creating parent directories as needed. */
function writeProjectFile(relativePath: string, contents: string): string {
    const absolute = resolve(projectRoot, relativePath);
    mkdirSync(resolve(absolute, '..'), { recursive: true });
    writeFileSync(absolute, contents, 'utf8');
    return absolute;
}

function readProjectFile(relativePath: string): string {
    return readFileSync(resolve(projectRoot, relativePath), 'utf8');
}

beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'memo-rel-writer-'));
});

afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
});

// ─── Path guards ────────────────────────────────────────────────────────────

describe('isWritableRelationshipFile', () => {
    it('accepts a project-local .sysml file', () => {
        writeProjectFile('model/catalog/system.sysml', 'package system {}\n');
        expect(isWritableRelationshipFile('model/catalog/system.sysml', options())).toBe(true);
    });

    it('accepts a file that does not exist yet inside the project', () => {
        expect(isWritableRelationshipFile('model/catalog/relationships.sysml', options())).toBe(true);
    });

    it('rejects a path that escapes the project', () => {
        expect(isWritableRelationshipFile('../outside.sysml', options())).toBe(false);
    });

    it('rejects a non-.sysml file', () => {
        expect(isWritableRelationshipFile('model/notes.md', options())).toBe(false);
    });

    it('rejects installed ontology content under node_modules', () => {
        writeProjectFile('node_modules/@memoarchitect/ontology/src/core.sysml', 'package core {}\n');
        expect(isWritableRelationshipFile(
            'node_modules/@memoarchitect/ontology/src/core.sysml', options())).toBe(false);
    });

    it('rejects files under a declared ontology root', () => {
        const ontologyRoot = resolve(projectRoot, 'vendor/ontology');
        writeProjectFile('vendor/ontology/relationships.sysml', 'package o {}\n');
        expect(isWritableRelationshipFile('vendor/ontology/relationships.sysml',
            options({ ontologyRoots: [ontologyRoot] }))).toBe(false);
    });

    it('rejects the diagram presentation section', () => {
        writeProjectFile('model/views/logical_view.sysml', 'package v {}\n');
        expect(isWritableRelationshipFile('model/views/logical_view.sysml', options())).toBe(false);
    });
});

describe('updateRelationship', () => {
    it('atomically reconnects an anonymous nested flow by source range', async () => {
        const declaration = 'flow of Signal from pump.a to pump.b;';
        const source = `package Pump {
    item def Signal;
    port def SignalPort { out item signal : Signal; }
    part def Assembly { port a : SignalPort; port b : SignalPort; port c : SignalPort; }
    part pump : Assembly;
    ${declaration}
}
`;
        const file = 'model/catalog/system.sysml';
        writeProjectFile(file, source);
        const pump = element('pump', 'PhysicalAssembly', file);
        const a = { ...element('a', 'Port', file), construct: 'port' as const, owner: 'pump' };
        const b = { ...element('b', 'Port', file), construct: 'port' as const, owner: 'pump' };
        const c = { ...element('c', 'Port', file), construct: 'port' as const, owner: 'pump' };
        const relationship: MemoRelationship = {
            id: 'rel-1', type: 'flow', sourceId: 'a', sourceEnd: '', targetId: 'b', targetEnd: '',
            file, flowItem: 'Signal', attributes: {},
            sourceRange: { offset: source.indexOf(declaration), length: declaration.length },
        };

        const result = await updateRelationship(
            { requestId: 'update-1', relationshipId: relationship.id, sourceId: 'a', targetId: 'c' },
            relationship,
            flowDefinition,
            model([pump, a, b, c]),
            options(),
        );

        expect(result.error).toBeUndefined();
        expect(result.success).toBe(true);
        expect(readProjectFile(file)).toContain('flow of Signal from pump.a to pump.c;');
        expect(readProjectFile(file)).not.toContain('pump.b;');
    });
});

describe('a succession between the steps of one action', () => {
    const succession: RelationshipDefinitionDTO = {
        name: 'succession', sysmlName: 'Succession', label: 'Succession', layer: 'core', nativeKeyword: 'succession',
        sourceEnd: { name: 'earlierOccurrence', construct: 'action' }, targetEnd: { name: 'laterOccurrence', construct: 'action' },
    };
    const file = 'model/catalog/flow.sysml';
    const step = (name: string) => ({ ...element(`Flow::procedure::${name}`, 'ActionUsage', file), construct: 'action' as const,
        shortName: name, parentAction: 'Flow::procedure' });
    const procedure = { ...element('Flow::procedure', 'ActionUsage', file), construct: 'action' as const, shortName: 'procedure' };

    it('is written in the owning action, naming its steps', async () => {
        writeProjectFile(file, 'package Flow {\n    action procedure {\n        action dock;\n        action fire;\n    }\n}\n');
        const result = await writeRelationship(
            request({ type: 'succession', sourceId: 'Flow::procedure::dock', targetId: 'Flow::procedure::fire' }),
            succession, model([procedure, step('dock'), step('fire')]), options());
        expect(result.error).toBeUndefined();
        expect(readProjectFile(file)).toContain('        action fire;\n        succession first dock then fire;\n    }');
    });

    it('moves an end by the range the compile recorded, so a step can be put between two', async () => {
        const declaration = 'first dock then fire;';
        const source = `package Flow {\n    action procedure {\n        action dock;\n        action check;\n        action fire;\n        ${declaration}\n    }\n}\n`;
        writeProjectFile(file, source);
        const relationship: MemoRelationship = {
            id: 'rel-1', type: 'succession', sourceId: 'Flow::procedure::dock', sourceEnd: '', targetId: 'Flow::procedure::fire',
            targetEnd: '', file, sourceRange: { offset: source.indexOf(declaration), length: declaration.length },
        };
        const result = await updateRelationship(
            { requestId: 'u', relationshipId: 'rel-1', sourceId: 'Flow::procedure::dock', targetId: 'Flow::procedure::check' },
            relationship, succession, model([procedure, step('dock'), step('check'), step('fire')]), options());
        expect(result.error).toBeUndefined();
        expect(readProjectFile(file)).toContain('succession first dock then check;');
        expect(readProjectFile(file)).not.toContain('then fire;');
    });

    it('is built with the range a writer addresses it by', async () => {
        writeProjectFile(file, 'package Flow {\n    action procedure {\n        action dock;\n        action fire;\n        first dock then fire;\n    }\n}\n');
        const built = await rebuilt(file);
        const link = built.relationships.find(rel => rel.type === 'succession');
        expect(link?.sourceRange).toBeDefined();
        expect(readProjectFile(file).slice(link!.sourceRange!.offset, link!.sourceRange!.offset + link!.sourceRange!.length)).toContain('dock then fire');
    });
});

describe('a connection between two parts of one part', () => {
    const link: RelationshipDefinitionDTO = {
        name: 'link', sysmlName: 'Link', label: 'Link', layer: 'logical',
        sourceEnd: { name: 'a' }, targetEnd: { name: 'b' },
    };
    const file = 'model/catalog/pump.sysml';
    const source = 'package Sys {\n    connection def Link { end a; end b; }\n    port def Signal;\n'
        + '    part def Pump {\n        part motor { port p : Signal; }\n        part drive { port p : Signal; }\n    }\n}\n';
    const pump = { ...element('Sys::Pump', 'MemoPart', file, 'Sys'), shortName: 'Pump' };
    const part = (name: string) => ({ ...element(`Sys::Pump::${name}`, 'MemoPart', file, 'Sys'), shortName: name, owner: 'Sys::Pump' });

    it('is written in that part, naming its parts', async () => {
        writeProjectFile(file, source);
        const result = await writeRelationship(
            request({ type: 'link', sourceId: 'Sys::Pump::motor', targetId: 'Sys::Pump::drive' }),
            link, model([pump, part('motor'), part('drive')]), options());
        expect(result.error).toBeUndefined();
        const written = readProjectFile(file);
        expect(written).toMatch(/ {8}part drive \{ port p : Signal; \}\n {8}connection \w+ : Link connect motor to drive;\n {4}\}/);
    });

    it('with what it carries, nests its body one indent in and closes it under its opener', async () => {
        writeProjectFile(file, source);
        const result = await writeRelationship(
            request({ type: 'link', sourceId: 'Sys::Pump::motor', targetId: 'Sys::Pump::drive', flowItem: 'Signal' }),
            link, model([pump, part('motor'), part('drive')]), options());
        expect(result.error).toBeUndefined();
        expect(readProjectFile(file)).toContain('\n        connection motorToDrive : Link connect motor to drive {\n'
            + '            attribute transportedItem = "Signal";\n        }\n    }\n}\n');
    });

    it('between ports no part holds is written at package level, named from the package', async () => {
        const loose = 'package Sys {\n    connection def Link { end a; end b; }\n    port def Signal;\n'
            + '    part motor { port p : Signal; }\n    part drive { port p : Signal; }\n}\n';
        writeProjectFile(file, loose);
        const top = (name: string) => ({ ...element(`Sys::${name}`, 'MemoPart', file, 'Sys'), shortName: name });
        const portOn = (on: string) => ({ ...element(`Sys::${on}::p`, 'Signal', file, 'Sys'), construct: 'port' as const, shortName: 'p', owner: `Sys::${on}` });
        const result = await writeRelationship(
            request({ type: 'link', sourceId: 'Sys::motor::p', targetId: 'Sys::drive::p' }),
            link, model([top('motor'), top('drive'), portOn('motor'), portOn('drive')]), options());
        expect(result.error).toBeUndefined();
        expect(readProjectFile(file)).toMatch(/\n {4}connection \w+ : Link connect motor\.p to drive\.p;\n\}/);
    });
});

describe('an interface and a binding inside a part', () => {
    const iface: RelationshipDefinitionDTO = {
        name: 'link', sysmlName: 'Link', label: 'Link', layer: 'logical', sysmlConstruct: 'interface def',
        sourceEnd: { name: 'a' }, targetEnd: { name: 'b' },
    };
    const bind: RelationshipDefinitionDTO = {
        name: 'bind', sysmlName: 'BindingConnector', label: 'Bind', layer: 'core', nativeKeyword: 'bind',
        sourceEnd: { name: 'outer', construct: 'port' }, targetEnd: { name: 'inner', construct: 'port' },
    };
    const file = 'model/catalog/pump.sysml';
    const source = 'package Sys {\n    interface def Link { end a; end b; }\n    port def Signal;\n'
        + '    part def Pump {\n        part motor { out port p : Signal; part coil { out port p : Signal; } }\n'
        + '        part drive { in port q : ~Signal; }\n    }\n}\n';
    const at = (id: string, construct: 'part' | 'port', owner: string) =>
        ({ ...element(id, construct === 'port' ? 'Signal' : 'MemoPart', file, 'Sys'), construct, shortName: id.split('::').pop(), owner });
    const elements = [
        { ...element('Sys::Pump', 'MemoPart', file, 'Sys'), shortName: 'Pump' },
        at('Sys::Pump::motor', 'part', 'Sys::Pump'), at('Sys::Pump::drive', 'part', 'Sys::Pump'),
        at('Sys::Pump::motor::coil', 'part', 'Sys::Pump::motor'),
        at('Sys::Pump::motor::p', 'port', 'Sys::Pump::motor'), at('Sys::Pump::drive::q', 'port', 'Sys::Pump::drive'),
        at('Sys::Pump::motor::coil::p', 'port', 'Sys::Pump::motor::coil'),
    ];

    it('writes an interface between ports of two parts in the part that holds them, by the name given', async () => {
        writeProjectFile(file, source);
        const result = await writeRelationship(
            request({ type: 'link', sourceId: 'Sys::Pump::motor::p', targetId: 'Sys::Pump::drive::q', name: 'drivePower' }),
            iface, model(elements), options());
        expect(result.error).toBeUndefined();
        expect(result.relationshipId).toBe('drivePower');
        expect(readProjectFile(file)).toMatch(/ {8}part drive \{ in port q : ~Signal; \}\n {8}interface drivePower : Link connect motor\.p to drive\.q;\n {4}\}/);
    });

    it('writes a binding in the part whose port it exposes, naming the inner port from there', async () => {
        writeProjectFile(file, source);
        const result = await writeRelationship(
            request({ type: 'bind', sourceId: 'Sys::Pump::motor::p', targetId: 'Sys::Pump::motor::coil::p' }),
            bind, model(elements), options());
        expect(result.error).toBeUndefined();
        expect(result.relationshipId).toBeUndefined();
        expect(readProjectFile(file)).toMatch(/part coil \{ out port p : Signal; \}\s*bind p = coil\.p;\s*\}\n {8}part drive/);
    });

    it('names the ends of an interface written at package level from the package when an end moves', async () => {
        const declaration = 'interface drivePower : Link connect pump.motor.p to pump.drive.q;';
        const loose = 'package Sys {\n    interface def Link { end a; end b; }\n    port def Signal;\n'
            + '    part pump {\n        part motor { out port p : Signal; part coil { out port p : Signal; } }\n'
            + '        part drive { in port q : ~Signal; in port r : ~Signal; }\n    }\n    ' + declaration + '\n}\n';
        writeProjectFile(file, loose);
        const on = (id: string, construct: 'part' | 'port', owner?: string) =>
            ({ ...element(id, construct === 'port' ? 'Signal' : 'MemoPart', file, 'Sys'), construct, shortName: id.split('::').pop(), ...(owner ? { owner } : {}) });
        const relationship: MemoRelationship = {
            id: 'Sys::drivePower', shortName: 'drivePower', named: true, type: 'link', sourceId: 'Sys::pump::motor::p', sourceEnd: '',
            targetId: 'Sys::pump::drive::q', targetEnd: '', file, sourceRange: { offset: loose.indexOf(declaration), length: declaration.length },
        };
        const result = await updateRelationship(
            { requestId: 'update-1', relationshipId: relationship.id, sourceId: 'Sys::pump::motor::p', targetId: 'Sys::pump::drive::r' },
            relationship, iface, model([on('Sys::pump', 'part'), on('Sys::pump::motor', 'part', 'Sys::pump'), on('Sys::pump::drive', 'part', 'Sys::pump'),
                on('Sys::pump::motor::p', 'port', 'Sys::pump::motor'), on('Sys::pump::drive::q', 'port', 'Sys::pump::drive'),
                on('Sys::pump::drive::r', 'port', 'Sys::pump::drive')]), options());
        expect(result.error).toBeUndefined();
        expect(readProjectFile(file)).toContain('    interface drivePower : Link connect pump.motor.p to pump.drive.r;\n}');
    });

    it('refuses a name that is taken or is not a name, and writes nothing', async () => {
        writeProjectFile(file, source);
        const taken = model(elements, [{ id: 'Sys::Pump::drivePower', shortName: 'drivePower', type: 'link', sourceId: 'x', targetId: 'y' } as MemoRelationship]);
        for (const name of ['drivePower', 'drive power']) {
            const result = await writeRelationship(
                request({ type: 'link', sourceId: 'Sys::Pump::motor::p', targetId: 'Sys::Pump::drive::q', name }),
                iface, taken, options());
            expect(result.success).toBe(false);
        }
        expect(readProjectFile(file)).toBe(source);
    });
});

describe('a link with an end inside a definition', () => {
    const allocate: RelationshipDefinitionDTO = {
        name: 'allocatedTo', sysmlName: 'Allocation', label: 'Allocated to', layer: 'core', nativeKeyword: 'allocate',
        sourceEnd: { name: 'source' }, targetEnd: { name: 'target' },
    };
    const realizedBy: RelationshipDefinitionDTO = {
        name: 'realizedBy', sysmlName: 'RealizedBy', label: 'Realized by', layer: 'implementation', sysmlConstruct: 'allocation def',
        sourceEnd: { name: 'a' }, targetEnd: { name: 'b' },
    };
    const file = 'model/catalog/arm.sysml';
    const source = 'package Sys {\n    allocation def RealizedBy { end a; end b; }\n'
        + '    action root { action plan; }\n'
        + '    part def Arm {\n        part ctrl;\n        part drives { part shoulder; }\n    }\n'
        + '    part def Cell { part arm : Arm; }\n'
        + '    part armHw { part board; }\n}\n';
    const at = (id: string, construct: MemoElement['construct'], owner?: string, extra: Partial<MemoElement> = {}): MemoElement =>
        ({ ...element(id, 'MemoPart', file, 'Sys'), construct, shortName: id.split('::').pop(), ...(owner ? { owner } : {}), ...extra });
    const elements = [
        at('Sys', 'package'),
        at('Sys::root', 'action', 'Sys'), at('Sys::root::plan', 'action', undefined, { parentAction: 'Sys::root' }),
        at('Sys::Arm', 'part', 'Sys', { isDefinition: true }),
        at('Sys::Arm::ctrl', 'part', 'Sys::Arm'), at('Sys::Arm::drives', 'part', 'Sys::Arm'),
        at('Sys::Arm::drives::shoulder', 'part', 'Sys::Arm::drives'),
        at('Sys::Cell', 'part', 'Sys', { isDefinition: true }), at('Sys::Cell::arm', 'part', 'Sys::Cell'),
        at('Sys::armHw', 'part', 'Sys'), at('Sys::armHw::board', 'part', 'Sys::armHw'),
    ];
    const arm = (written: string) => written.slice(written.indexOf('part def Arm'), written.indexOf('part def Cell'));

    it('writes an allocation from a function to a part in the definition that holds the part, by short paths', async () => {
        writeProjectFile(file, source);
        const result = await writeRelationship(
            request({ type: 'allocatedTo', sourceId: 'Sys::root::plan', targetId: 'Sys::Arm::drives::shoulder' }),
            allocate, model(elements), options());
        expect(result.error).toBeUndefined();
        expect(arm(readProjectFile(file))).toContain('        allocate root.plan to drives.shoulder;\n    }');
    });

    it('writes a realization of the definition itself as `self`', async () => {
        writeProjectFile(file, source);
        const result = await writeRelationship(
            request({ type: 'realizedBy', sourceId: 'Sys::Arm', targetId: 'Sys::armHw' }),
            realizedBy, model(elements), options());
        expect(result.error).toBeUndefined();
        expect(arm(readProjectFile(file))).toMatch(/ {8}allocation : RealizedBy allocate self to armHw;\n {4}\}/);
    });

    it('writes a realization of a part in the definition to a part outside it', async () => {
        writeProjectFile(file, source);
        const result = await writeRelationship(
            request({ type: 'realizedBy', sourceId: 'Sys::Arm::ctrl', targetId: 'Sys::armHw::board' }),
            realizedBy, model(elements), options());
        expect(result.error).toBeUndefined();
        expect(arm(readProjectFile(file))).toMatch(/allocation : RealizedBy allocate ctrl to armHw\.board;\n {4}\}/);
    });

    it('writes a connection from an element of another package to a feature of a definition inside the definition', async () => {
        // The Context page's link (an actor of a shared package to a system in the system of systems): pinned here,
        // fixed since phase 10.
        const link: RelationshipDefinitionDTO = {
            name: 'link', sysmlName: 'Link', label: 'Link', layer: 'logical', sourceEnd: { name: 'a' }, targetEnd: { name: 'b' },
        };
        const two = 'package Shared {\n    part operator;\n}\npackage Sys {\n    connection def Link { end a; end b; }\n'
            + '    part def Cell {\n        part arm;\n    }\n}\n';
        writeProjectFile(file, two);
        const on = (id: string, pkg: string, owner?: string, extra: Partial<MemoElement> = {}): MemoElement =>
            ({ ...element(id, 'MemoPart', file, pkg), shortName: id.split('::').pop(), ...(owner ? { owner } : {}), ...extra });
        const result = await writeRelationship(
            request({ type: 'link', sourceId: 'Shared::operator', targetId: 'Sys::Cell::arm', owningFile: file }),
            link, model([on('Shared::operator', 'Shared'), on('Sys::Cell', 'Sys', undefined, { isDefinition: true }), on('Sys::Cell::arm', 'Sys', 'Sys::Cell')]), options());
        expect(result.error).toBeUndefined();
        expect(readProjectFile(file)).toContain('        part arm;\n        connection operatorToArm : Link connect Shared::operator to arm;\n    }\n');
    });

    it('refuses a link between two definitions\' parts, which no definition features, and writes nothing', async () => {
        writeProjectFile(file, source);
        const result = await writeRelationship(
            request({ type: 'allocatedTo', sourceId: 'Sys::Arm::ctrl', targetId: 'Sys::Cell::arm' }),
            allocate, model(elements), options());
        expect(result.success).toBe(false);
        expect(result.error).toMatch(/no definition features both ends/);
        expect(readProjectFile(file)).toBe(source);
    });
});

// ─── Ownership policy ───────────────────────────────────────────────────────

describe('resolveRelationshipPlacement', () => {
    const controller = element('controller', 'SoftwareComponent', 'model/catalog/architecture.sysml', 'Pump');
    const requirement = element('sr104', 'SoftwareRequirement', 'model/catalog/requirements.sysml', 'Pump');

    it('1 — honours an explicitly requested file', () => {
        writeProjectFile('model/catalog/links.sysml', 'package links {}\n');
        const placement = resolveRelationshipPlacement(
            request({ owningFile: 'model/catalog/links.sysml' }),
            model([controller, requirement]), options());
        expect(placement).toEqual({ file: 'model/catalog/links.sysml', reason: 'requested', willCreate: false });
    });

    it('1 — ignores a requested file that is not writable', () => {
        const placement = resolveRelationshipPlacement(
            request({ owningFile: '../escape.sysml' }),
            model([controller, requirement]), options());
        expect(placement.reason).not.toBe('requested');
    });

    it('2 — uses the active package\'s designated relationship file', () => {
        writeProjectFile('model/catalog/pump_links.sysml', 'package pump_links {}\n');
        const placement = resolveRelationshipPlacement(
            request(), model([controller, requirement]),
            options({ designatedFiles: { Pump: 'model/catalog/pump_links.sysml' } }));
        expect(placement.file).toBe('model/catalog/pump_links.sysml');
        expect(placement.reason).toBe('designated-package-file');
    });

    it('3 — uses an existing relationships file in the common package', () => {
        writeProjectFile('model/catalog/relationships.sysml', 'package rels {}\n');
        const placement = resolveRelationshipPlacement(
            request(), model([controller, requirement]), options());
        expect(placement.file).toBe('model/catalog/relationships.sysml');
        expect(placement.reason).toBe('common-package-file');
    });

    it('3 — falls back to the source element file within the common package', () => {
        writeProjectFile('model/catalog/architecture.sysml', 'package arch {}\n');
        writeProjectFile('model/catalog/requirements.sysml', 'package reqs {}\n');
        const placement = resolveRelationshipPlacement(
            request(), model([controller, requirement]), options());
        expect(placement.file).toBe('model/catalog/architecture.sysml');
        expect(placement.reason).toBe('source-element-file');
    });

    it('4 — uses the configured canonical file when it exists', () => {
        writeProjectFile('model/links.sysml', 'package links {}\n');
        const placement = resolveRelationshipPlacement(
            request(),
            // Endpoints in unrelated trees with nothing writable in common.
            model([
                element('controller', 'SoftwareComponent', 'a/architecture.sysml'),
                element('sr104', 'SoftwareRequirement', 'b/requirements.sysml'),
            ]),
            options({ canonicalFile: 'model/links.sysml' }));
        expect(placement.file).toBe('model/links.sysml');
        expect(placement.reason).toBe('canonical-file');
    });

    it('5 — creates the canonical file only as a last resort', () => {
        const placement = resolveRelationshipPlacement(
            request(),
            model([
                element('controller', 'SoftwareComponent', 'a/architecture.sysml'),
                element('sr104', 'SoftwareRequirement', 'b/requirements.sysml'),
            ]),
            options());
        expect(placement.file).toBe(CANONICAL_RELATIONSHIP_FILE);
        expect(placement.reason).toBe('canonical-file-created');
        expect(placement.willCreate).toBe(true);
    });

    it('never places a relationship in the presentation section', () => {
        // Both endpoints are declared inside views/ — placement must escape it.
        const placement = resolveRelationshipPlacement(
            request(),
            model([
                element('controller', 'SoftwareComponent', 'model/views/logical_view.sysml'),
                element('sr104', 'SoftwareRequirement', 'model/views/logical_view.sysml'),
            ]),
            options());
        expect(placement.file).not.toContain('views');
        expect(placement.file).toBe(CANONICAL_RELATIONSHIP_FILE);
    });

    it('is deterministic across repeated calls', () => {
        writeProjectFile('model/catalog/relationships.sysml', 'package rels {}\n');
        const args = [request(), model([controller, requirement]), options()] as const;
        const first = resolveRelationshipPlacement(...args);
        const second = resolveRelationshipPlacement(...args);
        const third = resolveRelationshipPlacement(...args);
        expect(second).toEqual(first);
        expect(third).toEqual(first);
    });
});

// ─── ID and declaration generation ──────────────────────────────────────────

describe('generateRelationshipId', () => {
    it('produces an explicit, stable, readable ID', () => {
        expect(generateRelationshipId('satisfiedBy', 'controller', 'sr104', []))
            .toBe('controllerToSr104');
    });

    it('is stable for the same inputs', () => {
        const a = generateRelationshipId('satisfiedBy', 'controller', 'sr104', []);
        const b = generateRelationshipId('satisfiedBy', 'controller', 'sr104', []);
        expect(a).toBe(b);
    });

    it('uniquifies against IDs already in the model', () => {
        expect(generateRelationshipId('satisfiedBy', 'controller', 'sr104', ['controllerToSr104']))
            .toBe('controllerToSr1042');
    });

    it('is a lowerCamelCase name of the ends, by their last segment', () => {
        // An endpoint is a qualified id, so it contributes its last segment:
        // the generated name says which elements it joins, not where they live.
        expect(generateRelationshipId('traces.to', 'a-b', 'c::d', []))
            .toBe('aBToD');
    });
});

describe('generateRelationshipDeclaration', () => {
    it('renders a typed connection usage with positional ends', () => {
        expect(generateRelationshipDeclaration('rel_1', satisfiedBy, 'controller', 'sr104'))
            .toBe('connection rel_1 : SatisfiedBy connect controller to sr104;');
    });

    it('persists an optional transported-item label on the connector', () => {
        expect(generateRelationshipDeclaration('rel_1', satisfiedBy, 'controller', 'sr104', 'Alarm status'))
            .toContain('attribute transportedItem = "Alarm status";');
    });

    it('writes a native satisfaction with the SysML order, not a connection usage', () => {
        expect(generateRelationshipDeclaration('rel_1', nativeSatisfiedBy, 'sr104', 'controller'))
            .toBe('satisfy sr104 by controller;');
    });
});

// ─── Writing ────────────────────────────────────────────────────────────────

describe('writeRelationship', () => {
    const controller = element('controller', 'SoftwareComponent', 'model/catalog/architecture.sysml', 'Pump');
    const requirement = element('sr104', 'SoftwareRequirement', 'model/catalog/architecture.sysml', 'Pump');

    it('writes a typed relationship usage into project SysML', async () => {
        writeProjectFile('model/catalog/architecture.sysml',
            'package Pump {\n    part controller : SoftwareComponent;\n    requirement sr104 : SoftwareRequirement;\n}\n');

        const result = await writeRelationship(
            request(), satisfiedBy, model([controller, requirement]), options());

        expect(result.success).toBe(true);
        expect(result.sourceFile).toBe('model/catalog/architecture.sysml');
        expect(result.relationshipId).toBe('controllerToSr104');

        const written = readProjectFile('model/catalog/architecture.sysml');
        expect(written).toContain(
            'connection controllerToSr104 : SatisfiedBy connect controller to sr104;');
    });

    it('reports the file it chose', async () => {
        writeProjectFile('model/catalog/architecture.sysml', PUMP);
        const result = await writeRelationship(
            request(), satisfiedBy, model([controller, requirement]), options());
        expect(result.sourceFile).toBe('model/catalog/architecture.sysml');
        expect(result.placementReason).toBe('source-element-file');
    });

    it('writes native satisfy syntax and rebuilds it as the same trace edge', async () => {
        writeProjectFile('model/catalog/architecture.sysml', [
            'package Pump {',
            '    part controller : SoftwareComponent;',
            '    requirement sr104 : SoftwareRequirement;',
            '}',
            '',
        ].join('\n'));

        const result = await writeRelationship(
            request({ sourceId: 'sr104', targetId: 'controller', direction: 'incoming' }),
            nativeSatisfiedBy, model([controller, requirement]), options());
        expect(result).toMatchObject({
            success: true,
            notation: 'satisfy',
            declaration: 'satisfy sr104 by controller;',
        });
        expect(result.relationshipId).toBeUndefined();

        const written = readProjectFile('model/catalog/architecture.sysml');
        expect(written).toContain('satisfy sr104 by controller;');
        expect(written).not.toContain('connection controllerToSr');

        const rebuiltModel = await rebuilt('model/catalog/architecture.sysml');
        expect(rebuiltModel.relationships).toContainEqual(expect.objectContaining({
            type: 'satisfiedBy',
            sourceId: 'Pump::sr104', targetId: 'Pump::controller',
            sourceEnd: 'requiredElement', targetEnd: 'satisfyingElement',
        }));
    });

    it('writes `verify` into the case\'s objective, making the objective when the case has none', async () => {
        writeProjectFile('model/catalog/architecture.sysml', [
            'package Pump {',
            '    requirement sr104 : SoftwareRequirement;',
            '    requirement sr105 : SoftwareRequirement;',
            '    verification vcStop : CaseDef {',
            '    }',
            '}',
            '',
        ].join('\n'));
        const verifiedBy: RelationshipDefinitionDTO = { name: 'verifiedBy', sysmlName: 'VerifiedBy', label: 'Verified by', layer: 'core', nativeKeyword: 'verify',
            sourceEnd: { name: 'verificationTarget' }, targetEnd: { name: 'verificationCase' } };
        const elements = [
            { ...element('Pump::sr104', 'SoftwareRequirement', 'model/catalog/architecture.sysml', 'Pump'), construct: 'requirement' },
            { ...element('Pump::sr105', 'SoftwareRequirement', 'model/catalog/architecture.sysml', 'Pump'), construct: 'requirement' },
            { ...element('Pump::vcStop', 'CaseDef', 'model/catalog/architecture.sysml', 'Pump'), construct: 'verification' },
        ] as MemoElement[];
        const first = await writeRelationship(request({ type: 'verifiedBy', sourceId: 'Pump::sr104', targetId: 'Pump::vcStop' }), verifiedBy, model(elements), options());
        expect(first, first.error).toMatchObject({ success: true, notation: 'verify', declaration: 'verify sr104;' });
        expect(readProjectFile('model/catalog/architecture.sysml')).toContain('objective { verify sr104; }');
        const second = await writeRelationship(request({ type: 'verifiedBy', sourceId: 'Pump::sr105', targetId: 'Pump::vcStop' }), verifiedBy, model(elements), options());
        expect(second.success, second.error).toBe(true);
        const written = readProjectFile('model/catalog/architecture.sysml');
        expect(written.match(/objective/g)).toHaveLength(1);
        expect(written).toMatch(/objective \{[^}]*verify sr104;[^}]*verify sr105;/);
        const again = await writeRelationship(request({ type: 'verifiedBy', sourceId: 'Pump::sr105', targetId: 'Pump::vcStop' }), verifiedBy, model(elements), options());
        expect(again).toMatchObject({ success: false, error: expect.stringContaining('already verifies') });
        const rebuiltModel = await rebuilt('model/catalog/architecture.sysml');
        expect(rebuiltModel.relationships.filter(relationship => relationship.type === 'verifiedBy').map(relationship => [relationship.sourceId, relationship.targetId]))
            .toEqual(expect.arrayContaining([['Pump::sr104', 'Pump::vcStop'], ['Pump::sr105', 'Pump::vcStop']]));
    });

    it('writes an element that is not a requirement as the case\'s subject, which SysML\'s `verify` cannot name', async () => {
        writeProjectFile('model/catalog/architecture.sysml', [
            'package Pump {',
            '    part controller : SoftwareComponent;',
            '    part alarm : SoftwareComponent;',
            '    verification vcStop : CaseDef {',
            '    }',
            '}',
            '',
        ].join('\n'));
        const verifiedBy: RelationshipDefinitionDTO = { name: 'verifiedBy', sysmlName: 'VerifiedBy', label: 'Verified by', layer: 'core', nativeKeyword: 'verify',
            sourceEnd: { name: 'verificationTarget' }, targetEnd: { name: 'verificationCase' } };
        const elements = [
            { ...element('Pump::controller', 'SoftwareComponent', 'model/catalog/architecture.sysml', 'Pump'), construct: 'part' },
            { ...element('Pump::alarm', 'SoftwareComponent', 'model/catalog/architecture.sysml', 'Pump'), construct: 'part' },
            { ...element('Pump::vcStop', 'CaseDef', 'model/catalog/architecture.sysml', 'Pump'), construct: 'verification' },
        ] as MemoElement[];
        const first = await writeRelationship(request({ type: 'verifiedBy', sourceId: 'Pump::controller', targetId: 'Pump::vcStop' }), verifiedBy, model(elements), options());
        expect(first, first.error).toMatchObject({ success: true, notation: 'verify', declaration: 'subject verified : Base::Anything[*] = (controller);' });
        expect(readProjectFile('model/catalog/architecture.sysml')).not.toContain('objective');
        const second = await writeRelationship(request({ type: 'verifiedBy', sourceId: 'Pump::alarm', targetId: 'Pump::vcStop' }), verifiedBy, model(elements), options());
        expect(second).toMatchObject({ success: false, error: expect.stringContaining('already names its subject') });
        const rebuiltModel = await rebuilt('model/catalog/architecture.sysml');
        expect(rebuiltModel.relationships.filter(relationship => relationship.type === 'verifiedBy').map(relationship => [relationship.sourceId, relationship.targetId]))
            .toEqual([['Pump::controller', 'Pump::vcStop']]);
    });

    it('preserves comments, imports and unrelated declarations', async () => {
        const original = [
            '// Top-of-file note that must survive.',
            'package Pump {',
            '    private import memo_core::*;',
            '',
            '    doc /* The controller drives the pump motor. */',
            '    part controller : SoftwareComponent;',
            '',
            '    // A trailing comment about the requirement.',
            '    requirement sr104 : SoftwareRequirement;',
            '}',
            '',
        ].join('\n');
        writeProjectFile('model/catalog/architecture.sysml', original);

        const result = await writeRelationship(
            request(), satisfiedBy, model([controller, requirement]), options());
        expect(result.success).toBe(true);

        const written = readProjectFile('model/catalog/architecture.sysml');
        expect(written).toContain('// Top-of-file note that must survive.');
        expect(written).toContain('private import memo_core::*;');
        expect(written).toContain('doc /* The controller drives the pump motor. */');
        expect(written).toContain('// A trailing comment about the requirement.');
        // Everything that was there before is still there, in order.
        const originalLines = original.split('\n').filter(l => l.trim());
        const writtenLines = written.split('\n').filter(l => l.trim());
        for (const line of originalLines) expect(writtenLines).toContain(line);
    });

    it('matches the indentation of existing members', async () => {
        writeProjectFile('model/catalog/architecture.sysml',
            'package Pump {\n        part controller : SoftwareComponent;\n        requirement sr104 : SoftwareRequirement;\n}\n');
        await writeRelationship(request(), satisfiedBy, model([controller, requirement]), options());
        const written = readProjectFile('model/catalog/architecture.sysml');
        expect(written).toContain('        connection controllerToSr104');
    });

    it('places a relationship in the canonical file when no element file suits', () => {
        const placement = resolveRelationshipPlacement(
            request(),
            model([
                element('controller', 'SoftwareComponent', 'a/architecture.sysml'),
                element('sr104', 'SoftwareRequirement', 'b/requirements.sysml'),
            ]),
            options());
        expect(placement.file).toBe(CANONICAL_RELATIONSHIP_FILE);
    });

    it('never modifies an installed ontology file', async () => {
        const ontologyRoot = resolve(projectRoot, 'vendor/ontology');
        const ontologyFile = 'vendor/ontology/relationships.sysml';
        const untouched = 'package ontology_rels {\n    connection def SatisfiedBy;\n}\n';
        writeProjectFile(ontologyFile, untouched);

        const result = await writeRelationship(
            request({ owningFile: ontologyFile }), satisfiedBy,
            model([controller, requirement]),
            options({ ontologyRoots: [ontologyRoot] }));

        // The write is redirected, and the ontology file is byte-identical.
        expect(result.sourceFile).not.toBe(ontologyFile);
        expect(readProjectFile(ontologyFile)).toBe(untouched);
    });

    it('never writes into the view presentation section', async () => {
        const viewFile = 'model/views/logical_view.sysml';
        const untouched = 'package logical_view {\n    view logicalView : DiagramView;\n}\n';
        writeProjectFile(viewFile, untouched);

        const result = await writeRelationship(
            request({ owningFile: viewFile }), satisfiedBy,
            model([controller, requirement]), options());

        expect(result.sourceFile).not.toBe(viewFile);
        expect(readProjectFile(viewFile)).toBe(untouched);
    });

    it('leaves the file untouched when the target does not parse', async () => {
        const broken = 'package Pump {\n    part controller : ;;;\n';
        writeProjectFile('model/catalog/architecture.sysml', broken);

        const result = await writeRelationship(
            request(), satisfiedBy, model([controller, requirement]), options());

        expect(result.success).toBe(false);
        expect(result.error).toContain('cannot be edited');
        expect(readProjectFile('model/catalog/architecture.sysml')).toBe(broken);
    });

    it('fails cleanly when the target file declares no package', async () => {
        writeProjectFile('model/catalog/architecture.sysml', '// only a comment\n');
        const result = await writeRelationship(
            request(), satisfiedBy, model([controller, requirement]), options());
        expect(result.success).toBe(false);
        expect(result.error).toContain('no package');
    });

    it('leaves no temp files behind', async () => {
        writeProjectFile('model/catalog/architecture.sysml', PUMP);
        await writeRelationship(request(), satisfiedBy, model([controller, requirement]), options());
        expect(existsSync(resolve(projectRoot, `model/catalog/architecture.sysml.${process.pid}.tmp`))).toBe(false);
    });

    it('writes a second relationship alongside the first', async () => {
        writeProjectFile('model/catalog/architecture.sysml', PUMP);
        const state = model([controller, requirement, element('sr105', 'SoftwareRequirement', 'model/catalog/architecture.sysml')]);

        const first = await writeRelationship(request(), satisfiedBy, state, options());
        const second = await writeRelationship(
            request({ targetId: 'sr105' }), satisfiedBy, state, options());

        expect(first.success && second.success).toBe(true);
        const written = readProjectFile('model/catalog/architecture.sysml');
        expect(written).toContain('controllerToSr104');
        expect(written).toContain('controllerToSr105');
    });
});

// ─── Round trip through the parser and builder ──────────────────────────────

describe('relationship persistence round trip', () => {
    const minimalConfig = {
        modelName: 'test', kinds: {}, relationshipTypes: [], architectureLayers: [], viewpoints: [],
    } as unknown as MEMOConfig;

    it('survives a rebuild with a stable named ID', async () => {
        writeProjectFile('model/catalog/architecture.sysml', [
            'package Pump {',
            '    part controller : SoftwareComponent;',
            '    requirement sr104 : SoftwareRequirement;',
            '}',
            '',
        ].join('\n'));

        const controller = element('controller', 'SoftwareComponent', 'model/catalog/architecture.sysml');
        const requirement = element('sr104', 'SoftwareRequirement', 'model/catalog/architecture.sysml');
        const result = await writeRelationship(
            request(), satisfiedBy, model([controller, requirement]), options());
        expect(result.success).toBe(true);

        // Rebuild from disk exactly as the file watcher would after a restart.
        const rebuild = () => rebuilt('model/catalog/architecture.sysml');

        const first = await rebuild();
        expect(first.relationships).toHaveLength(1);
        expect(first.relationships[0]).toMatchObject({
            id: 'Pump::controllerToSr104',
            shortName: 'controllerToSr104',
            type: 'satisfiedBy',
            sourceId: 'Pump::controller',
            targetId: 'Pump::sr104',
            // The ends come from STUBS' definition by position, and it declares requiredElement first.
            sourceEnd: 'requiredElement',
            targetEnd: 'satisfyingElement',
            named: true,
        });

        // A second rebuild yields the identical ID — it is not positional.
        const second = await rebuild();
        expect(second.relationships[0].id).toBe(first.relationships[0].id);

        // The endpoint elements are still present and untouched.
        expect(second.elements.has('Pump::controller')).toBe(true);
        expect(second.elements.has('Pump::sr104')).toBe(true);
    });

    it('is not persisted to any view, layout or UI sidecar', async () => {
        writeProjectFile('model/catalog/architecture.sysml', PUMP);
        writeProjectFile('model/views/logical_view.sysml', 'package logical_view {\n}\n');
        mkdirSync(resolve(projectRoot, '.memo'), { recursive: true });
        writeProjectFile('.memo/user-diagrams.json', '[]');

        const controller = element('controller', 'SoftwareComponent', 'model/catalog/architecture.sysml');
        const requirement = element('sr104', 'SoftwareRequirement', 'model/catalog/architecture.sysml');
        await writeRelationship(request(), satisfiedBy, model([controller, requirement]), options());

        // The link lives in project SysML and nowhere else.
        expect(readProjectFile('model/catalog/architecture.sysml')).toContain('connection controllerToSr');
        expect(readProjectFile('model/views/logical_view.sysml')).not.toContain('connection');
        expect(readProjectFile('.memo/user-diagrams.json')).toBe('[]');
    });
});

// ─── Deletion ───────────────────────────────────────────────────────────────

describe('removeRelationship', () => {
    const named: MemoRelationship = {
        id: 'rel_satisfiedBy_controller_sr104',
        type: 'satisfiedBy',
        sourceId: 'controller', targetId: 'sr104',
        sourceEnd: 'satisfyingElement', targetEnd: 'requiredElement',
        file: 'model/catalog/architecture.sysml',
        named: true,
    };

    const sourceWithTwoLinks = [
        'package Pump {',
        '    // The controller realizes the dose limiter.',
        '    part controller : SoftwareComponent;',
        '    requirement sr104 : SoftwareRequirement;',
        '    requirement sr105 : SoftwareRequirement;',
        '    connection rel_satisfiedBy_controller_sr104 : SatisfiedBy connect controller to sr104;',
        '    connection rel_satisfiedBy_controller_sr105 : SatisfiedBy connect controller to sr105;',
        '}',
        '',
    ].join('\n');

    it('removes only the named relationship usage', async () => {
        writeProjectFile('model/catalog/architecture.sysml', sourceWithTwoLinks);

        const result = await removeRelationship(named, options());
        expect(result.success).toBe(true);
        expect(result.sourceFile).toBe('model/catalog/architecture.sysml');

        const written = readProjectFile('model/catalog/architecture.sysml');
        expect(written).not.toContain('rel_satisfiedBy_controller_sr104');
        // The sibling relationship is untouched.
        expect(written).toContain('rel_satisfiedBy_controller_sr105');
    });

    it('never deletes either endpoint element', async () => {
        writeProjectFile('model/catalog/architecture.sysml', sourceWithTwoLinks);
        await removeRelationship(named, options());
        const written = readProjectFile('model/catalog/architecture.sysml');
        expect(written).toContain('part controller : SoftwareComponent;');
        expect(written).toContain('requirement sr104 : SoftwareRequirement;');
    });

    it('preserves surrounding comments and formatting', async () => {
        writeProjectFile('model/catalog/architecture.sysml', sourceWithTwoLinks);
        await removeRelationship(named, options());
        const written = readProjectFile('model/catalog/architecture.sysml');
        expect(written).toContain('// The controller realizes the dose limiter.');
        // No blank indented remnant is left where the line used to be.
        expect(written).not.toMatch(/\n[ \t]+\n[ \t]+connection rel_satisfiedBy_controller_sr105/);
    });

    it('returns the removed declaration so the caller can undo it', async () => {
        writeProjectFile('model/catalog/architecture.sysml', sourceWithTwoLinks);
        const result = await removeRelationship(named, options());
        expect(result.removedDeclaration).toBe(
            'connection rel_satisfiedBy_controller_sr104 : SatisfiedBy connect controller to sr104;');
    });

    it('supports undo by recreating the exact declaration', async () => {
        writeProjectFile('model/catalog/architecture.sysml', sourceWithTwoLinks);
        const removed = await removeRelationship(named, options());
        expect(removed.success).toBe(true);

        // An undo restores the name the declaration had.
        const restored = await writeRelationship(
            request({ name: 'rel_satisfiedBy_controller_sr104' }), satisfiedBy,
            model([
                element('controller', 'SoftwareComponent', 'model/catalog/architecture.sysml'),
                element('sr104', 'SoftwareRequirement', 'model/catalog/architecture.sysml'),
            ]),
            options());
        expect(restored.success).toBe(true);
        expect(restored.declaration).toBe(removed.removedDeclaration);
    });

    it('refuses to address an anonymous connection', async () => {
        writeProjectFile('model/catalog/architecture.sysml',
            'package Pump {\n    connection : SatisfiedBy connect satisfyingElement ::> controller to requiredElement ::> sr104;\n}\n');
        const result = await removeRelationship({ ...named, id: 'rel-1', named: undefined }, options());
        expect(result.success).toBe(false);
        expect(result.error).toContain('anonymous');
    });

    it('refuses to touch an installed ontology file', async () => {
        const ontologyRoot = resolve(projectRoot, 'vendor/ontology');
        const untouched = sourceWithTwoLinks;
        writeProjectFile('vendor/ontology/rels.sysml', untouched);

        const result = await removeRelationship(
            { ...named, file: 'vendor/ontology/rels.sysml' },
            options({ ontologyRoots: [ontologyRoot] }));

        expect(result.success).toBe(false);
        expect(readProjectFile('vendor/ontology/rels.sysml')).toBe(untouched);
    });

    it('reports a relationship that is not in the file', async () => {
        writeProjectFile('model/catalog/architecture.sysml', PUMP);
        const result = await removeRelationship(named, options());
        expect(result.success).toBe(false);
        expect(result.error).toContain('not found');
    });

    it('leaves the file parseable after removal', async () => {
        writeProjectFile('model/catalog/architecture.sysml', sourceWithTwoLinks);
        await removeRelationship(named, options());
        await expect(rebuilt('model/catalog/architecture.sysml')).resolves.toBeDefined();
    });
});
