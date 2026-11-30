// ─── Session 7 — authoring write-back on the IR ──────────────────────────────
//
// The exit tests of §6.2, plus the properties of IR identity the write path
// depends on. What is being proven is narrow and worth stating plainly:
//
//   - a write is addressed by IR identity, so two same-named declarations in
//     different namespaces are two different targets;
//   - a write against an identity the current revision does not have fails
//     loudly, rather than editing whatever now answers to the name;
//   - a relationship is written in standard SysML notation — a guarded
//     succession comes out as one, not as a MEMO-flavoured connection;
//   - layout and source are separate stores, and no one action writes both.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { outlineIdentityIndex, outlinesFromHandoff } from '../authoring/outline-source.js';
import {
    indexFromIdentityTable,
    requireIrIdentity,
    StaleIrIdentityError,
    type IrIdentityIndex,
} from '../model/ir-identity.js';
import { compilerConfigured, directoryOutlines, withCompiled } from './helpers/compile-source.js';
import { readdirSync, statSync } from 'node:fs';
import { relative } from 'node:path';
import { modelToDTO } from '../model/semantic.js';
import type { MEMOConfig } from '../model/config.js';
import { saveElementToFile as save, RENAME_IS_TEXT_ONLY } from '../server/persistor.js';
import { writeRelationship, generateRelationshipDeclaration } from '../server/relationship-writer.js';
import { notationFor, renderRelationship } from '../server/sysml-notation.js';
import {
    assertSingleDomainMutation,
    MixedMutationDomainError,
    mutationDomain,
} from '../server/mutation-domain.js';
import { saveViewLayout } from '../server/view-layout-store.js';
import { stripLayout } from '../model/view-layout-block.js';
import type { RelationshipDefinitionDTO } from '../model/relationship-legality.js';
import type { DiagramDTO } from '../model/semantic.js';
import type { DiagramLayout } from '../protocol/messages.js';

const config: MEMOConfig = { modelName: 'write-back' } as MEMOConfig;

// What the fixtures use, declared at the root of the model.
const STUBS = [
    'part def Component { attribute note : ScalarValues::String; attribute feed : ScalarValues::String; }',
    'metadata def MemoIdentity { attribute providedId : ScalarValues::String; attribute label : ScalarValues::String; }',
].join('\n');
const outlines = () => directoryOutlines(projectRoot, STUBS);
const saveElementToFile = (root: string, element: Parameters<typeof save>[1], index?: IrIdentityIndex) =>
    save(root, element, index, outlines());

let projectRoot: string;

beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'memo-write-back-'));
});

afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
});

