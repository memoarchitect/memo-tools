import { describe, it, expect } from 'vitest';
import {
    describeInterface, interfacesDirectiveText, interfacesDocument, interfacesFor, interfacesLayout, interfacesQueryBlock, parseInterfacesDirective,
} from '../analysis/interfaces-document.js';
import { directionWord, readPort } from '../analysis/port-reading.js';
import { portTypesOfPart } from '../analysis/interface-parts.js';
import { processMemoQueryBlocks, validateQuerySpec, MemoQueryError } from '../dhf/query-executor.js';
import { compileMarkdownContent } from '../dhf/document-compiler.js';
import { createQueryContext } from '../dhf/query-engine.js';
import { toElementIndex } from '../model/element-index.js';
import type { MemoElement, MemoModel, MemoModelDTO, MemoRelationship } from '../model/semantic.js';
import type { ValidationResult, CompletenessReport } from '../validator/types.js';

const element = (id: string, construct: string, extra: Partial<MemoElement> = {}): MemoElement =>
    ({ id, name: id.split('::').pop()!, kind: 'Part', layer: 'implementation', construct, file: 'a.sysml', attributes: {}, ...extra } as MemoElement);

/**
 * A generator with a USB jack to a pump, a publisher port naming a status topic that a monitor subscribes to, and a
 * port connected to nothing. The port types carry the ontology's item features and direction words, as the registry
 * reads them from the definitions.
 */
function model(): MemoModelDTO {
    const elements: MemoElement[] = [
        element('rack', 'part', { name: 'Rack' }),
        element('gen', 'part', { name: 'RF Generator', kind: 'Node', doc: 'Delivers RF energy.', attributes: { providedId: 'GEN-1', host: 'HostKind::main', responsibility: 'Generates RF energy for ablation' }, ownedPorts: ['gen::j1', 'gen::status', 'gen::spare'] }),
        element('gen::j1', 'port', { owner: 'gen', kind: 'UsbJack', doc: 'Front USB jack.' }),
        element('gen::status', 'port', { owner: 'gen', kind: 'StatusPublisher', name: '/status', attributes: { topic: 'statusTopic', portKind: 'InterfaceKind::network', label: '/status' }, portSpec: { type: 'StatusPublisher', direction: 'out', isConjugated: false } }),
        element('gen::spare', 'port', { owner: 'gen', kind: 'UsbJack' }),
        element('statusTopic', 'item', { name: '/status', kind: 'StatusMsg', doc: 'Generator status at 10 Hz.', attributes: { transport: 'TransportKind::tcp', providedId: 'T-1' } }),
        element('StatusMsg', 'item', { isDefinition: true, name: 'msgs/Status' }),
        element('pump', 'part', { name: 'Irrigation Pump', kind: 'PumpDef', ownedPorts: ['pump::j1'] }),
        element('PumpDef', 'part', { isDefinition: true, doc: 'Pumps saline.' }),
        element('pump::j1', 'port', { owner: 'pump', kind: 'UsbJack' }),
        element('monitor', 'part', { name: 'Remote_Monitor', ownedPorts: ['monitor::status'] }),
        element('monitor::status', 'port', { owner: 'monitor', kind: 'Subscriber', attributes: { topic: 'statusTopic' }, portSpec: { type: 'Subscriber', direction: 'in', isConjugated: false } }),
        element('UsbJack', 'port', { isDefinition: true, kind: 'PhysicalPort', doc: 'A USB-B receptacle.' }),
        element('UsbCable', 'part', { isDefinition: true, doc: 'A shielded USB cable.' }),
    ];
    const relationships: MemoRelationship[] = [
        { id: 'cable', type: 'interface', kind: 'UsbCable', sourceId: 'gen::j1', targetId: 'pump::j1', sourceEnd: '', targetEnd: '', file: '', attributes: { label: 'USB | Cable', length: '2 m' } },
        { id: 'link', type: 'interface', kind: 'TopicLink', sourceId: 'gen::status', targetId: 'monitor::status', sourceEnd: '', targetEnd: '', file: '', doc: 'Status to the monitor.' },
        { id: 'holds', type: 'composes', sourceId: 'rack', targetId: 'gen', sourceEnd: '', targetEnd: '', file: '' },
        { id: 'holdsPump', type: 'composes', sourceId: 'rack', targetId: 'pump', sourceEnd: '', targetEnd: '', file: '' },
    ];
    return {
        elements: Object.fromEntries(elements.map(e => [e.id, e])), relationships, errors: [],
        registries: {
            relationships: [],
            kinds: [
                { name: 'MemoPort', label: 'Port', layer: 'core', construct: 'port def', directionWords: { in: 'receives', out: 'sends', inout: 'exchanges' }, attributes: [{ name: 'status', valueKind: 'enum', multiplicity: { lower: 0, upper: 1 } }] },
                { name: 'PhysicalPort', label: 'Physical port', layer: 'implementation', construct: 'port def', superType: 'MemoPort' },
                { name: 'SoftwarePort', label: 'Software port', layer: 'implementation', construct: 'port def', superType: 'MemoPort', attributes: [{ name: 'portKind', valueKind: 'enum', multiplicity: { lower: 0, upper: 1 } }] },
                { name: 'Publisher', label: 'Publisher', layer: 'implementation', construct: 'port def', superType: 'SoftwarePort', directionWords: { out: 'publishes' },
                    items: [{ name: 'payload', direction: 'out', type: 'Message' }, { name: 'topic', isReference: true, type: 'Message' }] },
                { name: 'Subscriber', label: 'Subscriber', layer: 'implementation', construct: 'port def', superType: 'SoftwarePort', directionWords: { in: 'subscribes to' },
                    items: [{ name: 'payload', direction: 'in', type: 'Message' }, { name: 'topic', isReference: true, type: 'Message' }] },
                { name: 'StatusPublisher', label: 'StatusPublisher', layer: 'implementation', construct: 'port def', superType: 'Publisher', origin: 'project' },
                { name: 'Message', label: 'Message', layer: 'implementation', construct: 'item def' },
                { name: 'StatusMsg', label: 'StatusMsg', layer: 'implementation', construct: 'item def', superType: 'Message', origin: 'project',
                    attributes: [{ name: 'level', type: 'ScalarValues::Integer', valueKind: 'integer', multiplicity: { lower: 1, upper: 1 }, doc: 'Severity, 0 to 3.' }] },
                { name: 'UsbJack', label: 'USB jack', layer: 'implementation', construct: 'port def', superType: 'PhysicalPort' },
                { name: 'UsbCable', label: 'USB cable', layer: 'implementation', construct: 'interface def' },
                { name: 'TopicLink', label: 'Topic link', layer: 'implementation', construct: 'interface def' },
                { name: 'Node', label: 'Node', layer: 'implementation', construct: 'part def', attributes: [
                    { name: 'responsibility', valueKind: 'string', multiplicity: { lower: 0, upper: 1 } },
                    { name: 'host', valueKind: 'enum', multiplicity: { lower: 0, upper: 1 }, doc: 'The computer it runs on' }] },
            ],
        },
    } as MemoModelDTO;
}

