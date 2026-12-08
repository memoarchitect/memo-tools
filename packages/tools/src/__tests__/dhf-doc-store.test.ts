// ─── DHF Document Store Tests ─────────────────────────────────────────────────
//
// File-backed persistence for DHF workbench documents (dhf/documents/*.md),
// settings (.memo/dhf-settings.json), and repo template listing.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
    loadDhfDocs, saveDhfDoc, deleteDhfDoc,
    loadDhfSettings, saveDhfSettings,
    listRepoTemplates, readRepoTemplate, saveRepoTemplate, saveBrandingAsset,
} from '../server/dhf-doc-store.js';
import type { DhfDocDTO } from '@memoarchitect/tools';

let root: string;

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'memo-dhf-store-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const doc = (over: Partial<DhfDocDTO> = {}): DhfDocDTO => ({
    id: 'DOC-UN-001',
    title: 'User Needs',
    group: 'Requirements',
    templateId: '21cfr820/user-needs',
    content: '---\nid: DOC-UN-001\ntitle: User Needs\n---\n\n# User Needs\n\nBody text.\n',
    createdAt: 1700000000000,
    authors: 'Jane Smith | Lead Engineer',
    approvers: '',
    ...over,
});

describe('DHF doc persistence', () => {
    it('round-trips a document through save and load', () => {
        saveDhfDoc(root, doc());
        const loaded = loadDhfDocs(root);
        expect(loaded).toHaveLength(1);
        expect(loaded[0].id).toBe('DOC-UN-001');
        expect(loaded[0].title).toBe('User Needs');
        expect(loaded[0].group).toBe('Requirements');
        expect(loaded[0].templateId).toBe('21cfr820/user-needs');
        expect(loaded[0].createdAt).toBe(1700000000000);
        expect(loaded[0].authors).toBe('Jane Smith | Lead Engineer');
        expect(loaded[0].content).toContain('# User Needs');
        expect(loaded[0].content).toContain('Body text.');
    });

    it('writes one markdown file per document under dhf/documents', () => {
        saveDhfDoc(root, doc());
        expect(existsSync(join(root, 'dhf', 'documents', 'DOC-UN-001.md'))).toBe(true);
    });

    it('preserves user-added frontmatter keys on save', () => {
        saveDhfDoc(root, doc({
            content: '---\nid: DOC-UN-001\nstatus: draft\ncustom_field: keep-me\n---\n\nBody\n',
        }));
        const raw = readFileSync(join(root, 'dhf', 'documents', 'DOC-UN-001.md'), 'utf8');
        expect(raw).toContain('custom_field: keep-me');
        expect(raw).toContain('status: draft');
        expect(raw).toContain('group: Requirements');
    });

    it('deletes a document file', () => {
        saveDhfDoc(root, doc());
        expect(deleteDhfDoc(root, 'DOC-UN-001')).toBe(true);
        expect(loadDhfDocs(root)).toHaveLength(0);
        expect(deleteDhfDoc(root, 'DOC-UN-001')).toBe(false);
    });

    it('returns empty list when dhf/documents does not exist', () => {
        expect(loadDhfDocs(root)).toEqual([]);
    });
});

describe('DHF settings persistence', () => {
    it('round-trips settings', () => {
        expect(loadDhfSettings(root)).toBeNull();
        saveDhfSettings(root, { company: 'Acme Medical', product: 'GPCA Pump' });
        expect(loadDhfSettings(root)).toEqual({ company: 'Acme Medical', product: 'GPCA Pump' });
    });
});

describe('the system a document belongs to', () => {
    it('round-trips the system through the frontmatter', () => {
        saveDhfDoc(root, doc({ systemId: 'gpcaPump' }));
        expect(readFileSync(join(root, 'dhf', 'documents', 'DOC-UN-001.md'), 'utf8')).toContain('system: gpcaPump');
        expect(loadDhfDocs(root)[0].systemId).toBe('gpcaPump');
    });

    it('writes no system key for a project-wide document', () => {
        saveDhfDoc(root, doc());
        expect(readFileSync(join(root, 'dhf', 'documents', 'DOC-UN-001.md'), 'utf8')).not.toContain('system:');
        expect(loadDhfDocs(root)[0].systemId).toBeUndefined();
    });

    it('drops a system it no longer belongs to instead of leaving the old one', () => {
        saveDhfDoc(root, doc({ systemId: 'gpcaPump' }));
        const saved = loadDhfDocs(root)[0];
        saveDhfDoc(root, { ...saved, systemId: undefined });
        expect(loadDhfDocs(root)[0].systemId).toBeUndefined();
    });

    it('treats a blank system in a hand-edited file as project-wide', () => {
        mkdirSync(join(root, 'dhf', 'documents'), { recursive: true });
        writeFileSync(join(root, 'dhf', 'documents', 'DOC-A.md'), '---\nid: DOC-A\nsystem: "   "\n---\n\n# A\n');
        expect(loadDhfDocs(root)[0].systemId).toBeUndefined();
    });
});