function writeProjectFile(relativePath: string, contents: string): string {
    const absolute = resolve(projectRoot, relativePath);
    mkdirSync(resolve(absolute, '..'), { recursive: true });
    writeFileSync(absolute, contents, 'utf8');
    return absolute;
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

/** Compile the project on disk and index its identities, which is what a write resolves against. */
async function compile(): Promise<IrIdentityIndex> {
    return withCompiled(
        sysmlFiles().map(filePath => ({ filePath, source: readFileSync(join(projectRoot, filePath), 'utf8') })),
        { config, asGiven: true, stubs: STUBS },
        ({ model, api, root }) => outlineIdentityIndex(outlinesFromHandoff(root, api), model.elements.values(), root),
    );
}

/**
 * Two packages, each declaring a part called `pump`.
 *
 * The whole point of the fixture: under name-based lookup these are one target.
 */
const TWO_NAMESPACES = `package Plant {
    part pump : Component {
        attribute :>> note = "plant";
    }
}
package Spare {
    part pump : Component {
        attribute :>> note = "spare";
    }
}
`;

// ─── Identity ───────────────────────────────────────────────────────────────

describe.runIf(compilerConfigured)('IR identity', () => {
    it('round-trips through the compact table shipped to a client', async () => {
        // The table is element → identity; the index a server rebuilds from it
        // must address the same declarations.
        writeProjectFile('model/plant.sysml', TWO_NAMESPACES);
        const index = await compile();
        const rebuilt = indexFromIdentityTable(index.byMemoElement);
        expect(rebuilt.byMemoElement).toEqual(index.byMemoElement);
        for (const identityId of Object.values(index.byMemoElement)) {
            expect(rebuilt.byIdentity.get(identityId)?.identity)
                .toEqual(index.byIdentity.get(identityId)?.identity);
        }
    });


    it('rejects an identity the current revision does not have', async () => {
        writeProjectFile('model/plant.sysml', TWO_NAMESPACES);
        const index = await compile();
        expect(() => requireIrIdentity(index, 'file:///gone#members[9]:PartUsage'))
            .toThrow(StaleIrIdentityError);
    });

    it('rejects an identity that now names a different element', async () => {
        writeProjectFile('model/plant.sysml', TWO_NAMESPACES);
        const index = await compile();
        const [elementId, identityId] = Object.entries(index.byMemoElement)[0];
        expect(() => requireIrIdentity(index, identityId, `${elementId}-other`))
            .toThrow(/not "\S+-other"/);
    });

});

// ─── Element write-back ─────────────────────────────────────────────────────

describe.runIf(compilerConfigured)('element write-back', () => {
    it('writes a USAGE when the caller holds a kind\u2019s declaration construct', async () => {
        writeProjectFile('model/plant.sysml', 'package Plant {\n}\n');

        // `sysmlConstruct` on a kind definition is `part def` — how the KIND is
        // declared. Two call sites passed it straight through as the element's
        // construct, and the generator emitted `part def pump1 : Component`: a
        // new type where an instance was asked for. A typed `construct` is what
        // exposed it; this is what keeps it exposed.
        const result = await saveElementToFile(projectRoot, {
            id: 'pump1',
            kind: 'Component',
            construct: 'part def',
            attributes: {},
            file: 'model/plant.sysml',
        });

        expect(result.success).toBe(true);
        const source = readProjectFile('model/plant.sysml');
        expect(source).toContain('part pump1 : Component');
        expect(source).not.toContain('part def pump1');
    });

    it('edits the declaration the identity names, not its same-named twin', async () => {
        writeProjectFile('model/plant.sysml', TWO_NAMESPACES);
        const index = await compile();
        // One identity, naming exactly one of the two declarations. The regex
        // this replaced was global: editing `pump` rewrote both.
        const identity = index.byMemoElement['Plant::pump'];
        expect(identity).toBeTruthy();

        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::pump', shortName: 'pump',
            kind: 'Component',
            construct: 'part',
            attributes: { note: 'edited' },
            file: 'model/plant.sysml',
            irIdentity: identity,
        }, index);

        expect(result.success).toBe(true);
        expect(result.replaced).toBe(true);
        const source = readProjectFile('model/plant.sysml');
        expect(source).toContain('"edited"');
        // Exactly one of the two declarations changed; the other is intact.
        // Which one is the FIRST: the element index keeps the first definition
        // of a short name and reports the collision, where it used to keep the
        // last and say nothing. Either twin would serve this test's point —
        // that one edit changes one declaration — but only one of them is what
        // the builder actually holds, so the test names it.
        expect(source.match(/note = "/g)).toHaveLength(2);
        expect(source).toContain('"spare"');
        expect(source).not.toContain('"plant"');
    });

    it('edits a label in its annotation, and does not write a second one', async () => {
        writeProjectFile('model/plant.sysml', `package Plant {
    part pump : Component {
        @MemoIdentity { :>> providedId = "P-1"; :>> label = "Old label"; }
    }
}
`);
        const index = await compile();
        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::pump', shortName: 'pump', name: 'Old label', kind: 'Component', construct: 'part',
            attributes: { providedId: 'P-1', label: 'New label' }, file: 'model/plant.sysml',
            irIdentity: index.byMemoElement['Plant::pump'],
        }, index);

        expect(result.success).toBe(true);
        const source = readProjectFile('model/plant.sysml');
        expect(source).toContain('@MemoIdentity { :>> providedId = "P-1"; :>> label = "New label"; }');
        expect(source).not.toContain('Old label');
        expect(source.match(/@MemoIdentity/g)).toHaveLength(1);
    });

    it('changes one attribute where it stands, keeping the head, the identity first and every other line as written', async () => {
        const before = `package Plant {
    part slots : Component[*];
    part pump : Component :> slots {
        @MemoIdentity { :>> providedId = "P-1"; :>> label = "Pump"; }
        attribute :>> note = "before";
        attribute :>> feed = "low";
    }
}
`;
        writeProjectFile('model/plant.sysml', before);
        const index = await compile();
        // As the element page sends it: every attribute, those it did not change in the model's own spelling.
        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::pump', shortName: 'pump', name: 'Pump', kind: 'Component', construct: 'part',
            attributes: { providedId: 'P-1', label: 'Pump', note: 'after', feed: 'LOW', usageType: 'Component' },
            current: { name: 'Pump', attributes: { providedId: 'P-1', label: 'Pump', note: 'before', feed: 'LOW', usageType: 'Component' } },
            file: 'model/plant.sysml', irIdentity: index.byMemoElement['Plant::pump'],
        }, index);
        expect(result.error).toBeUndefined();
        expect(readProjectFile('model/plant.sysml')).toBe(before.replace('note = "before"', 'note = "after"'));
    });

    it('leaves a head that inherits its type, or a direction the model derives, exactly as written on a doc-only save', async () => {
        const before = `package Plant {
    port def Sig;
    action f { action g; }
    action s :> f.g {
    }
    part pump : Component {
        port p : Sig;
    }
}
`;
        writeProjectFile('model/plant.sysml', before);
        const index = await compile();
        // The model reports a kind and a direction the source does not state; the save changes the doc alone.
        for (const [id, construct, extra] of [['Plant::s', 'action', {}], ['Plant::pump::p', 'port', { direction: 'out' as const }]] as const) {
            const held = { name: id.split('::').pop()!, kind: 'Inherited', ...extra, attributes: {} };
            const result = await saveElementToFile(projectRoot, {
                id, shortName: id.split('::').pop(), construct, file: 'model/plant.sysml', ...held, doc: 'Explained.',
                current: { ...held, doc: '' }, irIdentity: index.byMemoElement[id],
            }, index);
            expect(result.error).toBeUndefined();
        }
        const written = readProjectFile('model/plant.sysml');
        expect(written).toContain('\n    action s :> f.g {\n');
        expect(written).toContain('\n        port p : Sig {\n');
        expect(written.match(/doc \/\* Explained\. \*\//g)).toHaveLength(2);
    });

    it('adds a new attribute after the identity annotation, as `attribute :>> x = …`', async () => {
        writeProjectFile('model/plant.sysml', `package Plant {
    part pump : Component {
        @MemoIdentity { :>> label = "Pump"; }
        part seal;
    }
}
`);
        const index = await compile();
        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::pump', shortName: 'pump', name: 'Pump', kind: 'Component', construct: 'part',
            attributes: { label: 'Pump', note: 'new' }, file: 'model/plant.sysml', irIdentity: index.byMemoElement['Plant::pump'],
        }, index);
        expect(result.error).toBeUndefined();
        expect(readProjectFile('model/plant.sysml')).toBe(`package Plant {
    part pump : Component {
        @MemoIdentity { :>> label = "Pump"; }
        attribute :>> note = "new";
        part seal;
    }
}
`);
    });

    it('keeps a port\'s direction and conjugation when an edit does not state them', async () => {
        writeProjectFile('model/plant.sysml', `package Plant {
    port def Sig;
    part pump : Component {
        in port supplyIn : ~Sig {
            @MemoIdentity { :>> label = "Feed"; }
        }
        out port outletOut : Sig;
    }
}
`);
        const index = await compile();
        for (const [name, label] of [['supplyIn', 'Supply'], ['outletOut', 'Outlet']]) {
            const result = await saveElementToFile(projectRoot, {
                id: `Plant::pump::${name}`, shortName: name, name: label, kind: 'Sig', construct: 'port',
                attributes: { label }, file: 'model/plant.sysml', irIdentity: index.byMemoElement[`Plant::pump::${name}`],
            }, index);
            expect(result.error).toBeUndefined();
        }
        const source = readProjectFile('model/plant.sysml');
        expect(source).toMatch(/\n {8}in port supplyIn : ~Sig \{/);
        expect(source).toMatch(/\n {8}out port outletOut : Sig \{/);
    });

    it('leaves comments and neighbouring declarations untouched', async () => {
        writeProjectFile('model/plant.sysml', `package Plant {
    // a comment that mentions pump and must survive
    part motor : Component;
    part pump : Component {
        attribute :>> note = "before";
    }
    part valve : Component;
}
`);
        const index = await compile();
        const identity = index.byMemoElement['Plant::pump'];
        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::pump', shortName: 'pump', kind: 'Component', construct: 'part',
            attributes: { note: 'after' }, file: 'model/plant.sysml', irIdentity: identity,
        }, index);

        expect(result.success).toBe(true);
        const source = readProjectFile('model/plant.sysml');
        expect(source).toContain('// a comment that mentions pump and must survive');
        expect(source).toContain('part motor : Component;');
        expect(source).toContain('part valve : Component;');
        expect(source).toContain('"after"');
    });

    it('fails loudly on a stale identity rather than editing by name', async () => {
        writeProjectFile('model/plant.sysml', TWO_NAMESPACES);
        const index = await compile();
        const before = readProjectFile('model/plant.sysml');

        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::pump', shortName: 'pump', kind: 'Component', construct: 'part',
            attributes: { note: 'edited' }, file: 'model/plant.sysml',
            irIdentity: `file://${projectRoot}/model/plant.sysml#members[7]:PartUsage`,
        }, index);

        expect(result.success).toBe(false);
        expect(result.stale).toBe(true);
        expect(result.error).toMatch(/not in the current model revision/);
        expect(readProjectFile('model/plant.sysml')).toBe(before);
    });

    it('still addresses its declaration after an insertion above it', async () => {
        writeProjectFile('model/plant.sysml', TWO_NAMESPACES);
        const index = await compile();
        const identity = index.byMemoElement['Plant::pump'];

        // Someone else prepends a declaration. A position-based address would
        // now name the newcomer; a name-based one still names `Plant::pump`.
        writeProjectFile('model/plant.sysml', `package Inserted {\n    part feeder : Component;\n}\n${TWO_NAMESPACES}`);

        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::pump', shortName: 'pump', kind: 'Component', construct: 'part',
            attributes: { note: 'edited' }, file: 'model/plant.sysml', irIdentity: identity,
        }, index);

        expect(result.error).toBeUndefined();
        expect(result.success).toBe(true);
        const source = readProjectFile('model/plant.sysml');
        expect(source).toContain('part feeder : Component;');
        expect(source).toContain('"edited"');
        expect(source).toContain('"spare"');
    });

    it('fails loudly when the declaration it named was renamed underneath it', async () => {
        writeProjectFile('model/plant.sysml', TWO_NAMESPACES);
        const index = await compile();
        const identity = index.byMemoElement['Plant::pump'];

        writeProjectFile('model/plant.sysml', TWO_NAMESPACES.replace('part pump', 'part mainPump'));
        const before = readProjectFile('model/plant.sysml');

        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::pump', shortName: 'pump', kind: 'Component', construct: 'part',
            attributes: { note: 'edited' }, file: 'model/plant.sysml', irIdentity: identity,
        }, index);

        expect(result.success).toBe(false);
        expect(result.stale).toBe(true);
        expect(result.error).toMatch(/no declaration in the file has that name now/);
        expect(readProjectFile('model/plant.sysml')).toBe(before);
    });

    it('refuses a quoted identity when no revision is available to resolve it', async () => {
        writeProjectFile('model/plant.sysml', TWO_NAMESPACES);
        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::pump', shortName: 'pump', kind: 'Component', construct: 'part',
            file: 'model/plant.sysml', irIdentity: 'file:///x#members[0]:PartUsage',
        });
        expect(result.success).toBe(false);
        expect(result.stale).toBe(true);
    });

    it('appends a genuinely new element and leaves the existing ones alone', async () => {
        writeProjectFile('model/plant.sysml', TWO_NAMESPACES);
        const index = await compile();
        const result = await saveElementToFile(projectRoot, {
            id: 'newPump', kind: 'Component', construct: 'part', file: 'model/plant.sysml',
        }, index);

        expect(result.success).toBe(true);
        expect(result.replaced).toBeFalsy();
        const source = readProjectFile('model/plant.sysml');
        expect(source).toContain('newPump');
        expect(source).toContain('"plant"');
        expect(source).toContain('"spare"');
    });

    it('refuses a declaration rename that does not declare what it is renaming', async () => {
        writeProjectFile('model/plant.sysml', TWO_NAMESPACES);
        const index = await compile();
        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::pumpRenamed', shortName: 'pumpRenamed', kind: 'Component', construct: 'part',
            file: 'model/plant.sysml', irIdentity: index.byMemoElement['Plant::pump'],
        }, index);
        expect(result.success).toBe(false);
        expect(result.stale).toBe(true);
    });

    it('says a rename is a text edit rather than implying references follow', async () => {
        writeProjectFile('model/plant.sysml', `package Plant {
    part pump : Component;
    part tank : Component {
        attribute :>> feed = "pump";
    }
}
`);
        const index = await compile();
        const identity = index.byMemoElement['Plant::pump'];

        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::pumpRenamed', shortName: 'pumpRenamed', renamedFrom: 'Plant::pump', kind: 'Component', construct: 'part',
            file: 'model/plant.sysml', irIdentity: identity,
        }, index);

        expect(result.success).toBe(true);
        expect(result.warnings?.[0]).toEqual({ code: 'rename-is-text-only', message: RENAME_IS_TEXT_ONLY });
        // The reference is deliberately *not* updated — that needs the linker.
        expect(readProjectFile('model/plant.sysml')).toContain('feed = "pump"');
    });

    it('finds a renamed element by its old id when the write quotes no identity, and renames it in place', async () => {
        writeProjectFile('model/plant.sysml', TWO_NAMESPACES);
        const index = await compile();

        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::pumpRenamed', shortName: 'pumpRenamed', renamedFrom: 'Plant::pump', kind: 'Component', construct: 'part',
            file: 'model/plant.sysml',
        }, index);

        expect(result.success).toBe(true);
        const source = readProjectFile('model/plant.sysml');
        expect(source.match(/part pumpRenamed\b/g)).toHaveLength(1);
        // Spare's pump is another element of the same name and stays.
        expect(source.match(/part pump\b/g)).toHaveLength(1);
        expect(source).toMatch(/package Spare \{\s*part pump\b/);
    });

    it('edits a label the file already states when the name changes, with the declared name', async () => {
        writeProjectFile('model/plant.sysml', `package Plant {
    part pump : Component {
        @MemoIdentity { :>> label = "Pump"; }
    }
}
`);
        const index = await compile();

        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::feedPump', shortName: 'feedPump', renamedFrom: 'Plant::pump', name: 'Feed pump', kind: 'Component', construct: 'part',
            file: 'model/plant.sysml',
        }, index);

        expect(result.success).toBe(true);
        const source = readProjectFile('model/plant.sysml');
        expect(source).toContain('label = "Feed pump"');
        expect(source).not.toContain('label = "Pump"');
        expect(source.match(/@MemoIdentity/g)).toHaveLength(1);
    });

    it('never writes source that does not parse', async () => {
        writeProjectFile('model/plant.sysml', TWO_NAMESPACES);
        const index = await compile();
        const identity = index.byMemoElement['Plant::pump'];
        const before = readProjectFile('model/plant.sysml');

        const result = await saveElementToFile(projectRoot, {
            id: 'Plant::not a legal name', shortName: 'not a legal name', renamedFrom: 'Plant::pump', kind: 'Component', construct: 'part',
            file: 'model/plant.sysml', irIdentity: identity,
        }, index);

        expect(result.success).toBe(false);
        expect(result.error).toMatch(/not accepted|did not parse/);
        expect(readProjectFile('model/plant.sysml')).toBe(before);
    });
});