describe('the interfaces directive and block', () => {
    it('reads and writes one part, two, and a port family', () => {
        expect(parseInterfacesDirective('a | b | ports=PhysicalPort')).toEqual({ of: 'a', with: 'b', ports: 'PhysicalPort' });
        expect(parseInterfacesDirective('a')).toEqual({ of: 'a' });
        expect(parseInterfacesDirective('a | b | c')).toBeNull();
        expect(interfacesDirectiveText({ of: 'a', ports: 'X' })).toBe('{{interfaces:a | ports=X}}');
        expect(interfacesQueryBlock({ of: 'a', with: 'b' })).toBe('```memo-query\nselect: interfaces\nof: a\nwith: b\n```');
    });
});

describe('readPort', () => {
    it('reads what a port carries from its type chain: the named item, its message type, and the ontology\'s verb', () => {
        const r = readPort(model(), 'gen::status');
        expect(r.direction).toBe('out');
        expect(r.verb).toBe('publishes');
        expect(r.typeLabel).toBe('StatusPublisher (Publisher)');
        expect(r.carries).toEqual([expect.objectContaining({ feature: 'topic', direction: 'out', verb: 'publishes',
            item: expect.objectContaining({ name: '/status', typeName: 'msgs/Status', doc: 'Generator status at 10 Hz.', details: ['transport: tcp'] }) })]);
        // The attributes the type declares: what the port states, and what it leaves unstated.
        expect(r.stated).toEqual([['portKind', 'network']]);
        expect(r.unstated).toEqual(['status']);
    });
    it('takes the verb from the nearest definition that states one, ending at the root port', () => {
        expect(readPort(model(), 'monitor::status').verb).toBe('subscribes to');
        expect(directionWord(model(), 'UsbJack', 'in')).toBe('receives');
    });
    it('carries nothing for a port whose type declares no items', () => {
        expect(readPort(model(), 'gen::j1').carries).toEqual([]);
    });
});

