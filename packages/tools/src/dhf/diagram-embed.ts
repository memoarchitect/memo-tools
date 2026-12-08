// ─── A diagram in a document ─────────────────────────────────────────────────
//
// The one place a document's diagram reference is read, checked, resolved and
// turned into text. Two spellings say the same thing:
//
//   {{diagram:VIEW-ARCH-01 include=both caption=false height=520}}
//
//   ```memo-query
//   select: diagram
//   ref: VIEW-ARCH-01        # the view's id, short id or name
//   include: both            # diagram (default) | both | description | full
//   caption: false           # default true: the view's title over the picture
//   height: 520              # preview height in pixels
//   ```
//
// `diagram` is the picture alone; `description` is the view's authored
// description alone; `both` is the picture then the description; `full` adds a
// table of the elements the view exposes. The picture is drawn by whoever
// renders the document (a live canvas in MEMO Architect, a PNG in its exports,
// a note on the command line); everything else is the Markdown written here,
// so every surface says the same words.
// ─────────────────────────────────────────────────────────────────────────────

import * as yaml from 'yaml';
import type { DiagramDTO, MemoElement, MemoModelDTO } from '../model/semantic.js';

/** What a diagram reference includes, in the order a reader meets them. */
export const DIAGRAM_INCLUDES = ['diagram', 'both', 'description', 'full'] as const;
export type DiagramInclude = (typeof DIAGRAM_INCLUDES)[number];

/** The preview height a diagram is drawn at when the reference names none. */
export const DIAGRAM_DEFAULT_HEIGHT = 480;

/** A checked diagram reference. */
export interface DiagramEmbed {
    ref: string;
    include: DiagramInclude;
    /** Whether the view's title is shown. */
    caption: boolean;
    height?: number;
}

/** A reference as read: the embed when it is valid, else what is wrong with it. */
export interface DiagramEmbedReading {
    embed?: DiagramEmbed;
    problems: string[];
}

const QUERY_KEYS = ['caption', 'height', 'include', 'ref', 'select'];
const DIRECTIVE_KEYS = ['caption', 'height', 'include'];

function isInclude(value: unknown): value is DiagramInclude {
    return typeof value === 'string' && (DIAGRAM_INCLUDES as readonly string[]).includes(value);
}

/**
 * Read a `select: diagram` block's keys, as YAML gives them: `caption` a
 * boolean, `height` a number.
 */
export function diagramEmbedFromQuery(spec: Record<string, unknown>): DiagramEmbedReading {
    const problems: string[] = [];
    for (const key of Object.keys(spec)) {
        if (!QUERY_KEYS.includes(key)) {
            problems.push(`\`${key}:\` does not apply to \`select: diagram\` (known: ${QUERY_KEYS.join(', ')})`);
        }
    }
    const ref = typeof spec.ref === 'string' ? spec.ref.trim() : '';
    if (!ref) problems.push('`select: diagram` needs `ref:`, the id, short id, or name of a diagram');
    if (spec.include !== undefined && !isInclude(spec.include)) {
        problems.push(`unknown \`include: ${String(spec.include)}\` (known: ${DIAGRAM_INCLUDES.join(', ')})`);
    }
    if (spec.caption !== undefined && typeof spec.caption !== 'boolean') {
        problems.push('`caption:` must be true or false');
    }
    const height = spec.height;
    if (height !== undefined && (typeof height !== 'number' || !Number.isFinite(height) || height <= 0)) {
        problems.push('`height:` must be a positive number');
    }
    if (problems.length > 0) return { problems };
    return {
        problems,
        embed: {
            ref,
            include: (spec.include as DiagramInclude | undefined) ?? 'diagram',
            caption: spec.caption !== false,
            ...(typeof height === 'number' ? { height } : {}),
        },
    };
}

/** Read the body of a ```memo-query``` block that says `select: diagram`. */
export function parseDiagramQuery(block: string): DiagramEmbedReading {
    let spec: unknown;
    try {
        spec = yaml.parse(block);
    } catch (error) {
        return { problems: [`the block is not valid YAML: ${(error as Error).message}`] };
    }
    if (typeof spec !== 'object' || spec === null) return { problems: ['the block is empty'] };
    return diagramEmbedFromQuery(spec as Record<string, unknown>);
}

/**
 * Read a `{{diagram:ref key=value …}}` directive, its options already split
 * from the ref. Every value is text here: `caption=false`, `height=520`.
 */
export function diagramEmbedFromDirective(ref: string, options: Record<string, string>): DiagramEmbedReading {
    const problems: string[] = [];
    for (const key of Object.keys(options)) {
        if (!DIRECTIVE_KEYS.includes(key)) {
            problems.push(`\`${key}=\` does not apply to a diagram (known: ${DIRECTIVE_KEYS.join(', ')})`);
        }
    }
    const trimmed = ref.trim();
    if (!trimmed) problems.push('a diagram needs the id, short id, or name of a view');
    const { include, caption, height } = options;
    if (include !== undefined && !isInclude(include)) {
        problems.push(`unknown \`include=${include}\` (known: ${DIAGRAM_INCLUDES.join(', ')})`);
    }
    if (caption !== undefined && caption !== 'true' && caption !== 'false') {
        problems.push('`caption=` must be true or false');
    }
    const parsedHeight = height === undefined ? undefined : Number(height);
    if (parsedHeight !== undefined && (!Number.isFinite(parsedHeight) || parsedHeight <= 0)) {
        problems.push('`height=` must be a positive number');
    }
    if (problems.length > 0) return { problems };
    return {
        problems,
        embed: {
            ref: trimmed,
            include: (include as DiagramInclude | undefined) ?? 'diagram',
            caption: caption !== 'false',
            ...(parsedHeight !== undefined ? { height: parsedHeight } : {}),
        },
    };
}

