// ─── The Word document built from a DHF document ─────────────────────────────
//
// A real .docx (Office Open XML, a zip), written with the `docx` package: styled headings, tables, lists, a
// table-of-contents field, "Page x of y" in the footer, and pictures. A picture is the PNG of a view (an image
// block carrying its bytes), shrunk to fit the text width. Nothing here touches the filesystem or Node's Buffer, so
// the same document is built in the CLI (`docx-exporter.ts`) and in the browser (Architect's Word download).
// ─────────────────────────────────────────────────────────────────────────────

import {
    AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, Packer, PageNumber, Paragraph,
    ShadingType, Table, TableCell, TableOfContents, TableRow, TextRun, WidthType, type ParagraphChild,
} from 'docx';
import type { DhfBlock, DhfDocument, DhfInline, DhfLogoImage, DhfTable } from '../document-ir.js';

/** The document as a Blob, for a browser download. */
export function docxToBlob(doc: DhfDocument): Promise<Blob> {
    return Packer.toBlob(buildDocxDocument(doc));
}

/** The document as bytes, for a file. */
export function docxToBytes(doc: DhfDocument): Promise<Uint8Array> {
    return Packer.toBuffer(buildDocxDocument(doc));
}

function base64ToBytes(base64: string): Uint8Array {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

/** The widest a picture may be on the page: US Letter less 1in margins, 6.5in at 96 dpi. */
export const WORD_TEXT_WIDTH_PX = 624;

/**
 * A picture's size on the page: its own, shrunk to fit the text width, never enlarged. The PNG is drawn at twice the
 * size it is shown at, so its pixels are halved to the size it was drawn at.
 */
export function fitToPage(width: number, height: number, max = WORD_TEXT_WIDTH_PX): { width: number; height: number } {
    const natural = { width: Math.max(1, Math.round(width / 2)), height: Math.max(1, Math.round(height / 2)) };
    if (natural.width <= max) return natural;
    return { width: max, height: Math.max(1, Math.round(natural.height * max / natural.width)) };
}

const INK = '1B3A4B';
const MUTED = '6B7280';
const BADGE_COLOR: Record<string, string> = { success: '059669', warning: 'D97706', error: 'DC2626', info: '2563EB', neutral: '374151' };

function logoImageRun(img: DhfLogoImage, maxHeightPx: number, maxWidthPx = 220): ImageRun {
    const scale = Math.min(1, maxHeightPx / Math.max(1, img.height), maxWidthPx / Math.max(1, img.width));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    return new ImageRun({
        type: img.mime === 'image/jpeg' ? 'jpg' : 'png',
        data: base64ToBytes(img.base64),
        transformation: { width, height },
        altText: { name: 'Logo', title: 'Logo', description: 'Organization logo' },
    });
}

function chromeRuns(templateText: string): ParagraphChild[] {
    const out: ParagraphChild[] = [];
    const tokens = templateText.split(/(\{\{page\}\}|\{\{pages\}\})/g);
    for (const token of tokens) {
        if (token === '{{page}}') {
            out.push(new TextRun({ children: [PageNumber.CURRENT], size: 18, color: MUTED }));
        } else if (token === '{{pages}}') {
            out.push(new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 18, color: MUTED }));
        } else if (token) {
            const formatted = token.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
            for (const part of formatted) {
                if (!part) continue;
                if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
                    out.push(new TextRun({ text: part.slice(2, -2), bold: true, size: 18, color: MUTED }));
                } else if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
                    out.push(new TextRun({ text: part.slice(1, -1), italics: true, size: 18, color: MUTED }));
                } else {
                    out.push(new TextRun({ text: part, size: 18, color: MUTED }));
                }
            }
        }
    }
    return out;
}

export function buildDocxDocument(doc: DhfDocument): Document {
    const { frontmatter, sections } = doc;
    const date = new Date(frontmatter.generatedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    const byline = [frontmatter.project, frontmatter.organization, date, frontmatter.version ? `v${frontmatter.version}` : undefined]
        .filter(Boolean).join(' — ');

    const children: (Paragraph | Table | TableOfContents)[] = [
        ...(frontmatter.logo ? [new Paragraph({ spacing: { after: 160 }, children: [logoImageRun(frontmatter.logo, 48)] })] : []),
        new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: frontmatter.title, color: INK })] }),
        new Paragraph({ children: [new TextRun({ text: byline, bold: true })] }),
    ];
    if (frontmatter.standards && frontmatter.standards.length > 0) {
        children.push(new Paragraph({ children: [new TextRun({ text: `Standards: ${frontmatter.standards.join(', ')}`, italics: true })] }));
    }
    // A field Word fills when the file is opened (it asks to update fields) or on "Update Field".
    children.push(new TableOfContents('Table of Contents', { hyperlink: true, headingStyleRange: '1-3' }));

    for (const section of sections) {
        if (section.title) children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(section.title)] }));
        for (const block of section.blocks) children.push(...renderBlock(block));
    }

    if (frontmatter.approvers && frontmatter.approvers.length > 0) {
        children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('Approvals')] }));
        children.push(table(['Name', 'Role', 'Date', 'Signature'],
            frontmatter.approvers.map(a => [a.name, a.role, a.date || '________', '________________'])));
    }
    children.push(new Paragraph({
        spacing: { before: 480 },
        border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB', space: 6 } },
        children: [new TextRun({ text: `Generated by MEMO Architect — ${frontmatter.generatedAt}`, size: 18, color: '9CA3AF' })],
    }));

    const headerLogo = frontmatter.compactLogo ?? frontmatter.logo;
    const headerChildren: ParagraphChild[] = [];
    if (headerLogo) headerChildren.push(logoImageRun(headerLogo, 24, 120));
    if (headerLogo && frontmatter.headerText) headerChildren.push(new TextRun({ text: '   ', size: 18, color: MUTED }));
    if (frontmatter.headerText) headerChildren.push(...chromeRuns(frontmatter.headerText));

    const footerChildren: ParagraphChild[] = frontmatter.footerText
        ? chromeRuns(frontmatter.footerText)
        : [new TextRun({ children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES], size: 18, color: MUTED })];

    return new Document({
        creator: 'MEMO Architect',
        title: frontmatter.title,
        features: { updateFields: true },
        styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
        sections: [{
            properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } } },
            ...(headerChildren.length > 0 ? {
                headers: {
                    default: new Header({
                        children: [new Paragraph({
                            border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB', space: 4 } },
                            children: headerChildren,
                        })],
                    }),
                },
            } : {}),
            footers: {
                default: new Footer({
                    children: [new Paragraph({
                        alignment: AlignmentType.CENTER,
                        border: frontmatter.footerText ? { top: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB', space: 4 } } : undefined,
                        children: footerChildren,
                    })],
                }),
            },
            children,
        }],
    });
}

