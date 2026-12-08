// ─── DHF Document Store ──────────────────────────────────────────────────────
//
// File-backed persistence for DHF workbench documents. Each document is one
// markdown file under <projectRoot>/dhf/documents/<id>.md whose YAML
// frontmatter carries the workbench metadata (id, title, group, system,
// template, authors, approvers, created). The frontmatter in the file and the one shown
// in the web editor are the same block — saving merges the workbench metadata
// into whatever frontmatter the user typed, so hand edits survive.
//
// Project templates live separately under dhf/templates/.
// ─────────────────────────────────────────────────────────────────────────────

import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, unlinkSync, realpathSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { DhfDocDTO, DhfSettingsDTO, DhfRepoTemplateInfo } from '@memoarchitect/tools';

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

function docsDir(projectRoot: string): string {
    return resolve(projectRoot, 'dhf', 'documents');
}

function settingsPath(projectRoot: string): string {
    return resolve(projectRoot, '.memo', 'dhf-settings.json');
}

const safeId = (id: string): string => id.replace(/[^a-zA-Z0-9._-]/g, '_');

function docPath(projectRoot: string, docId: string): string {
    return resolve(docsDir(projectRoot), `${safeId(docId)}.md`);
}

/** Split markdown into { frontmatter object, body }. Malformed YAML → empty meta. */
function splitFrontmatter(md: string): { meta: Record<string, unknown>; body: string } {
    const m = md.match(FRONTMATTER_RE);
    if (!m) return { meta: {}, body: md };
    let meta: Record<string, unknown> = {};
    try { meta = (parseYaml(m[1]) as Record<string, unknown>) ?? {}; } catch { /* keep raw body */ }
    return { meta, body: md.slice(m[0].length) };
}

/** "Name | Role" lines ↔ frontmatter string list */
const linesToList = (raw: string): string[] => raw.split('\n').map(l => l.trim()).filter(Boolean);
const listToLines = (v: unknown): string =>
    Array.isArray(v) ? v.map(String).join('\n') : typeof v === 'string' ? v : '';

// ─── Documents ────────────────────────────────────────────────────────────────

export function loadDhfDocs(projectRoot: string): DhfDocDTO[] {
    const dir = docsDir(projectRoot);
    if (!existsSync(dir)) return [];
    const docs: DhfDocDTO[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
        try {
            const content = readFileSync(resolve(dir, entry.name), 'utf8');
            const { meta } = splitFrontmatter(content);
            const id = typeof meta.id === 'string' ? meta.id : entry.name.replace(/\.md$/, '');
            docs.push({
                id,
                title: typeof meta.title === 'string' ? meta.title : id,
                group: typeof meta.group === 'string' ? meta.group : '',
                systemId: typeof meta.system === 'string' && meta.system.trim() ? meta.system : undefined,
                templateId: typeof meta.template === 'string' ? meta.template : '',
                content,
                createdAt: typeof meta.created === 'number' ? meta.created : 0,
                authors: listToLines(meta.authors),
                approvers: listToLines(meta.approvers),
            });
        } catch { /* unreadable file is skipped */ }
    }
    return docs.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export function saveDhfDoc(projectRoot: string, doc: DhfDocDTO): void {
    const dir = docsDir(projectRoot);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    // Merge workbench metadata into the frontmatter the user may have edited
    const { meta, body } = splitFrontmatter(doc.content);
    const merged: Record<string, unknown> = {
        ...meta,
        id: doc.id,
        title: typeof meta.title === 'string' && meta.title.trim() ? meta.title : doc.title,
        group: doc.group,
        template: doc.templateId,
        created: doc.createdAt,
    };
    // A project-wide document carries no `system:` key at all, rather than an
    // empty one: the absence is the fact, and an empty string would round-trip
    // back as a system named "".
    if (doc.systemId) merged.system = doc.systemId; else delete merged.system;
    if (doc.authors.trim()) merged.authors = linesToList(doc.authors); else delete merged.authors;
    if (doc.approvers.trim()) merged.approvers = linesToList(doc.approvers); else delete merged.approvers;
    const fm = stringifyYaml(merged).trimEnd();
    writeFileSync(docPath(projectRoot, doc.id), `---\n${fm}\n---\n${body}`, 'utf8');
}

export function deleteDhfDoc(projectRoot: string, docId: string): boolean {
    const p = docPath(projectRoot, docId);
    if (!existsSync(p)) return false;
    unlinkSync(p);
    return true;
}

// ─── Settings ────────────────────────────────────────────────────────────────

export function loadDhfSettings(projectRoot: string): DhfSettingsDTO | null {
    const p = settingsPath(projectRoot);
    if (!existsSync(p)) return null;
    try { return JSON.parse(readFileSync(p, 'utf8')) as DhfSettingsDTO; } catch { return null; }
}

export function saveDhfSettings(projectRoot: string, settings: DhfSettingsDTO): void {
    const dir = resolve(projectRoot, '.memo');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(settingsPath(projectRoot), JSON.stringify(settings, null, 2), 'utf8');
}

// ─── Repo templates ──────────────────────────────────────────────────────────

function templatesDir(projectRoot: string): string {
    return resolve(projectRoot, 'dhf', 'templates');
}

/** Markdown files in the project usable as custom document templates. */
export function listRepoTemplates(projectRoot: string): DhfRepoTemplateInfo[] {
    const root = realpathSync(resolve(projectRoot));
    const templateRoot = templatesDir(root);
    if (!existsSync(templateRoot)) return [];
    const out: DhfRepoTemplateInfo[] = [];
    const walk = (dir: string, depth: number): void => {
        if (depth > 6 || out.length >= 200) return;
        let entries;
        try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) {
            if (entry.name.startsWith('.')) continue;
            const full = resolve(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full, depth + 1);
            } else if (entry.isFile() && entry.name.endsWith('.md')) {
                out.push({ path: relative(root, full), ...templateMeta(full) });
            }
        }
    };
    walk(templateRoot, 0);
    return out.sort((a, b) => a.path.localeCompare(b.path));
}

