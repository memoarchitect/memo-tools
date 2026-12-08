import { describe, it, expect } from 'vitest';
import { docxToBytes } from '../dhf/exporters/docx-document.js';
import { heading, paragraph, text, type DhfDocument } from '../dhf/document-ir.js';

const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('buildDocxDocument chrome', () => {
    it('builds valid docx bytes with logo, compactLogo, headerText, and footerText', async () => {
        const doc: DhfDocument = {
            frontmatter: {
                documentId: 'DOC-SAS-001',
                title: 'Software Architecture Specification',
                project: 'InfusionPumpSystem',
                organization: 'Acme Medical',
                version: '1.0',
                generatedAt: '2026-12-07T00:00:00.000Z',
                headerText: '**InfusionPumpSystem** | DOC-SAS-001',
                footerText: 'Confidential — Acme Medical | Page {{page}} of {{pages}}',
                logo: { mime: 'image/png', base64: TINY_PNG, width: 120, height: 40 },
                compactLogo: { mime: 'image/png', base64: TINY_PNG, width: 60, height: 20 },
            },
            sections: [
                {
                    id: 'sec-1',
                    title: 'Overview',
                    blocks: [heading(3, 'Architecture'), paragraph(text('System overview.'))],
                },
            ],
            status: 'complete',
            totalElements: 0,
            totalGaps: 0,
        };

        const bytes = await docxToBytes(doc);
        expect(bytes.length).toBeGreaterThan(1000);
        // ZIP signature PK\x03\x04
        expect(bytes[0]).toBe(0x50);
        expect(bytes[1]).toBe(0x4b);
    });
});