describe('project template library', () => {
    it('lists only markdown files under dhf/templates', () => {
        mkdirSync(join(root, 'dhf', 'templates'), { recursive: true });
        mkdirSync(join(root, 'notes'), { recursive: true });
        mkdirSync(join(root, 'dhf', 'documents'), { recursive: true });
        writeFileSync(join(root, 'dhf', 'templates', 'custom.md'), '---\ntitle: My Custom Template\ncategory: Architecture & Design\nstandard: IEC 62304:2006\n---\n\n# Ignored\n');
        writeFileSync(join(root, 'dhf', 'templates', 'untitled.md'), 'no frontmatter\n\n# Heading Title\n');
        writeFileSync(join(root, 'notes', 'garbage.md'), '# Not a template\n');
        writeFileSync(join(root, 'dhf', 'documents', 'DOC-X.md'), '# existing doc\n');

        const templates = listRepoTemplates(root);
        const paths = templates.map(t => t.path);
        expect(paths).toContain('dhf/templates/custom.md');
        expect(paths).toContain('dhf/templates/untitled.md');
        expect(paths).not.toContain('notes/garbage.md');
        expect(paths).not.toContain('dhf/documents/DOC-X.md');
        const custom = templates.find(t => t.path === 'dhf/templates/custom.md')!;
        expect(custom.title).toBe('My Custom Template');
        expect(custom.category).toBe('Architecture & Design');
        expect(custom.standard).toBe('IEC 62304:2006');
        expect(templates.find(t => t.path === 'dhf/templates/untitled.md')!.title).toBe('Heading Title');
    });

    it('reads a project-local template and rejects path escapes', () => {
        mkdirSync(join(root, 'dhf', 'templates'), { recursive: true });
        writeFileSync(join(root, 'dhf', 'templates', 'tpl.md'), '# T\n');
        expect(readRepoTemplate(root, 'dhf/templates/tpl.md')).toBe('# T\n');
        expect(() => readRepoTemplate(root, '../outside.md')).toThrow();
        expect(() => readRepoTemplate(root, 'missing.md')).toThrow();
    });

    it('adds a reusable template with a safe unique filename and optional category', () => {
        const first = saveRepoTemplate(root, 'Risk Review', '# Risk Review\n\nSections', 'Risk & Safety');
        const second = saveRepoTemplate(root, 'Risk Review', '# Another');
        expect(first).toBe('dhf/templates/risk-review.md');
        expect(second).toBe('dhf/templates/risk-review-2.md');
        const rawFirst = readFileSync(join(root, first), 'utf8');
        expect(rawFirst).toContain('title: Risk Review');
        expect(rawFirst).toContain('category: Risk & Safety');
        expect(listRepoTemplates(root).map(t => t.path).sort()).toEqual([first, second].sort());
    });

    it('strips instance frontmatter and preserves reusable template metadata and standard', () => {
        const sourceDoc = [
            '---',
            'id: DOC-SAD-001',
            'title: Old Document Title',
            'group: Architecture & Design',
            'template: iec-62304/sad',
            'created: 1700000000',
            'system: InfusionPumpSystem',
            'authors:',
            '  - Jane | Lead',
            'approvers:',
            '  - Bob | QA',
            'standard: IEC 62304:2006',
            'clauses:',
            '  - "5.3"',
            '---',
            '# Software Architecture',
            '',
            '```memo-query',
            'kind: SoftwareElement',
            '```',
        ].join('\n');

        const saved = saveRepoTemplate(root, 'Project Software Architecture', sourceDoc, 'Architecture & Design', 'IEC 62304:2006+AMD1:2015');
        const raw = readFileSync(join(root, saved), 'utf8');
        // No duplicate frontmatter blocks.
        expect(raw.match(/^---$/gm)).toHaveLength(2);
        expect(raw).not.toContain('DOC-SAD-001');
        expect(raw).not.toContain('InfusionPumpSystem');
        expect(raw).not.toContain('authors:');
        expect(raw).not.toContain('approvers:');
        expect(raw).toContain('clauses:');
        expect(raw).toContain('standard: IEC 62304:2006+AMD1:2015');
        expect(raw).toContain('# Software Architecture');

        const listed = listRepoTemplates(root).find(t => t.path === saved)!;
        expect(listed).toMatchObject({
            title: 'Project Software Architecture',
            category: 'Architecture & Design',
            standard: 'IEC 62304:2006+AMD1:2015',
        });
    });

    it('stores header, footer, and logo frontmatter when provided to saveRepoTemplate', () => {
        const saved = saveRepoTemplate(
            root,
            'Branded Spec',
            '# Branded Spec\n',
            'Architecture & Design',
            'IEC 62304',
            { header: '**{{system.name}}** | {{id}}', footer: 'Confidential | Page {{page}} of {{pages}}', logo: '/assets/branding/logo.png' },
        );
        const raw = readFileSync(join(root, saved), 'utf8');
        expect(raw).toContain('header: "**{{system.name}}** | {{id}}"');
        expect(raw).toContain('footer: Confidential | Page {{page}} of {{pages}}');
        expect(raw).toContain('logo: /assets/branding/logo.png');
    });

    it('persists branding images under assets/branding/ and rejects invalid extensions', () => {
        const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        const url1 = saveBrandingAsset(root, 'Company Logo.png', `data:image/png;base64,${pngBase64}`);
        const url2 = saveBrandingAsset(root, 'Company Logo.png', pngBase64);
        expect(url1).toBe('/assets/branding/company-logo.png');
        expect(url2).toBe('/assets/branding/company-logo-2.png');
        expect(existsSync(join(root, 'assets', 'branding', 'company-logo.png'))).toBe(true);
        expect(() => saveBrandingAsset(root, 'notes.txt', pngBase64)).toThrow(/image/);
    });
});