// ─── Notation ───────────────────────────────────────────────────────────────

const succession: RelationshipDefinitionDTO = {
    name: 'succession',
    sysmlName: 'SuccessionUsage',
    label: 'Succession',
    layer: 'behavior',
    sourceEnd: { name: 'first' },
    targetEnd: { name: 'then' },
};

const satisfiedBy: RelationshipDefinitionDTO = {
    name: 'satisfiedBy',
    sysmlName: 'SatisfiedBy',
    label: 'Satisfied By',
    layer: 'requirements',
    sourceEnd: { name: 'satisfyingElement', type: 'MemoPart' },
    targetEnd: { name: 'requiredElement', type: 'VerifiableElement' },
};

describe('SysML notation', () => {
    it('writes a succession in the language production, not as a connection', () => {
        expect(notationFor(succession)).toBe('succession');
        expect(renderRelationship({ id: 'rel_1', definition: succession, sourceId: 'a', targetId: 'b' }))
            .toBe('succession first a then b;');
    });

    it('puts the guard on the first step, where SysML puts it', () => {
        expect(generateRelationshipDeclaration('rel_1', succession, 'routeOrder', 'processOrder', undefined, 'true'))
            .toBe('succession first routeOrder if true then processOrder;');
    });

    it('still writes an ontology-defined relationship as a typed connection', () => {
        expect(notationFor(satisfiedBy)).toBe('connection');
        expect(generateRelationshipDeclaration('rel_1', satisfiedBy, 'controller', 'sr104'))
            .toBe('connection rel_1 : SatisfiedBy connect controller to sr104;');
    });

    it.runIf(compilerConfigured)('the selected compiler accepts every notation it emits', async () => {
        const forms = [
            renderRelationship({ id: 'r1', definition: succession, sourceId: 'a', targetId: 'b', guard: 'true' }),
            renderRelationship({ id: 'r2', definition: satisfiedBy, sourceId: 'a', targetId: 'b' }),
        ];
        for (const declaration of forms) {
            await withCompiled([{ filePath: 'p.sysml', source: `package P {\n    action def Order {\n        action a;\n        action b;\n        ${declaration}\n    }\n    connection def SatisfiedBy { end satisfyingElement; end requiredElement; }\n}\n` }],
                { config }, () => undefined);
        }
    });
});