/**
 * Split a directive body into its ref and its trailing `key=value` options.
 * Everything before the options is the ref, so a view named with spaces still
 * resolves: `Pump Context View height=520` is `Pump Context View` at 520.
 */
export function splitDirectiveOptions(body: string): { ref: string; options: Record<string, string> } {
    const tokens = body.trim().split(/\s+/).filter(Boolean);
    const options: Record<string, string> = {};
    while (tokens.length > 1 && /^[a-zA-Z]+=\S*$/.test(tokens[tokens.length - 1])) {
        const [key, value] = tokens.pop()!.split('=');
        options[key] = value;
    }
    return { ref: tokens.join(' '), options };
}

/** Read the body of a `{{diagram:…}}` directive (what follows `diagram:`). */
export function parseDiagramDirective(body: string): DiagramEmbedReading {
    const { ref, options } = splitDirectiveOptions(body);
    return diagramEmbedFromDirective(ref, options);
}

const norm = (s: string | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/view$/, '');

/**
 * The view a reference names. References are written by hand, so this matches
 * tolerantly: exact id or short id, then case/punctuation-insensitive id or name
 * with an optional "view" suffix, then containment for six characters or more
 * ("software-architecture" finds "GPCA_SoftwareArchitectureView").
 */
export function resolveDiagramRef(model: MemoModelDTO | null | undefined, ref: string): DiagramDTO | undefined {
    const diagrams = model?.diagrams ?? [];
    const wanted = norm(ref);
    return diagrams.find(d => d.id === ref || d.shortId === ref)
        ?? diagrams.find(d => norm(d.id) === wanted || norm(d.name) === wanted)
        ?? diagrams.find(d => wanted.length >= 6 && (norm(d.name).includes(wanted) || norm(d.id).includes(wanted)));
}

/** A view's authored description, else its view element's `doc`, else its short description. */
export function diagramDescription(model: MemoModelDTO | null | undefined, diagram: DiagramDTO): string {
    const direct = diagram.description?.trim();
    if (direct) return direct;
    const el = diagram.elementId ? model?.elements?.[diagram.elementId] : undefined;
    return el?.doc?.trim() || el?.attributes?.shortDescription?.trim() || '';
}

/** The model elements a view exposes, each once, by name. */
export function diagramElements(model: MemoModelDTO | null | undefined, diagram: DiagramDTO): MemoElement[] {
    if (!model?.elements || !diagram.elementIds?.length) return [];
    const out: MemoElement[] = [];
    for (const id of new Set(diagram.elementIds)) {
        const el = model.elements[id];
        if (el) out.push(el);
    }
    return out.sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
}

function mdCell(text: unknown): string {
    const s = text === undefined || text === null ? '' : String(text).trim();
    return s ? s.replace(/\s+/g, ' ').replace(/\|/g, '\\|') : '—';
}

/**
 * The words a reference adds around its picture, as Markdown: the description
 * (titled when it stands alone and the caption is on) and, for `full`, the
 * exposed elements table. Empty for `diagram`.
 */
export function diagramTextMarkdown(model: MemoModelDTO, diagram: DiagramDTO, embed: DiagramEmbed): string {
    if (embed.include === 'diagram') return '';
    const heading = embed.include === 'description' && embed.caption ? `#### ${diagram.name}\n\n` : '';
    const parts = [`${heading}${diagramDescription(model, diagram) || '_No description authored on this view._'}`];
    if (embed.include === 'full') {
        const elements = diagramElements(model, diagram);
        parts.push(elements.length === 0
            ? '_No elements exposed on this view._'
            : [
                '| Element | Kind | Description |',
                '| --- | --- | --- |',
                ...elements.map(el => `| ${mdCell(el.name || el.id)} | ${mdCell(el.kind)} | ${mdCell(el.doc)} |`),
            ].join('\n'));
    }
    return parts.join('\n\n');
}

/** Whether a reference draws the picture (every include but `description`). */
export function diagramDrawsPicture(embed: DiagramEmbed): boolean {
    return embed.include !== 'description';
}

/** The `{{diagram:…}}` directive for an embed, defaults left out. */
export function diagramDirectiveText(embed: DiagramEmbed): string {
    const parts = [embed.ref.trim()];
    if (embed.include !== 'diagram') parts.push(`include=${embed.include}`);
    if (!embed.caption) parts.push('caption=false');
    if (diagramDrawsPicture(embed) && embed.height && embed.height !== DIAGRAM_DEFAULT_HEIGHT) {
        parts.push(`height=${Math.round(embed.height)}`);
    }
    return `{{diagram:${parts.join(' ')}}}`;
}

/** The ```memo-query``` block for an embed, defaults left out. */
export function diagramQueryBlock(embed: DiagramEmbed): string {
    const lines = ['```memo-query', 'select: diagram', `ref: ${embed.ref.trim()}`];
    if (embed.include !== 'diagram') lines.push(`include: ${embed.include}`);
    if (!embed.caption) lines.push('caption: false');
    if (diagramDrawsPicture(embed) && embed.height && embed.height !== DIAGRAM_DEFAULT_HEIGHT) {
        lines.push(`height: ${Math.round(embed.height)}`);
    }
    lines.push('```');
    return lines.join('\n');
}
