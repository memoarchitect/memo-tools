import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { removeElement } from '../server/element-writer.js';
import { compilerConfigured, directoryOutlines } from './helpers/compile-source.js';
import type { MemoElement, MemoModelDTO, MemoRelationship } from '../model/semantic.js';

let projectRoot: string;

function write(relativePath: string, text: string): void {
    const absolute = resolve(projectRoot, relativePath);
    mkdirSync(resolve(absolute, '..'), { recursive: true });
    writeFileSync(absolute, text, 'utf8');
}

function read(relativePath: string): string {
    return readFileSync(resolve(projectRoot, relativePath), 'utf8');
}

function element(id: string, file = 'model/catalog.sysml'): MemoElement {
    return { id, name: id, kind: 'UIElement', construct: 'part', layer: 'implementation', file, attributes: {} };
}

function relationship(id: string, sourceId: string, targetId: string, file?: string): MemoRelationship {
    return { id, type: 'Composes', sourceId, sourceEnd: 'parent', targetId, targetEnd: 'child', file: file! };
}

function model(elements: MemoElement[], relationships: MemoRelationship[]): MemoModelDTO {
    return { elements: Object.fromEntries(elements.map(item => [item.id, item])), relationships } as MemoModelDTO;
}

// What the fixtures use: a kind, and a relation with the ends they name.
const STUBS = 'part def UIElement;\nconnection def Composes { end parent; end child; }';
const outlines = () => directoryOutlines(projectRoot, STUBS);

beforeEach(() => { projectRoot = mkdtempSync(join(tmpdir(), 'memo-element-writer-')); });
afterEach(() => { rmSync(projectRoot, { recursive: true, force: true }); });

