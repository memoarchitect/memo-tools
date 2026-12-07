import { describe, it, expect } from 'vitest';
import {
    describeInterface, interfacesDirectiveText, interfacesDocument, interfacesFor, interfacesQueryBlock, parseInterfacesDirective,
} from '../analysis/interfaces-document.js';
import { processMemoQueryBlocks, validateQuerySpec, MemoQueryError } from '../dhf/query-executor.js';
import { compileMarkdownContent } from '../dhf/document-compiler.js';
import { createQueryContext } from '../dhf/query-engine.js';
import { toElementIndex } from '../model/element-index.js';
import type { MemoElement, MemoModel, MemoModelDTO, MemoRelationship } from '../model/semantic.js';
import type { ValidationResult, CompletenessReport } from '../validator/types.js';

const element = (id: string, construct: string, extra: Partial<MemoElement> = {}): MemoElement =>
    ({ id, name: id.split('::').pop()!, kind: 'Part', layer: 'implementation', construct, file: 'a.sysml', attributes: {}, ...extra } as MemoElement);

/** A generator and a pump joined by a cable and a data link; a remote joined to the generator. Descriptions on some. */
function model(): MemoModelDTO {
    const elements: MemoElement[] = [
        element('gen', 'part', { name: 'RF Generator', doc: 'Delivers RF energy.' }),
        element('gen::j1', 'port', { owner: 'gen', kind: 'UsbJack', doc: 'Front USB jack.' }),
        element('gen::eth', 'port', { owner: 'gen', kind: 'EthPort', attributes: { topic: 'statusTopic', portKind: 'InterfaceKind::network', label: 'eth' }, portSpec: { type: 'EthPort', direction: 'out', isConjugated: false } }),
        element('statusTopic', 'item', { name: '/status', kind: 'StatusMsg', doc: 'Generator status at 10 Hz.' }),
        element('pump', 'part', { name: 'Irrigation Pump', kind: 'PumpDef' }),
        element('PumpDef', 'part', { isDefinition: true, doc: 'Pumps saline.' }),
        element('pump::j1', 'port', { owner: 'pump', kind: 'UsbJack' }),
        element('remote', 'part', { name: 'Remote_Control' }),
        element('remote::eth', 'port', { owner: 'remote', kind: 'EthPort', portSpec: { type: 'EthPort', direction: 'out', isConjugated: true } }),
        element('UsbJack', 'port', { isDefinition: true, kind: 'PhysicalPort', doc: 'A USB-B receptacle.' }),
        element('UsbCable', 'part', { isDefinition: true, doc: 'A shielded USB cable.' }),
    ];
    const relationships: MemoRelationship[] = [
        { id: 'cable', type: 'interface', kind: 'UsbCable', sourceId: 'gen::j1', targetId: 'pump::j1', sourceEnd: '', targetEnd: '', file: '', attributes: { label: 'USB | Cable', length: '2 m' } },
        { id: 'link', type: 'interface', sourceId: 'gen::eth', targetId: 'remote::eth', sourceEnd: '', targetEnd: '', file: '', doc: 'Commands from the remote.' },
    ];
    return {
        elements: Object.fromEntries(elements.map(e => [e.id, e])), relationships, errors: [],
        registries: {
            relationships: [],
            kinds: [
                { name: 'MemoPort', label: 'Port', layer: 'core', construct: 'port def' },
                { name: 'PhysicalPort', label: 'Physical port', layer: 'implementation', construct: 'port def', superType: 'MemoPort' },
                { name: 'SoftwarePort', label: 'Software port', layer: 'implementation', construct: 'port def', superType: 'MemoPort' },
                { name: 'UsbJack', label: 'USB jack', layer: 'implementation', construct: 'port def', superType: 'PhysicalPort' },
                { name: 'EthPort', label: 'Ethernet', layer: 'implementation', construct: 'port def', superType: 'SoftwarePort' },
                { name: 'UsbCable', label: 'USB cable', layer: 'implementation', construct: 'interface def' },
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

describe('interfacesDocument', () => {
    it('says how many cross a boundary, to which parts, and lists them grouped by the part on the other side', () => {
        const { markdown, count } = interfacesDocument(model(), { of: 'gen' }, { display: 'table' });
        expect(count).toBe(2);
        expect(markdown).toContain('**2** interfaces cross the boundary of RF Generator, to 2 other parts.');
        // The parts, the one asked about first, with what the model says each is.
        expect(markdown).toContain('| Part | Interfaces | Description |');
        expect(markdown).toContain('| RF Generator (asked about) | 2 | Delivers RF energy. |');
        expect(markdown).toContain('| Irrigation Pump | 1 | Pumps saline. |');
        // Pipes in a label are escaped; an identifier with an underscore is code, not emphasis.
        expect(markdown).toContain('| USB \\| Cable | USB cable | j1 | Irrigation Pump | j1 |');
        // Nothing flows over either, so there is no Carries column of dashes.
        expect(markdown).not.toContain('Carries');
        expect(markdown).toContain('| `Remote_Control` |');
        expect(markdown.indexOf('Irrigation Pump |')).toBeLessThan(markdown.indexOf('`Remote_Control` | eth'));
    });
    it('writes each interface\'s description, falling back to its definition, its ports\' and its parts\'', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen', with: 'pump' }, { display: 'details' });
        expect(markdown).toContain('#### USB | Cable');
        expect(markdown).toContain('A shielded USB cable.');
        expect(markdown).toContain('**Kind:** USB cable · **length:** 2 m');
        // Each end is a row: the part, its port, the port's type and its description, falling back to its definition's.
        expect(markdown).toContain('| Part | Port | Type | Port description |');
        expect(markdown).toContain('| RF Generator | j1 | USB jack | Front USB jack. |');
        expect(markdown).toContain('| Irrigation Pump | j1 | USB jack | A USB-B receptacle. |');
        // No list of parts after the interfaces: they are in the table at the top.
        expect(markdown).not.toMatch(/#+ Parts/);
        expect(describeInterface(model(), interfacesFor(model(), { of: 'gen', with: 'remote' })[0]).doc).toBe('Commands from the remote.');
    });
    it('says which way each port faces, what it carries and its other attributes', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen', with: 'remote' }, { display: 'details' });
        // No port here has a description, so there is no column of dashes for one.
        expect(markdown).toContain('| Part | Port | Type | Direction | What can flow | Details |');
        expect(markdown).toContain('| RF Generator | eth | Ethernet | out | /status (StatusMsg): Generator status at 10 Hz. | portKind: network |');
        // A conjugated port faces the other way.
        expect(markdown).toContain('| `Remote_Control` | eth | Ethernet | in | — | — |');
    });
    it('leaves out the Kind column when no interface is typed by a definition', () => {
        const { markdown } = interfacesDocument(model(), { of: 'gen', with: 'remote' }, { display: 'table' });
        expect(markdown).toContain('| Interface | Port on RF Generator | Port on `Remote_Control` |');
    });
    it('keeps one port family, and says so when nothing is on it', () => {
        expect(interfacesFor(model(), { of: 'gen', ports: 'PhysicalPort' }).map(f => f.id)).toEqual(['cable']);
        expect(interfacesDocument(model(), { of: 'pump', ports: 'SoftwarePort' }).markdown).toBe('_No interfaces on Software ports cross the boundary of Irrigation Pump._');
    });
    it('keeps the ports of any port type asked for, its specializations included, and of several types', () => {
        expect(interfacesFor(model(), { of: 'gen', ports: 'UsbJack' }).map(f => f.id)).toEqual(['cable']);
        expect(interfacesFor(model(), { of: 'gen', ports: 'EthPort, UsbJack' }).map(f => f.id).sort()).toEqual(['cable', 'link']);
        expect(interfacesDocument(model(), { of: 'pump', ports: 'EthPort,SoftwarePort' }).markdown).toBe('_No interfaces on Ethernet or Software ports cross the boundary of Irrigation Pump._');
    });
    it('names a part it cannot find, and a limit counts what it leaves out', () => {
        expect(interfacesDocument(model(), { of: 'gone' }).error).toBe('gone not found in the model');
        expect(interfacesDocument(model(), { of: 'gen' }, { display: 'table', limit: 1 }).markdown).toContain('_…and 1 more interface, not listed here._');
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