describe('portTypesOfPart', () => {
    it('offers only the types a part has a port of, counted on its ports, as a tree', () => {
        const types = portTypesOfPart(model(), 'gen');
        expect(types.map(t => [t.name, t.ports, t.parent])).toEqual(expect.arrayContaining([
            ['UsbJack', 2, 'PhysicalPort'], ['PhysicalPort', 2, undefined], ['StatusPublisher', 1, 'Publisher'], ['Publisher', 1, 'SoftwarePort'],
        ]));
        expect(portTypesOfPart(model(), 'pump').map(t => t.name).sort()).toEqual(['PhysicalPort', 'UsbJack']);
    });
});

describe('interfacesDocument', () => {
    it('opens with the part: its description, what it is, its ports by type, and whom it connects to', () => {
        const { markdown, count } = interfacesDocument(model(), { of: 'gen' });
        expect(count).toBe(3);
        // What it is for first: the ontology's responsibility, then its own description.
        expect(markdown.startsWith('### Overview\n\n**Responsibility.** Generates RF energy for ablation.\n\nDelivers RF energy.\n\n')).toBe(true);
        // Which parts at the other end are within what holds it, and which are across its boundary.
        expect(markdown).toContain('**RF Generator** (GEN-1) is a Node, part of Rack. It has 3 ports, 1 publisher and 2 USB jacks; 2 of them are connected. Through them it connects to **Irrigation Pump** within Rack, and across its boundary to **Remote_Monitor**.');
        // What it states is a section of its own, named readably and explained from the ontology; the responsibility
        // is said once, in the overview.
        expect(markdown).toContain('### Characteristics\n\nWhat the model states about RF Generator, with what the ontology says each property means where it says.\n\n| Property | Value | Meaning |\n|---|---|---|\n| Host | main | The computer it runs on. |');
        expect(markdown.indexOf('| Property |')).toBeGreaterThan(markdown.indexOf('### Characteristics'));
        expect(markdown).not.toContain('| Responsibility |');
    });
    it('names a description many elements share for what it is, and asks for the part\'s purpose', () => {
        const dto = model();
        for (const id of ['gen', 'pump', 'monitor']) dto.elements[id] = { ...dto.elements[id], doc: 'Observed in the live graph.' };
        delete dto.elements.gen.attributes!.responsibility;
        const { markdown } = interfacesDocument(dto, { of: 'gen' });
        expect(markdown.startsWith('### Overview\n\n_The model does not yet say what RF Generator is for: its description, "Observed in the live graph.", is shared by 3 elements._')).toBe(true);
        expect(markdown).toContain('- **RF Generator**: what it is for, its responsibility (`responsibility`) and a description of its own (its text is shared by 3 elements).');
        expect(markdown).toContain('#### Remote_Monitor\n\n_The model does not yet say what it is for._');
    });
    it('writes its sections in the order an architect explains a part', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen' });
        const at = (h: string) => markdown.indexOf(`### ${h}\n`);
        expect(['Overview', 'Ports', 'Port descriptions', 'Connected parts', 'Characteristics', 'Gaps in the model'].map(at)).toEqual(
            [...['Overview', 'Ports', 'Port descriptions', 'Connected parts', 'Characteristics', 'Gaps in the model'].map(at)].sort((x, y) => x - y));
        expect(at('Overview')).toBe(0);
    });
    it('lists every port, the unconnected ones too, in one table grouped by type', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen' }, { sections: ['ports'] });
        expect(markdown).toBe([
            '| Port | Type | Direction | Carries | Connects to |', '|---|---|---|---|---|',
            '| /status | Publisher | Publishes | msgs/Status | Remote_Monitor (outside) |',
            '| j1 | USB jack | — | — | Irrigation Pump |',
            '| spare | USB jack | — | — | Not connected |',
        ].join('\n'));
    });
    it('describes each port under its type: the type\'s description, the port\'s, what it carries and to whom', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen' }, { sections: ['port-details'] });
        // One section writes no title of its own, so a type group and a port take the two heading levels.
        expect(markdown).toContain('### Publisher ports\n\nRF Generator has 1 publisher port, of type StatusPublisher.\n\n#### /status\n\n_No description in the model._');
        expect(markdown).toContain('It publishes **msgs/Status** to **Remote_Monitor**.');
        // What a port and its item state reads as one line, in words, not a list of code names.
        expect(markdown).toContain('\n\nPort kind: network.\n\n');
        expect(markdown).toContain('The topic **/status**: Generator status at 10 Hz.\n\nTransport: tcp.');
        expect(markdown).toContain('| `level` | Integer | 1..1 | Severity, 0 to 3. |');
        expect(markdown).toContain('- To **Remote_Monitor**, its port status, by link (a Topic link): Status to the monitor.');
        // A definition typing several ports introduces their group; a port's own description wins over it.
        expect(markdown).toContain('### USB jack ports\n\nRF Generator has 2 USB jack ports, of type UsbJack.\n\nA USB-B receptacle.');
        expect(markdown).toContain('#### j1\n\nFront USB jack.');
        expect(markdown).toContain('#### spare\n\nA USB-B receptacle.\n\nIt is not connected.');
        expect(markdown).toContain('by USB \\| Cable (a USB cable): A shielded USB cable.');
        expect(describeInterface(model(), interfacesFor(model(), { of: 'gen', with: 'monitor' })[0]).doc).toBe('Status to the monitor.');
    });
    it('keeps Word\'s two heading levels when it writes several sections: a group opens in bold', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen' });
        expect(markdown).toContain('**Publisher ports.** RF Generator has 1 publisher port');
        expect(markdown).toContain('#### /status');
        expect(markdown).not.toMatch(/^#####/m);
    });
    it('leaves out the Direction column when every port\'s type already names it', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen', ports: 'Publisher' }, { sections: ['ports'] });
        expect(markdown.split('\n')[0]).toBe('| Port | Type | Carries | Connects to |');
    });
    it('can leave the ports ungrouped, saying each port\'s type', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen' }, { sections: ['port-details'], group: 'none' });
        expect(markdown).toContain('### /status');
        expect(markdown).toContain('It is a StatusPublisher (Publisher).');
        expect(markdown).not.toContain('Publisher ports');
    });
    it('describes the parts it connects to, from their own descriptions', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen' }, { sections: ['connected-parts'] });
        expect(markdown.startsWith('RF Generator connects to 1 part within Rack and 1 part outside it.\n\n### Irrigation Pump\n\nPumps saline.\n\n**Irrigation Pump** is a PumpDef, part of Rack.\n\nIt connects to RF Generator through:\n\n- **j1**, by a USB cable')).toBe(true);
        expect(markdown).toContain('**Remote_Monitor** is a Part. It is outside Rack, so these interfaces cross that boundary.');
        expect(markdown).toContain('- its port **status**, joined to RF Generator\'s /status: RF Generator publishes msgs/Status');
    });
    it('gathers the gaps in the model, saying what they are and where they are closed', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen' }, { sections: ['gaps'] });
        expect(markdown.startsWith('What the model does not yet say about RF Generator and its interfaces. Each gap is closed in the model')).toBe(true);
        expect(interfacesLayout(k => (k === 'sections' ? 'open-items' : undefined)).sections).toEqual(['gaps']);
        expect(markdown).toContain('- Port **/status**: a description of what it is for.');
        expect(markdown).toContain('- Port **/status**: no value yet for status.');
        expect(markdown).toContain('- Port **spare**: it is not connected to anything.');
        expect(markdown).toContain('- **Remote_Monitor**: a description of the part.');
    });
    it('between two parts, keeps only the ports that reach the other', () => {
        const { markdown, count } = interfacesDocument(model(), { of: 'gen', with: 'pump' });
        expect(count).toBe(1);
        expect(markdown).toContain('1 port connects it to **Irrigation Pump**: a USB jack.');
        expect(markdown).not.toContain('/status');
    });
    it('reads its layout from a block: sections in order, grouping, and the older display', () => {
        const get = (keys: Record<string, string>) => (k: string) => keys[k];
        expect(interfacesLayout(get({ sections: 'ports, overview', group: 'none' }))).toEqual({ sections: ['ports', 'overview'], group: 'none', problems: [] });
        expect(interfacesLayout(get({ display: 'table' })).sections).toEqual(['overview', 'ports']);
        expect(interfacesLayout(get({ sections: 'ports, summary', group: 'kind' })).problems).toHaveLength(2);
        expect(interfacesQueryBlock({ of: 'a' }, { sections: ['ports'], group: 'none' })).toBe('```memo-query\nselect: interfaces\nof: a\nsections: ports\ngroup: none\n```');
        const { markdown } = interfacesDocument(model(), { of: 'gen' }, { sections: ['ports', 'overview'] });
        expect(markdown.indexOf('### Ports')).toBeLessThan(markdown.indexOf('### Overview'));
    });
    it('keeps the ports of the types asked for, their specializations included, and says so when there are none', () => {
        expect(interfacesFor(model(), { of: 'gen', ports: 'PhysicalPort' }).map(f => f.id)).toEqual(['cable']);
        expect(interfacesFor(model(), { of: 'gen', ports: 'Publisher, UsbJack' }).map(f => f.id).sort()).toEqual(['cable', 'link']);
        expect(interfacesDocument(model(), { of: 'gen', ports: 'Publisher' }).count).toBe(1);
        expect(interfacesDocument(model(), { of: 'pump', ports: 'SoftwarePort' }).markdown).toContain('It has no ports of type Software.');
    });
    it('names a part it cannot find, and a limit counts what it leaves out', () => {
        expect(interfacesDocument(model(), { of: 'gone' }).error).toBe('gone not found in the model');
        expect(interfacesDocument(model(), { of: 'gen' }, { sections: ['ports'], limit: 1 }).markdown).toContain('2 more ports not described here.');
    });
});