// ─── Relationship write-back ────────────────────────────────────────────────

describe.runIf(compilerConfigured)('relationship write-back', () => {
    /** Elements keyed the way the builder keys them: by qualified id. */
    const model = (shortNames: string[]) => ({
        elements: Object.fromEntries(shortNames.map(shortName => [`Flow::${shortName}`, {
            id: `Flow::${shortName}`, shortName, name: shortName,
            kind: 'Action', construct: 'action' as const, layer: 'behavior',
            file: 'model/flow.sysml', package: 'Flow', attributes: {},
        }])),
        relationships: [],
    });

    it('writes a succession from the canvas as valid textual notation', async () => {
        writeProjectFile('model/flow.sysml', `package Flow {
    action routeOrder;
    action processOrder;
}
`);
        const index = await compile();
        const result = await writeRelationship(
            {
                requestId: 'req-1', type: 'succession', direction: 'outgoing',
                sourceId: 'Flow::routeOrder', targetId: 'Flow::processOrder',
                owningFile: 'model/flow.sysml',
                sourceIdentity: index.byMemoElement['Flow::routeOrder'],
                targetIdentity: index.byMemoElement['Flow::processOrder'],
            },
            succession,
            model(['routeOrder', 'processOrder']),
            { projectRoot, irIndex: index, outlines: outlines() },
        );

        if (!result.success) throw new Error(result.error ?? 'write failed');
        expect(result.notation).toBe('succession');
        expect(result.declaration).toBe('succession first routeOrder then processOrder;');
        // A succession takes no declared name in SysML, and the result says so
        // rather than reporting an ID that deletion could not later resolve.
        expect(result.relationshipId).toBeUndefined();
        expect(readProjectFile('model/flow.sysml'))
            .toContain('succession first routeOrder then processOrder;');

        // And the written project recompiles.
        const recompiled = await compile();
        expect(Object.keys(recompiled.byMemoElement).length).toBeGreaterThan(0);
    });

    it('refuses a relationship whose endpoint identity is stale', async () => {
        writeProjectFile('model/flow.sysml', `package Flow {
    action routeOrder;
    action processOrder;
}
`);
        const index = await compile();
        const before = readProjectFile('model/flow.sysml');

        const result = await writeRelationship(
            {
                requestId: 'req-1', type: 'succession', direction: 'outgoing',
                sourceId: 'Flow::routeOrder', targetId: 'Flow::processOrder',
                owningFile: 'model/flow.sysml',
                sourceIdentity: `file://${projectRoot}/model/flow.sysml#members[0]/members[42]:ActionUsage`,
            },
            succession,
            model(['routeOrder', 'processOrder']),
            { projectRoot, irIndex: index, outlines: outlines() },
        );

        expect(result.success).toBe(false);
        expect(result.stale).toBe(true);
        expect(result.error).toMatch(/source endpoint/);
        expect(readProjectFile('model/flow.sysml')).toBe(before);
    });

    it('refuses an endpoint identity that now names a different element', async () => {
        writeProjectFile('model/flow.sysml', `package Flow {
    action routeOrder;
    action processOrder;
}
`);
        const index = await compile();
        const result = await writeRelationship(
            {
                requestId: 'req-1', type: 'succession', direction: 'outgoing',
                sourceId: 'Flow::routeOrder', targetId: 'Flow::processOrder',
                owningFile: 'model/flow.sysml',
                // The identity of processOrder, quoted as the source.
                sourceIdentity: index.byMemoElement['Flow::processOrder'],
            },
            succession,
            model(['routeOrder', 'processOrder']),
            { projectRoot, irIndex: index, outlines: outlines() },
        );

        expect(result.success).toBe(false);
        expect(result.stale).toBe(true);
        expect(result.error).toMatch(/now names "Flow::processOrder"/);
    });
});

