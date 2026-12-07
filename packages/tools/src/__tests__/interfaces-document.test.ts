import { describe, it, expect } from 'vitest';
import {
    describeInterface, interfacesDirectiveText, interfacesDocument, interfacesFor, interfacesQueryBlock, parseInterfacesDirective,
} from '../analysis/interfaces-document.js';
import { directionWord, readPort } from '../analysis/port-reading.js';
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
        element('gen', 'part', { name: 'RF Generator', kind: 'Node', doc: 'Delivers RF energy.', attributes: { providedId: 'GEN-1', host: 'HostKind::main' }, ownedPorts: ['gen::j1', 'gen::status', 'gen::spare'] }),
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
                { name: 'UsbJack', label: 'USB jack', layer: 'implementation', construct: 'port def', superType: 'PhysicalPort' },
                { name: 'UsbCable', label: 'USB cable', layer: 'implementation', construct: 'interface def' },
                { name: 'TopicLink', label: 'Topic link', layer: 'implementation', construct: 'interface def' },
                { name: 'Node', label: 'Node', layer: 'implementation', construct: 'part def' },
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

describe('interfacesDocument', () => {
    it('opens with the part: what it is, where it sits, what it does and what it states', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen' }, { display: 'table' });
        expect(markdown).toContain('**RF Generator** · Node · GEN-1');
        expect(markdown).toContain('Within Rack.');
        expect(markdown).toContain('Delivers RF energy.');
        expect(markdown).toContain('host: main');
    });
    it('lists every port of the part, what each carries and where it goes, the unconnected ones too', () => {
        const { markdown, count } = interfacesDocument(model(), { of: 'gen' }, { display: 'table' });
        expect(count).toBe(3);
        expect(markdown).toContain('RF Generator has **3** ports. 2 are connected, through **2** interfaces to **2** parts; 1 is not connected.');
        expect(markdown).toContain('| Port | Type | Carries | Connected to |');
        expect(markdown).toContain('| /status | StatusPublisher (Publisher) | publishes /status (msgs/Status) | `Remote_Monitor` · status |');
        expect(markdown).toContain('| j1 | USB jack | — | Irrigation Pump · j1 |');
        expect(markdown).toContain('| spare | USB jack | — | _not connected_ |');
    });
    it('describes each port: its description, its facts, what it carries, and each interface it is on', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen' }, { display: 'details' });
        expect(markdown).toContain('#### /status');
        expect(markdown).toContain('_The model gives no description of this port._');
        expect(markdown).toContain('**Type:** StatusPublisher (Publisher) · **Direction:** publishes (out) · **portKind:** network');
        expect(markdown).toContain('_Not stated: status._');
        expect(markdown).toContain('**Publishes /status** · msgs/Status · Generator status at 10 Hz.');
        expect(markdown).toContain('transport: tcp');
        expect(markdown).toContain('| `Remote_Monitor` | status | link | Topic link | Status to the monitor. |');
        // A port's description falls back to its definition's; an interface's too.
        expect(markdown).toContain('Front USB jack.');
        expect(markdown).toContain('A shielded USB cable.');
        expect(markdown).toContain('_Not connected to anything in the model._');
        expect(describeInterface(model(), interfacesFor(model(), { of: 'gen', with: 'monitor' })[0]).doc).toBe('Status to the monitor.');
    });
    it('between two parts, keeps only the ports that reach the other', () => {
        const { markdown, count } = interfacesDocument(model(), { of: 'gen', with: 'pump' }, { display: 'table' });
        expect(count).toBe(1);
        expect(markdown).toContain('**1** port of RF Generator connect to Irrigation Pump, through **1** interface.');
        expect(markdown).not.toContain('/status');
    });
    it('reads a physical part with no Carries column', () => {
        const { markdown } = interfacesDocument(model(), { of: 'pump' }, { display: 'table' });
        expect(markdown).toContain('| Port | Type | Direction | Connected to |');
    });
    it('keeps the ports of the types asked for, their specializations included, and says so when there are none', () => {
        expect(interfacesFor(model(), { of: 'gen', ports: 'PhysicalPort' }).map(f => f.id)).toEqual(['cable']);
        expect(interfacesFor(model(), { of: 'gen', ports: 'Publisher, UsbJack' }).map(f => f.id).sort()).toEqual(['cable', 'link']);
        expect(interfacesDocument(model(), { of: 'gen', ports: 'Publisher' }).count).toBe(1);
        expect(interfacesDocument(model(), { of: 'pump', ports: 'SoftwarePort' }).markdown).toContain('_Irrigation Pump has no ports of type Software._');
    });
    it('names a part it cannot find, and a limit counts the ports it leaves out', () => {
        expect(interfacesDocument(model(), { of: 'gone' }).error).toBe('gone not found in the model');
        expect(interfacesDocument(model(), { of: 'gen' }, { display: 'table', limit: 1 }).markdown).toContain('_…and 2 more ports, not listed here._');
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
    it('is checked without a model: it needs of:, and takes only its own keys and displays', () => {
        expect(validateQuerySpec({ select: 'interfaces' })).toEqual(['`select: interfaces` needs `of:`, the qualified id of a part']);
        expect(validateQuerySpec({ select: 'interfaces', of: 'a', kind: 'X', display: 'matrix' } as never)).toHaveLength(2);
        expect(validateQuerySpec({ select: 'interfaces', of: 'a', display: 'details' } as never)).toEqual([]);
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
