import { describe, expect, it } from 'vitest';
import {
    diagramDirectiveText, diagramEmbedFromDirective, diagramQueryBlock, diagramTextMarkdown,
    parseDiagramDirective, parseDiagramQuery, resolveDiagramRef,
} from '../dhf/diagram-embed.js';
import type { MemoModelDTO } from '../model/semantic.js';
import type { QueryContext } from '../dhf/query-engine.js';
import { compileMarkdownContent, diagramNoteRefs } from '../dhf/document-compiler.js';

const model = {
    elements: {
        'pkg::pump': { id: 'pkg::pump', name: 'PumpUnit', kind: 'PartDefinition', doc: 'Drives | fluid.' },
    },
    relationships: [],
    errors: [],
    metadata: { modelName: 'm' },
    diagrams: [
        { id: 'view::GPCA_SoftwareArchitectureView', shortId: 'SW-1', name: 'Software Architecture', diagramType: 'bdd', viewpointId: 'v', auto: false, description: 'The software.', elementIds: ['pkg::pump', 'pkg::pump'] },
        { id: 'view::ctx', shortId: 'CTX-1', name: 'Context', diagramType: 'bdd', viewpointId: 'v', auto: false },
    ],
} as unknown as MemoModelDTO;

describe('diagram embeds', () => {
    it('reads both spellings into the same embed', () => {
        const fromQuery = parseDiagramQuery('select: diagram\nref: SW-1\ninclude: full\ncaption: false\nheight: 520\n');
        const fromDirective = diagramEmbedFromDirective('SW-1', { include: 'full', caption: 'false', height: '520' });
        expect(fromQuery.embed).toEqual({ ref: 'SW-1', include: 'full', caption: false, height: 520 });
        expect(fromDirective.embed).toEqual(fromQuery.embed);
    });

    it('rejects what a diagram does not take, in either spelling', () => {
        expect(parseDiagramQuery('select: diagram\nref: SW-1\nwhere: a == b').problems.join()).toMatch(/`where:` does not apply/);
        expect(diagramEmbedFromDirective('SW-1', { frameless: 'true' }).problems.join()).toMatch(/`frameless=` does not apply/);
        expect(diagramEmbedFromDirective('SW-1', { include: 'bogus' }).problems.join()).toMatch(/unknown `include=bogus`/);
        expect(diagramEmbedFromDirective('SW-1', { caption: 'no' }).problems.join()).toMatch(/`caption=` must be true or false/);
        expect(diagramEmbedFromDirective('SW-1', { height: '0' }).problems.join()).toMatch(/`height=` must be a positive number/);
        expect(parseDiagramQuery('select: [').problems.join()).toMatch(/not valid YAML/);
    });

    it('resolves by short id, name, and a long enough part of a name', () => {
        expect(resolveDiagramRef(model, 'CTX-1')?.id).toBe('view::ctx');
        expect(resolveDiagramRef(model, 'software architecture view')?.shortId).toBe('SW-1');
        expect(resolveDiagramRef(model, 'software-architecture')?.shortId).toBe('SW-1');
        expect(resolveDiagramRef(model, 'nothing-like-it')).toBeUndefined();
    });

    it('writes the description and an elements table listing each element once', () => {
        const diagram = resolveDiagramRef(model, 'SW-1')!;
        const embed = diagramEmbedFromDirective('SW-1', { include: 'full' }).embed!;
        const md = diagramTextMarkdown(model, diagram, embed);
        expect(md).toContain('The software.');
        expect(md.match(/\| PumpUnit \|/g)).toHaveLength(1);
        expect(md).toContain('Drives \\| fluid.');
        const ctx = resolveDiagramRef(model, 'CTX-1')!;
        expect(diagramTextMarkdown(model, ctx, { ref: 'CTX-1', include: 'description', caption: true }))
            .toBe('#### Context\n\n_No description authored on this view._');
    });

    it('writes each spelling back with defaults left out', () => {
        const embed = { ref: 'SW-1', include: 'both' as const, caption: false, height: 480 };
        expect(diagramDirectiveText(embed)).toBe('{{diagram:SW-1 include=both caption=false}}');
        expect(diagramQueryBlock({ ...embed, height: 300 })).toBe('```memo-query\nselect: diagram\nref: SW-1\ninclude: both\ncaption: false\nheight: 300\n```');
        expect(diagramDirectiveText({ ref: 'SW-1', include: 'description', caption: true, height: 300 })).toBe('{{diagram:SW-1 include=description}}');
    });

    it('splits a directive ref with spaces from its options', () => {
        expect(parseDiagramDirective('Software Architecture include=both height=300').embed)
            .toEqual({ ref: 'Software Architecture', include: 'both', caption: true, height: 300 });
    });
});

describe('{{diagram:…}} on the command line', () => {
    const compile = (content: string) => compileMarkdownContent({
        content, ctx: { modelView: () => model } as unknown as QueryContext, config: {} as never,
    });

    it('notes the picture by its ref alone, and writes the description as the block does', async () => {
        const { markdown, warnings } = await compile('{{diagram:SW-1 include=both height=300}}');
        expect(diagramNoteRefs(markdown)).toEqual(['SW-1']);
        expect(markdown).toContain('The software.');
        expect(warnings).toEqual([]);
    });

    it('writes a description alone with no picture', async () => {
        const { markdown } = await compile('{{diagram:CTX-1 include=description}}');
        expect(diagramNoteRefs(markdown)).toEqual([]);
        expect(markdown).toContain('#### Context');
    });

    it('reports a bad option or a missing view instead of guessing', async () => {
        const bad = await compile('{{diagram:SW-1 include=bogus}}');
        expect(bad.warnings.join()).toMatch(/unknown `include=bogus`/);
        expect(diagramNoteRefs(bad.markdown)).toEqual([]);
        const missing = await compile('{{diagram:VIEW-MISSING include=description}}');
        expect(missing.warnings.join()).toMatch(/diagram "VIEW-MISSING" not found/);
    });

    it('reports a missing view for the picture alone too, and leaves no note to draw', async () => {
        const { markdown, warnings } = await compile('{{diagram:VIEW-MISSING}}');
        expect(warnings.join()).toMatch(/diagram "VIEW-MISSING" not found/);
        expect(diagramNoteRefs(markdown)).toEqual([]);
    });

    it('keeps the note when there is no model view to check against', async () => {
        const { markdown, warnings } = await compileMarkdownContent({
            content: '{{diagram:VIEW-MISSING}}', ctx: {} as QueryContext, config: {} as never,
        });
        expect(diagramNoteRefs(markdown)).toEqual(['VIEW-MISSING']);
        expect(warnings).toEqual([]);
    });
});