function runs(inlines: DhfInline[]): ParagraphChild[] {
    return inlines.map(inline => {
        if (inline.type === 'xref') return new TextRun({ text: inline.label, bold: true });
        if (inline.type === 'badge') return new TextRun({ text: inline.label, bold: true, color: BADGE_COLOR[inline.variant] });
        return new TextRun({
            text: inline.value,
            bold: inline.bold,
            italics: inline.italic,
            font: inline.code ? 'Courier New' : undefined,
            underline: inline.change === 'added' ? {} : undefined,
            color: inline.change === 'added' ? '166534' : inline.change === 'removed' ? '991B1B' : undefined,
            strike: inline.change === 'removed',
        });
    });
}

function table(headers: string[] | undefined, rows: string[][]): Table {
    const cell = (text: string, header: boolean) => new TableCell({
        shading: header ? { type: ShadingType.CLEAR, fill: 'F3F4F6', color: 'auto' } : undefined,
        children: [new Paragraph({ children: [new TextRun({ text, bold: header, size: 20 })] })],
    });
    return new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
            ...(headers ? [new TableRow({ tableHeader: true, children: headers.map(h => cell(h, true)) })] : []),
            ...rows.map(r => new TableRow({ children: r.map(c => cell(c, false)) })),
        ],
    });
}

function inlineTable(t: DhfTable): Table {
    const cell = (inlines: DhfInline[], header: boolean) => new TableCell({
        shading: header ? { type: ShadingType.CLEAR, fill: 'F3F4F6', color: 'auto' } : undefined,
        children: [new Paragraph({ children: runs(inlines) })],
    });
    return new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
            ...(t.headers.length > 0 ? [new TableRow({ tableHeader: true, children: t.headers.map(h => cell(h.content, true)) })] : []),
            ...t.rows.map(r => new TableRow({ children: r.cells.map(c => cell(c.content, !!c.header)) })),
        ],
    });
}

// The section title is Heading 1; blocks inside a section start at level 3 (markdown ###),
// so level 3 is Heading 2 and level 4 Heading 3 — no skipped levels in Word's outline.
const HEADINGS = [HeadingLevel.HEADING_2, HeadingLevel.HEADING_3] as const;

function renderBlock(block: DhfBlock): (Paragraph | Table)[] {
    switch (block.type) {
        case 'heading':
            return [new Paragraph({ heading: HEADINGS[Math.max(0, Math.min(block.level, 4) - 3)], children: [new TextRun(block.text)] })];
        case 'paragraph':
            return [new Paragraph({ spacing: { after: 120 }, children: runs(block.content) })];
        case 'table':
            return [inlineTable(block), new Paragraph({ children: [] })];
        case 'list':
            return block.items.map((item, i) => new Paragraph(block.ordered
                ? { indent: { left: 360, hanging: 360 }, children: [new TextRun(`${i + 1}.\t`), ...runs(item)] }
                : { bullet: { level: 0 }, children: runs(item) }));
        case 'badge':
            return [new Paragraph({ children: [new TextRun({ text: block.label, bold: true, color: BADGE_COLOR[block.variant] })] })];
        case 'metric':
            return [new Paragraph({ children: [new TextRun({ text: `${block.label}: `, bold: true }), new TextRun(`${block.value}${block.unit ? ` ${block.unit}` : ''}`)] })];
        case 'metric-group':
            return block.metrics.flatMap(m => renderBlock(m));
        case 'progress': {
            const pct = block.max > 0 ? Math.round((block.value / block.max) * 100) : 0;
            return [new Paragraph({ children: [new TextRun({ text: `${block.label}: `, bold: true }), new TextRun(`${block.value}/${block.max} (${pct}%)`)] })];
        }
        case 'image': {
            // The picture is the PNG of the view, inside the file; one without bytes is named, with where it is.
            if (!block.data) return [new Paragraph({ children: [new TextRun({ text: `[Diagram: ${block.alt} — ${block.src}]`, italics: true })] })];
            const size = fitToPage(block.data.width, block.data.height);
            return [new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 120, after: 120 },
                children: [new ImageRun({
                    type: 'png',
                    data: base64ToBytes(block.data.base64),
                    transformation: size,
                    altText: { name: block.alt, title: block.alt, description: block.alt },
                })],
            })];
        }
        case 'divider':
            return [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E5E7EB', space: 1 } }, children: [] })];
        default:
            return [];
    }
}