describe.runIf(compilerConfigured)('removeElement', () => {
    it('removes a viewpoint declaration together with the viewpoints nested inside it', async () => {
        write('model/catalog.sysml', `package Test {
    viewpoint vpSoS {
        viewpoint vpPump;
        viewpoint vpMonitor;
    }
    viewpoint vpOther;
}\n`);
        const viewpoint: MemoElement = { ...element('vpSoS'), construct: 'viewpoint' };

        const result = await removeElement(viewpoint, model([viewpoint], []), projectRoot, outlines());

        expect(result).toMatchObject({ success: true });
        const updated = read('model/catalog.sysml');
        expect(updated).not.toContain('vpSoS');
        expect(updated).not.toContain('vpPump');
        expect(updated).not.toContain('vpMonitor');
        expect(updated).toContain('viewpoint vpOther');
        await expect(outlines().verify('model/catalog.sysml', updated)).resolves.toBeDefined();
    });

    it('removes the element and all incoming and outgoing connections while preserving unrelated connections', async () => {
        const source = `package Test {
    part parent : UIElement;
    part victim : UIElement;
    part survivor : UIElement;
    connection : Composes connect parent ::> parent to child ::> victim;
    connection : Composes connect parent ::> victim to child ::> survivor;
    connection : Composes connect parent ::> parent to child ::> survivor;
}\n`;
        write('model/catalog.sysml', source);
        const victim = element('victim');
        const result = await removeElement(victim, model(
            [element('parent'), victim, element('survivor')],
            [
                relationship('in', 'parent', 'victim', 'model/catalog.sysml'),
                relationship('out', 'victim', 'survivor', 'model/catalog.sysml'),
                relationship('keep', 'parent', 'survivor', 'model/catalog.sysml'),
            ],
        ), projectRoot, outlines());

        expect(result).toMatchObject({ success: true, removedRelationshipIds: ['in', 'out'] });
        const updated = read('model/catalog.sysml');
        expect(updated).not.toContain('part victim');
        expect(updated).not.toContain('::> victim');
        expect(updated).toContain('connect parent ::> parent to child ::> survivor');
        await expect(outlines().verify('model/catalog.sysml', updated)).resolves.toBeDefined();
    });

    it('removes connections written with positional ends, and leaves no reference behind', async () => {
        const source = `package Test {
    part parent : UIElement;
    part victim : UIElement;
    part survivor : UIElement;
    connection : Composes connect parent to victim;
    connection : Composes connect victim to survivor;
    connection : Composes connect parent to survivor;
}\n`;
        write('model/catalog.sysml', source);
        const victim = element('victim');
        const result = await removeElement(victim, model(
            [element('parent'), victim, element('survivor')],
            [
                relationship('in', 'parent', 'victim', 'model/catalog.sysml'),
                relationship('out', 'victim', 'survivor', 'model/catalog.sysml'),
                relationship('keep', 'parent', 'survivor', 'model/catalog.sysml'),
            ],
        ), projectRoot, outlines());

        expect(result).toMatchObject({ success: true, removedRelationshipIds: ['in', 'out'] });
        const updated = read('model/catalog.sysml');
        expect(updated).not.toContain('victim');
        expect(updated).toContain('connect parent to survivor');
        await expect(outlines().verify('model/catalog.sysml', updated)).resolves.toBeDefined();
    });

    it('removes the links to parts nested inside the element, which would otherwise dangle', async () => {
        write('model/catalog.sysml', `package Test {
    part victim : UIElement {
        part inner : UIElement;
    }
    part survivor : UIElement;
    connection : Composes connect victim.inner to survivor;
}\n`);
        const victim = element('victim');
        const result = await removeElement(victim, model(
            [victim, element('victim::inner'), element('survivor')],
            [relationship('nested', 'victim::inner', 'survivor', 'model/catalog.sysml')],
        ), projectRoot, outlines());

        expect(result, JSON.stringify(result)).toMatchObject({ success: true, removedRelationshipIds: ['nested'] });
        const updated = read('model/catalog.sysml');
        expect(updated).not.toContain('victim');
        expect(updated).toContain('part survivor');
    });

    it('cleans connected relationships owned by a different source file', async () => {
        write('model/catalog.sysml', `package Catalog { part victim : UIElement; part survivor : UIElement; }\n`);
        write('model/relationships.sysml', `package Relations {
    private import Catalog::*;
    connection : Composes connect parent ::> victim to child ::> survivor;
}\n`);
        const victim = element('victim');
        const result = await removeElement(victim, model(
            [victim, element('survivor')],
            [relationship('cross-file', 'victim', 'survivor', 'model/relationships.sysml')],
        ), projectRoot, outlines());

        expect(result, JSON.stringify(result)).toMatchObject({ success: true });
        expect(read('model/catalog.sysml')).not.toContain('part victim');
        expect(read('model/relationships.sysml')).not.toContain('::> victim');
    });

    it('refuses deletion when a connected relationship has no writable owner', async () => {
        const source = `package Test { part victim : UIElement; part survivor : UIElement; }\n`;
        write('model/catalog.sysml', source);
        const victim = element('victim');
        const unowned = relationship('unowned', 'victim', 'survivor', undefined);
        const result = await removeElement(victim, model([victim, element('survivor')], [unowned]), projectRoot, outlines());

        expect(result.success).toBe(false);
        expect(result.error).toContain('avoid a dangling reference');
        expect(read('model/catalog.sysml')).toBe(source);
    });

    it('finds the element by its qualified id, which is what the model calls it', async () => {
        // An element's id is its qualified name. Matching it against a
        // declaration's short name found nothing inside any package.
        write('model/catalog.sysml', `package Test {
    part victim : UIElement;
    part survivor : UIElement;
    connection : Composes connect parent ::> victim to child ::> survivor;
}
package Other {
    part victim : UIElement;
}\n`);
        const victim = element('Test::victim');
        const result = await removeElement(victim, model(
            [victim, element('Test::survivor')],
            [relationship('out', 'Test::victim', 'Test::survivor', 'model/catalog.sysml')],
        ), projectRoot, outlines());

        expect(result).toMatchObject({ success: true });
        const updated = read('model/catalog.sysml');
        expect(updated).not.toContain('::> victim');
        expect(updated).toContain('part survivor');
        // The same-named part in another package is someone else.
        expect(updated).toMatch(/package Other \{\s*part victim : UIElement;/);
    });
});