// ─── Layout and source are different stores ─────────────────────────────────

describe('one action, one store', () => {
    it('classifies every mutation it guards', () => {
        expect(mutationDomain('element:update')).toBe('semantic');
        expect(mutationDomain('relationship:create')).toBe('semantic');
        expect(mutationDomain('diagram:layout:update')).toBe('layout');
    });

    it('refuses a semantic mutation carrying canvas geometry', () => {
        expect(() => assertSingleDomainMutation('element:update', { id: 'a', position: { x: 1, y: 2 } }))
            .toThrow(MixedMutationDomainError);
        expect(() => assertSingleDomainMutation('element:update', { id: 'a', attributes: { position: 'left' } }))
            .not.toThrow();
    });

    it('moving a symbol changes the view\'s layout statements and nothing the model says', async () => {
        writeProjectFile('model/flow.sysml', `package Flow {
    action routeOrder;
    action processOrder;
    view flowView : MemoDiagramView {
        expose Flow::*;
    }
}
`);
        const before = readProjectFile('model/flow.sysml');
        const diagram: DiagramDTO = {
            id: 'diag-1', name: 'Flow', diagramType: 'bdd', viewpointId: '__model', auto: false,
            sourceFile: 'model/flow.sysml', elementId: 'Flow::flowView',
        } as DiagramDTO;
        const layout: DiagramLayout = { nodes: { routeOrder: { x: 120, y: 40 } }, edges: {} };
        const accepting = { outline: async () => { throw new Error('unused'); }, verify: async () => undefined };

        const saved = await saveViewLayout(projectRoot, diagram, layout, accepting);

        expect(saved.success).toBe(true);
        const after = readProjectFile('model/flow.sysml');
        expect(after).not.toBe(before);
        // the statements, and the import they need; nothing else
        expect(stripLayout(after).replace(/^\s*private import memo_viewpoints_definitions_layout::\*;\n/m, '')).toBe(before);
    });
});

// ─── Optional: the external validator, when the user has one ────────────────
//
// §1.3 rule 1 — the whole suite passes with zero external tools, so this is a
// bonus check rather than a gate. When `syside` is on PATH it answers the exit
// test as written: it, not only MEMO's parser, accepts what the canvas wrote.

function sysideAvailable(): boolean {
    try {
        execFileSync('syside', ['--version'], { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
}

describe.runIf(sysideAvailable())('the configured external validator', () => {
    it('accepts the guarded succession the canvas writes', () => {
        const declaration = renderRelationship({
            id: 'rel_1', definition: succession, sourceId: 'routeOrder', targetId: 'processOrder', guard: 'true',
        });
        writeProjectFile('model/flow.sysml', `package Flow {
    action def Order {
        action routeOrder;
        action processOrder;
        ${declaration}
    }
}
`);
        expect(() => execFileSync(
            'syside',
            // `project`, not `all`: `all` also diagnoses SysIDE's bundled standard
            // library, which 1.0.0 itself fails (see validator-exceptions.json).
            ['check', '--diagnose', 'project', resolve(projectRoot, 'model/flow.sysml')],
            { stdio: 'pipe' },
        )).not.toThrow();
    });
});