// ─── A document on the command line ──────────────────────────────────────────

function cliContext(dto: MemoModelDTO) {
    const elements = Object.values(dto.elements);
    const semantic = {
        elements: toElementIndex(new Map(elements.map(e => [e.id, e]))), relationships: dto.relationships, errors: [], packages: [],
        elementsByKind: new Map(), elementsByLayer: new Map(), relationshipsByType: new Map(), outgoing: new Map(), incoming: new Map(),
    } as unknown as MemoModel;
    const validation: ValidationResult = { violations: [], rulesEvaluated: 0, rulesPassed: 0, rulesVacuous: 0, timestamp: 0 };
    const completeness: CompletenessReport = { layers: [], overall: 100, totalElements: 0, completeElements: 0, elementStatus: {} };
    const ctx = createQueryContext(semantic, validation, completeness, { modelName: 'Test' });
    ctx.modelView = () => dto;
    return ctx;
}

describe('select: interfaces in a document', () => {
    it('renders the same section the interfaces document writes', () => {
        const dto = model();
        const out = processMemoQueryBlocks(`## Interfaces\n\n${interfacesQueryBlock({ of: 'gen', with: 'pump' })}\n`, cliContext(dto));
        expect(out).toContain(interfacesDocument(dto, { of: 'gen', with: 'pump' }).markdown);
    });
    it('is checked without a model: it needs of:, and takes only its own keys, sections and displays', () => {
        expect(validateQuerySpec({ select: 'interfaces' })).toEqual(['`select: interfaces` needs `of:`, the qualified id of a part']);
        expect(validateQuerySpec({ select: 'interfaces', of: 'a', kind: 'X', display: 'matrix' } as never)).toHaveLength(2);
        expect(validateQuerySpec({ select: 'interfaces', of: 'a', display: 'details' } as never)).toEqual([]);
        expect(validateQuerySpec({ select: 'interfaces', of: 'a', sections: ['ports', 'overview'], group: 'none' } as never)).toEqual([]);
        expect(validateQuerySpec({ select: 'interfaces', of: 'a', sections: 'ports, extras' } as never)).toHaveLength(1);
    });
    it('writes only the sections a block asks for, as a split template holds them', () => {
        const dto = model();
        const out = processMemoQueryBlocks(`## Ports

${interfacesQueryBlock({ of: 'gen' }, { sections: ['ports'] })}
`, cliContext(dto));
        expect(out).toContain(interfacesDocument(dto, { of: 'gen' }, { sections: ['ports'] }).markdown);
        expect(out).not.toContain('Overview');
    });
    it('fails on a part that is not in the model, rather than writing an empty table', () => {
        expect(() => processMemoQueryBlocks('```memo-query\nselect: interfaces\nof: gone\n```', cliContext(model()))).toThrow(MemoQueryError);
    });
    it('compiles the {{interfaces:…}} shorthand the same way on the command line', async () => {
        const dto = model();
        const { markdown } = await compileMarkdownContent({ content: '# Doc\n\n{{interfaces:gen | ports=SoftwarePort}}\n', ctx: cliContext(dto), config: {} as never });
        expect(markdown).toContain(interfacesDocument(dto, { of: 'gen', ports: 'SoftwarePort' }).markdown);
    });
});