const TEMPLATE_INSTANCE_META_KEYS = new Set([
    'id', 'group', 'template', 'created', 'system', 'authors', 'approvers',
]);

/** Persist a reusable project template and return its project-relative path. */
export function saveRepoTemplate(
    projectRoot: string,
    title: string,
    content: string,
    category?: string,
    standard?: string,
    extras?: { header?: string; footer?: string; logo?: string },
): string {
    const cleanTitle = title.trim();
    if (!cleanTitle) throw new Error('Template title is required.');
    const slug = cleanTitle.toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'template';
    const dir = templatesDir(projectRoot);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    let filename = `${slug}.md`;
    let suffix = 2;
    while (existsSync(resolve(dir, filename))) filename = `${slug}-${suffix++}.md`;

    const { meta: existingMeta, body: rawBody } = splitFrontmatter(content);
    const meta: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(existingMeta)) {
        if (!TEMPLATE_INSTANCE_META_KEYS.has(key)) meta[key] = value;
    }
    meta.title = cleanTitle;
    if (category?.trim()) meta.category = category.trim();
    else delete meta.category;
    if (standard !== undefined) {
        if (standard.trim()) meta.standard = standard.trim();
        else delete meta.standard;
    }
    if (extras?.header !== undefined) {
        if (extras.header.trim()) meta.header = extras.header.trim();
        else delete meta.header;
    }
    if (extras?.footer !== undefined) {
        if (extras.footer.trim()) meta.footer = extras.footer.trim();
        else delete meta.footer;
    }
    if (extras?.logo !== undefined) {
        if (extras.logo.trim()) meta.logo = extras.logo.trim();
        else delete meta.logo;
    }

    const body = rawBody.trim() || `# ${cleanTitle}\n\n_[TODO: Add template content]_`;
    const frontmatter = stringifyYaml(meta).trimEnd();
    const markdown = `---\n${frontmatter}\n---\n\n${body}\n`;
    const path = resolve(dir, filename);
    writeFileSync(path, markdown, 'utf8');
    return relative(resolve(projectRoot), path).split('\\').join('/');
}

const BRANDING_EXTS = new Set(['.png', '.jpg', '.jpeg', '.svg', '.webp', '.gif']);
const MAX_BRANDING_BYTES = 5 * 1024 * 1024;

/** Persist an uploaded branding image under assets/branding/ and return its server URL. */
export function saveBrandingAsset(projectRoot: string, filename: string, base64: string): string {
    const rawExt = extname(filename.trim()).toLowerCase();
    if (!BRANDING_EXTS.has(rawExt)) {
        throw new Error('Logo must be a PNG, JPG, SVG, WebP, or GIF image.');
    }
    const cleanBase64 = base64.replace(/^data:[^;]+;base64,/i, '').trim();
    const bytes = Buffer.from(cleanBase64, 'base64');
    if (bytes.length === 0) throw new Error('Uploaded image is empty.');
    if (bytes.length > MAX_BRANDING_BYTES) throw new Error('Uploaded image exceeds 5 MB limit.');

    const stem = filename.trim().slice(0, -rawExt.length)
        .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'logo';
    const dir = resolve(projectRoot, 'assets', 'branding');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    let outName = `${stem}${rawExt}`;
    let suffix = 2;
    while (existsSync(resolve(dir, outName))) outName = `${stem}-${suffix++}${rawExt}`;
    writeFileSync(resolve(dir, outName), bytes);
    return `/assets/branding/${outName}`;
}

function templateMeta(fullPath: string): { title: string; category?: string; standard?: string } {
    const fallback = fullPath.split('/').pop()!.replace(/\.md$/, '');
    try {
        const md = readFileSync(fullPath, 'utf8');
        const { meta, body } = splitFrontmatter(md);
        const category = typeof meta.category === 'string' && meta.category.trim() ? meta.category.trim() : undefined;
        const standard = typeof meta.standard === 'string' && meta.standard.trim() ? meta.standard.trim() : undefined;
        let title = typeof meta.title === 'string' && meta.title.trim() ? meta.title.trim() : '';
        if (!title) {
            const h = body.match(/^#\s+(.+)$/m);
            title = h ? h[1].trim() : fallback;
        }
        return { title, ...(category ? { category } : {}), ...(standard ? { standard } : {}) };
    } catch { /* fall through to filename */ }
    return { title: fallback };
}

/** Read one project-local markdown file, guarding against path escape. */
export function readRepoTemplate(projectRoot: string, requestedPath: string): string {
    const root = realpathSync(resolve(projectRoot));
    const requested = resolve(root, requestedPath);
    if (!existsSync(requested)) throw new Error('Template file does not exist.');
    const real = realpathSync(requested);
    const rel = relative(root, real);
    const outside = rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel);
    if (outside || extname(real).toLowerCase() !== '.md') {
        throw new Error('Template must be a project-local .md file.');
    }
    return readFileSync(real, 'utf8');
}
