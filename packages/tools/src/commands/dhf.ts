// ─── DHF CLI Commands ────────────────────────────────────────────────────────
//
// Full DHF workbench CLI: export, status, snapshot, redline, diff, review-packet.
// Replaces the M58 stub with Phase 13 implementation.
// ─────────────────────────────────────────────────────────────────────────────

import { computeWorkspaceMembership, selectWorkspace, workspaceMembershipToDTO, type WorkspaceScope } from '../model/workspace-membership.js';
import { modelToDTO, type MemoModelDTO } from '../model/semantic.js';
import { narrowModel } from '../model/narrow-model.js';
import { compileDeviceDhf } from '../dhf/device-dhf.js';
import { viewerModel } from '../operations/project-snapshot.js';
import type { BuilderRegistries } from '../model/complete-model.js';
import { resolve, dirname } from 'node:path';
import { writeFileSync, mkdirSync, existsSync, rmSync, readdirSync } from 'node:fs';
import chalk from 'chalk';
import {
    findConfigFile, computeCompleteness, DHF_DOCUMENT_TYPES, getDocumentType,
    getDocumentsByGroup, getAllDocumentIds, compileDocument, loadDhfConfig, isDocumentEnabled,
    getPlugin, getAvailableFormats, createSnapshot, saveSnapshot, loadSnapshots,
    loadLatestSnapshot, diffSnapshots, generateRedlineDocument, createQueryContext,
    loadDhfConfigV2, isDhfConfigV2, resolveManifestDocuments, compileMarkdownDocument,
    compileMarkdownContent, markdownToDhfDocument, DiagramPictures, attachImageData, type DiagramRenderer,
} from '@memoarchitect/tools';
import { readFileSync } from 'node:fs';
import { loadDhfDocs, loadDhfSettings } from '../server/dhf-doc-store.js';
import { buildStandardsReport } from './standards.js';
import type { DhfExportFormat, DhfDocument, MemoModel, MEMOConfig, DhfConfig } from '@memoarchitect/tools';
import type { ValidationResult, CompletenessReport } from '@memoarchitect/tools';
import { loadAndResolveConfig } from '../server/config-resolver.js';
import { loadProjectModel } from '../toolchain/project-model.js';
import { validateProject } from '../toolchain/project-validation.js';

// ─── Shared: find SysML files ────────────────────────────────────────────────


// ─── Shared: load model ──────────────────────────────────────────────────────

interface LoadedModel {
    model: MemoModel;
    config: MEMOConfig;
    validation: ValidationResult;
    completeness: CompletenessReport;
    dhfConfig: DhfConfig | undefined;
    queryCtx: ReturnType<typeof createQueryContext>;
    workspace: WorkspaceScope | undefined;
    projectRoot: string;
    kindRegistry: BuilderRegistries['kindRegistry'] | undefined;
}

async function loadModel(workspaceName?: string): Promise<LoadedModel> {
    const cwd = process.cwd();
    const configPath = findConfigFile(cwd);
    if (!configPath) {
        console.error(chalk.red('No memo config found.'));
        process.exit(1);
    }

    const config = loadAndResolveConfig(configPath);
    const project = await loadProjectModel({ projectRoot: dirname(configPath), config });
    const { model, registries: ontologyRegistries } = project;
    // `--workspace`: the same selection, refusals and scoping as `memo validate --workspace`.
    let workspace: WorkspaceScope | undefined;
    if (workspaceName !== undefined) {
        if (!ontologyRegistries?.kindRegistry || !ontologyRegistries.relationshipRegistry) {
            console.error(chalk.red('--workspace needs the ontology registries the model was built with.'));
            process.exit(1);
        }
        const selection = selectWorkspace(model, computeWorkspaceMembership(model, ontologyRegistries), workspaceName);
        if (!selection.ok) {
            console.error(chalk.red(`--workspace: ${selection.message}`));
            process.exit(1);
        }
        workspace = selection.scope;
        console.log(chalk.gray(`Workspace: ${workspace.name} (${workspace.scope}), ${workspace.subjects.size} elements`));
    }
    const { validation } = await validateProject(dirname(configPath), project, { workspace });
    const completeness = computeCompleteness(
        workspace ? narrowModel(model, new Map([...model.elements].filter(([id]) => workspace!.subjects.has(id)))) : model,
        validation);
    const dhfConfig = loadDhfConfig(cwd);
    // The standards report rides on the context so a ```memo-standards``` block
    // in an exported document is the same computation `memo validate --standards`
    // prints. It cannot be derived from the model here: an unclaimed clause is
    // not in the model, which is exactly what makes it worth reporting.
    const standardsReport = buildStandardsReport({ model, registries: ontologyRegistries, projectRoot: cwd });
    const queryCtx = createQueryContext(model, validation, completeness, config, standardsReport, workspace);
    // The model as the Architect reads it, with the ontology's kinds and the workspaces: what an interfaces section
    // renders from, so the exported document says what the preview says. Built on first use.
    let view: MemoModelDTO | undefined;
    queryCtx.modelView = () => view ??= modelToDTO(model, {
        registries: ontologyRegistries ? {
            relationships: ontologyRegistries.relationshipRegistry?.toDefinitionDTOs() ?? [],
            kinds: ontologyRegistries.kindRegistry?.toDefinitionDTOs() ?? [],
        } : undefined,
        workspaceMembership: ontologyRegistries?.kindRegistry && ontologyRegistries.relationshipRegistry
            ? workspaceMembershipToDTO(computeWorkspaceMembership(model, ontologyRegistries), model) : undefined,
    });

    return { model, config, validation, completeness, dhfConfig, queryCtx, workspace, projectRoot: dirname(configPath), kindRegistry: ontologyRegistries?.kindRegistry };
}

// ─── Resolve target documents ────────────────────────────────────────────────

function resolveTargets(target?: string, group?: string, dhfConfig?: DhfConfig): string[] {
    if (target) {
        // Single document target
        const doc = getDocumentType(target);
        if (!doc) {
            console.error(chalk.red(`Unknown document type: ${target}`));
            console.error(chalk.gray(`Available: ${getAllDocumentIds().join(', ')}`));
            process.exit(1);
        }
        return [target];
    }

    if (group) {
        return getDocumentsByGroup(group).map(d => d.id);
    }

    // All enabled documents
    return getAllDocumentIds().filter(id => isDocumentEnabled(id, dhfConfig));
}

// ─── memo-architect export dhf ─────────────────────────────────────────────────────────

/** What `exportDhfCommand` takes besides the command-line flags. */
export interface ExportDhfHooks {
    /** Draws the views a document references. Absent: the document keeps its note where the picture would go. */
    diagramRenderer?: DiagramRenderer;
    /**
     * Prints an HTML file, with the pictures beside it, to a PDF. MEMO Tools writes the HTML; a host with a browser
     * (Architect) prints it. Absent: `-f pdf` is refused, with where to get it.
     */
    pdfRenderer?: PdfRenderer;
}

/** Prints the HTML file at `htmlFile` to a PDF at `pdfFile`. Relative links in the HTML resolve beside it. */
export type PdfRenderer = (htmlFile: string, pdfFile: string) => Promise<void>;

const PDF_NEEDS_A_BROWSER = 'PDF needs a browser to print the document: run `memo-architect export`, which has one, or export -f html and print that.';

/**
 * Writes `<id>.pdf` in `dir` from the HTML of a document. The HTML is printed from beside the pictures, so their
 * relative links resolve, and is then let go. Returns the file name.
 */
async function printPdf(html: string | Buffer, dir: string, id: string, renderer: PdfRenderer): Promise<string> {
    const htmlFile = resolve(dir, `.${id}.print.html`);
    writeFileSync(htmlFile, html);
    const filename = `${id}.pdf`;
    try {
        await renderer(htmlFile, resolve(dir, filename));
    } finally {
        rmSync(htmlFile, { force: true });
    }
    return filename;
}

export async function exportDhfCommand(options: {
    workspace?: string;
    /** One regulated device: its documents are built from the releases it covers (T14). */
    device?: string;
    output?: string;
    target?: string;
    format?: string;
    group?: string;
    /**
     * One document by its id alone (`memo-architect export doc DOC-ICD-001`), written straight into the output folder
     * rather than a folder per group. Neither a template nor a missing id matches: none is an error.
     */
    document?: string;
}, hooks: ExportDhfHooks = {}): Promise<void> {
    const cwd = process.cwd();
    console.log(chalk.bold('\nMEMO DHF Export\n'));

    if (options.device !== undefined) {
        // A device is a scope of its own: it covers releases, each built at its commit, so it is neither the
        // working model nor a workspace of it.
        if (options.workspace !== undefined) {
            console.error(chalk.red('--device and --workspace are two ways to scope the documents; give one.'));
            process.exit(1);
        }
        if (options.format && options.format !== 'md' && options.format !== 'html') {
            console.error(chalk.red('--device writes Markdown.'));
            process.exit(1);
        }
        const configPath = findConfigFile(cwd);
        if (!configPath) {
            console.error(chalk.red('No memo config found.'));
            process.exit(1);
        }
        const projectRoot = dirname(configPath);
        try {
            const config = loadAndResolveConfig(configPath);
            const working = await loadProjectModel({ projectRoot, config });
            const result = await compileDeviceDhf({
                projectRoot, working, device: options.device, outputDir: resolve(cwd, options.output || 'dhf-output'),
                config: { toolchain: config.toolchain }, diagramRenderer: hooks.diagramRenderer,
            });
            for (const release of result.releases) {
                console.log(chalk.cyan(`  ${result.device.name} / ${release.record} (${release.commit.slice(0, 7)}): ${release.documents.length} documents`));
            }
            for (const note of result.notes) console.log(chalk.yellow(`  ${note}`));
            console.log(chalk.green(`\nExported the design history of ${result.device.name} (${result.device.jurisdiction}) to ${result.outputDir}\n`));
        } catch (error) {
            console.error(chalk.red(`❌ ${error instanceof Error ? error.message : String(error)}`));
            process.exit(1);
        }
        return;
    }

    const { model, config, validation, completeness, dhfConfig, queryCtx, workspace, projectRoot, kindRegistry } = await loadModel(options.workspace);

    // ── V2: markdown-first pipeline (manifest docs + workbench documents) ────
    const dhfConfigV2 = loadDhfConfigV2(cwd);
    const hasV2Manifest = !!(dhfConfigV2 && isDhfConfigV2(dhfConfigV2) && dhfConfigV2.manifest);
    // Workbench documents created in the web app, persisted under dhf/documents/
    const allWorkbenchDocs = loadDhfDocs(cwd);
    const workbenchDocs = allWorkbenchDocs.filter(d =>
        options.document ? d.id === options.document : !options.target || d.id === options.target || d.templateId === options.target);

    if (hasV2Manifest || workbenchDocs.length > 0 || options.document) {
        const cfgV2 = hasV2Manifest ? dhfConfigV2! : ({} as ReturnType<typeof loadDhfConfigV2> & object);
        const format = (options.format || dhfConfigV2?.export?.format || 'md') as string;
        // A PDF is the HTML document printed, so it is written as HTML first.
        const pdf = format === 'pdf';
        const plugin = format === 'md' ? null : getPlugin((pdf ? 'html' : format) as DhfExportFormat);
        if (format !== 'md' && !plugin) {
            console.error(chalk.red(`Unknown format: ${format}. Available: md, pdf, ${getAvailableFormats().join(', ')}`));
            process.exit(1);
        }
        if (pdf && !hooks.pdfRenderer) {
            console.error(chalk.red(PDF_NEEDS_A_BROWSER));
            process.exit(1);
        }

        const outputDir = resolve(cwd, options.output || dhfConfigV2?.export?.output_dir || 'dhf-output');
        if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true });

        // Project metadata: web workbench settings fill {{project.*}} when
        // memo.dhf.yaml has no project block
        const webSettings = loadDhfSettings(cwd);
        const extraMeta: Record<string, unknown> = webSettings ? {
            company: webSettings.company,
            product: webSettings.product,
            device_type: webSettings.deviceType,
            version: webSettings.version,
            phase: webSettings.phase,
        } : {};

        // Pictures are Markdown images. Markdown and HTML link the SVG; a Word file embeds the PNG of the same picture.
        const pictures = hooks.diagramRenderer && (!plugin || format === 'html' || pdf || format === 'docx')
            ? new DiagramPictures(hooks.diagramRenderer, resolve(outputDir, 'diagrams'), { projectRoot, model: viewerModel(model, kindRegistry), validation, completeness })
            : undefined;
        let exported = 0;
        const emit = async (compiled: string, id: string, title: string, group: string, warningCount: number) => {
            const groupDir = options.document ? outputDir : resolve(outputDir, group);
            if (!existsSync(groupDir)) mkdirSync(groupDir, { recursive: true });
            const markdown = pictures ? await pictures.embed(compiled, groupDir, format === 'docx' ? 'png' : 'svg') : compiled;
            let filename: string;
            if (plugin) {
                const ir = markdownToDhfDocument(markdown, {
                    documentId: id,
                    title,
                    project: typeof extraMeta.product === 'string' ? extraMeta.product : undefined,
                    organization: typeof extraMeta.company === 'string' ? extraMeta.company : undefined,
                    version: typeof extraMeta.version === 'string' ? extraMeta.version : undefined,
                });
                if (format === 'docx') attachImageData(ir, groupDir);
                const rendered = await plugin.render(ir);
                if (pdf) {
                    filename = await printPdf(rendered.content, groupDir, id, hooks.pdfRenderer!);
                } else {
                    filename = `${id}${rendered.extension}`;
                    writeFileSync(resolve(groupDir, filename), rendered.content);
                }
            } else {
                filename = `${id}.md`;
                writeFileSync(resolve(groupDir, filename), markdown, 'utf-8');
            }
            exported++;
            const warnSuffix = warningCount > 0 ? chalk.yellow(` (${warningCount} warnings)`) : '';
            console.log(chalk.cyan(`  ${title} → ${options.document ? filename : `${group}/${filename}`}${warnSuffix}`));
        };

        const manifestDocs = hasV2Manifest ? resolveManifestDocuments(dhfConfigV2!, options.group) : [];
        const manifestTargets = options.document
            ? manifestDocs.filter(d => d.id === options.document)
            : options.target
                ? manifestDocs.filter(d => d.id === options.target || d.template === options.target)
                : manifestDocs;
        if (options.document && manifestTargets.length + workbenchDocs.length === 0) {
            const known = [...allWorkbenchDocs.map(d => d.id), ...manifestDocs.map(d => d.id)].sort();
            console.error(chalk.red(`No document ${options.document}.${known.length ? ` The documents are: ${known.join(', ')}` : ' This project has none.'}`));
            process.exit(1);
        }

        console.log(chalk.gray(`Format: ${format} | Documents: ${manifestTargets.length + workbenchDocs.length} (V2 markdown pipeline)\n`));

        for (const doc of manifestTargets) {
            const result = await compileMarkdownDocument({
                templateId: doc.template,
                ctx: queryCtx,
                config: cfgV2 as any,
                extraMeta,
            });
            await emit(result.markdown, doc.id, result.title, doc.group, result.warnings.length);
        }

        for (const doc of workbenchDocs) {
            const { markdown, warnings } = await compileMarkdownContent({
                content: doc.content,
                ctx: queryCtx,
                config: cfgV2 as any,
                extraMeta,
            });
            await emit(markdown, doc.id, doc.title, 'documents', warnings.length);
        }

        for (const warning of pictures?.warnings ?? []) console.log(chalk.yellow(`  ${warning}`));
        // A PDF or a Word file carries its pictures, so the files drawn for it are let go; the folder goes only if this
        // export left it empty (an earlier HTML export's pictures stay).
        if (pictures && (pdf || format === 'docx')) {
            for (const file of pictures.files()) rmSync(file, { force: true });
            const dir = resolve(outputDir, 'diagrams');
            if (existsSync(dir) && readdirSync(dir).length === 0) rmSync(dir, { recursive: true, force: true });
        }
        console.log(chalk.green(`\nExported ${exported} documents to ${outputDir}\n`));
        return;
    }

    // ── V1: Document IR pipeline (backward compat) ───────────────────────────
    const format = (options.format || dhfConfig?.defaultFormat || 'html') as string;
    const targets = resolveTargets(options.target, options.group, dhfConfig);

    // A PDF is the HTML document printed, as on the markdown pipeline.
    const pdf = format === 'pdf';
    const plugin = getPlugin((pdf ? 'html' : format) as DhfExportFormat);
    if (!plugin) {
        console.error(chalk.red(`Unknown format: ${format}. Available: pdf, ${getAvailableFormats().join(', ')}`));
        process.exit(1);
    }
    if (pdf && !hooks.pdfRenderer) {
        console.error(chalk.red(PDF_NEEDS_A_BROWSER));
        process.exit(1);
    }

    console.log(chalk.gray(`Format: ${format} | Documents: ${targets.length}`));

    const outputDir = resolve(cwd, options.output || 'dhf-output');
    if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true });

    let exported = 0;
    for (const targetId of targets) {
        const docType = getDocumentType(targetId)!;
        const doc = compileDocument({ model, validation, completeness, config, dhfConfig, documentType: docType, workspace });
        const result = await plugin.render(doc);

        let filename = `${targetId}${result.extension}`;
        if (pdf) filename = await printPdf(result.content, outputDir, targetId, hooks.pdfRenderer!);
        else writeFileSync(resolve(outputDir, filename), result.content);
        exported++;

        const statusIcon = doc.status === 'complete' ? chalk.green('OK') : doc.status === 'partial' ? chalk.yellow('PARTIAL') : chalk.red('EMPTY');
        console.log(chalk.cyan(`  ${docType.title} → ${filename} [${statusIcon}]`));
    }

    console.log(chalk.green(`\nExported ${exported} documents to ${outputDir}\n`));
}

// ─── memo-architect dhf status ─────────────────────────────────────────────────────────

export async function dhfStatusCommand(options: {
    workspace?: string;
    verbose?: boolean;
    target?: string;
}): Promise<void> {
    console.log(chalk.bold('\nMEMO DHF Status\n'));

    const { model, config, validation, completeness, dhfConfig, workspace } = await loadModel(options.workspace);
    const targets = resolveTargets(options.target, undefined, dhfConfig);

    const elements = Array.from(model.elements.values());
    const errors = validation.violations.filter(v => v.severity === 'error').length;
    const warnings = validation.violations.filter(v => v.severity === 'warning').length;

    console.log(chalk.gray(`Model: ${config.modelName || 'MEMO model'}`));
    console.log(chalk.gray(`Elements: ${elements.length} | Relationships: ${model.relationships.length} | Completeness: ${completeness.overall}%`));
    console.log(chalk.gray(`Errors: ${errors} | Warnings: ${warnings}\n`));

    // Column headers
    console.log(chalk.bold('  Document                                      Status     Elements  Gaps'));
    console.log(chalk.gray('  ' + '─'.repeat(74)));

    for (const targetId of targets) {
        const docType = getDocumentType(targetId)!;
        const doc = compileDocument({ model, validation, completeness, config, dhfConfig, documentType: docType, workspace });

        const title = docType.title.padEnd(44);
        const statusStr = doc.status === 'complete'
            ? chalk.green('COMPLETE')
            : doc.status === 'partial' ? chalk.yellow('PARTIAL ')
            : chalk.red('EMPTY   ');
        const elCount = String(doc.totalElements).padStart(6);
        const gapCount = String(doc.totalGaps).padStart(6);

        console.log(`  ${title} ${statusStr} ${elCount} ${gapCount}`);

        if (options.verbose) {
            for (const section of doc.sections) {
                const secStatus = section.status === 'complete'
                    ? chalk.green('OK')
                    : section.status === 'partial' ? chalk.yellow('!!')
                    : chalk.red('--');
                console.log(chalk.gray(`    ${secStatus} ${section.title} (${section.elementCount || 0} elements, ${section.gapCount || 0} gaps)`));
            }
        }
    }

    console.log('');
}

// ─── memo-architect dhf snapshot ───────────────────────────────────────────────────────

export async function dhfSnapshotCommand(options: {
    target?: string;
    label?: string;
}): Promise<void> {
    const cwd = process.cwd();
    console.log(chalk.bold('\nMEMO DHF Snapshot\n'));

    const { model, config, validation, completeness, dhfConfig } = await loadModel();
    const targets = resolveTargets(options.target, undefined, dhfConfig);

    for (const targetId of targets) {
        const docType = getDocumentType(targetId)!;
        const doc = compileDocument({ model, validation, completeness, config, dhfConfig, documentType: docType });
        const snapshot = createSnapshot(doc, options.label);
        const filepath = saveSnapshot(cwd, snapshot);
        console.log(chalk.cyan(`  ${docType.title} → ${snapshot.id}`));
    }

    console.log(chalk.green(`\nSnapshots saved to .memo/dhf-snapshots/\n`));
}

// ─── memo-architect dhf diff ───────────────────────────────────────────────────────────

export async function dhfDiffCommand(options: {
    target: string;
}): Promise<void> {
    const cwd = process.cwd();
    console.log(chalk.bold('\nMEMO DHF Diff\n'));

    const { model, config, validation, completeness, dhfConfig } = await loadModel();
    const docType = getDocumentType(options.target);
    if (!docType) {
        console.error(chalk.red(`Unknown document type: ${options.target}`));
        process.exit(1);
    }

    const baseline = loadLatestSnapshot(cwd, options.target);
    if (!baseline) {
        console.error(chalk.yellow(`No previous snapshot found for ${options.target}. Run 'memo-architect dhf snapshot' first.`));
        process.exit(1);
    }

    const doc = compileDocument({ model, validation, completeness, config, dhfConfig, documentType: docType });
    const current = createSnapshot(doc);
    const diff = diffSnapshots(baseline, current);

    console.log(chalk.gray(`Baseline: ${baseline.label || baseline.id} (${new Date(baseline.timestamp).toLocaleDateString()})`));
    console.log(chalk.gray(`Current:  ${current.id} (${new Date(current.timestamp).toLocaleDateString()})\n`));

    console.log(`  Element delta: ${diff.elementDelta >= 0 ? chalk.green(`+${diff.elementDelta}`) : chalk.red(String(diff.elementDelta))}`);
    console.log(`  Gap delta:     ${diff.gapDelta <= 0 ? chalk.green(String(diff.gapDelta)) : chalk.red(`+${diff.gapDelta}`)}`);
    console.log(`  Status:        ${diff.statusChange}\n`);

    const changed = diff.changedSections.filter(s => s.changeType !== 'unchanged');
    if (changed.length > 0) {
        console.log(chalk.bold('  Changed sections:'));
        for (const s of changed) {
            const icon = s.changeType === 'added' ? chalk.green('+')
                : s.changeType === 'removed' ? chalk.red('-')
                : chalk.yellow('~');
            console.log(`    ${icon} ${s.title} (${s.changeType})`);
        }
    } else {
        console.log(chalk.green('  No changes detected.'));
    }
    console.log('');
}

// ─── memo-architect dhf redline ────────────────────────────────────────────────────────

export async function dhfRedlineCommand(options: {
    target: string;
    format?: string;
    output?: string;
}): Promise<void> {
    const cwd = process.cwd();
    console.log(chalk.bold('\nMEMO DHF Redline\n'));

    const { model, config, validation, completeness, dhfConfig } = await loadModel();
    const docType = getDocumentType(options.target);
    if (!docType) {
        console.error(chalk.red(`Unknown document type: ${options.target}`));
        process.exit(1);
    }

    const baseline = loadLatestSnapshot(cwd, options.target);
    if (!baseline) {
        console.error(chalk.yellow(`No previous snapshot found for ${options.target}. Run 'memo-architect dhf snapshot' first.`));
        process.exit(1);
    }

    const doc = compileDocument({ model, validation, completeness, config, dhfConfig, documentType: docType });
    const current = createSnapshot(doc);
    const diff = diffSnapshots(baseline, current);
    const redlineDoc = generateRedlineDocument(diff);

    const format = (options.format || 'html') as DhfExportFormat;
    const plugin = getPlugin(format);
    if (!plugin) {
        console.error(chalk.red(`Unknown format: ${format}`));
        process.exit(1);
    }

    const result = await plugin.render(redlineDoc);
    const outputPath = resolve(cwd, options.output || `${options.target}-redline${result.extension}`);
    writeFileSync(outputPath, result.content);

    console.log(chalk.green(`Redline document written to ${outputPath}\n`));
}

// ─── memo-architect dhf review-packet ──────────────────────────────────────────────────

export async function dhfReviewPacketCommand(options: {
    format?: string;
    output?: string;
}): Promise<void> {
    const cwd = process.cwd();
    console.log(chalk.bold('\nMEMO DHF Review Packet\n'));

    const { model, config, validation, completeness, dhfConfig } = await loadModel();
    const format = (options.format || 'html') as DhfExportFormat;
    const targets = resolveTargets(undefined, undefined, dhfConfig);

    const plugin = getPlugin(format);
    if (!plugin) {
        console.error(chalk.red(`Unknown format: ${format}`));
        process.exit(1);
    }

    const outputDir = resolve(cwd, options.output || 'dhf-review-packet');
    if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true });

    let exported = 0;
    for (const targetId of targets) {
        const docType = getDocumentType(targetId)!;
        const doc = compileDocument({ model, validation, completeness, config, dhfConfig, documentType: docType });
        const result = await plugin.render(doc);

        const filename = `${targetId}${result.extension}`;
        writeFileSync(resolve(outputDir, filename), result.content);
        exported++;
    }

    // Also generate snapshots for the review packet
    for (const targetId of targets) {
        const docType = getDocumentType(targetId)!;
        const doc = compileDocument({ model, validation, completeness, config, dhfConfig, documentType: docType });
        const snapshot = createSnapshot(doc, 'review-packet');
        saveSnapshot(cwd, snapshot);
    }

    console.log(chalk.green(`Review packet: ${exported} documents exported to ${outputDir}`));
    console.log(chalk.gray(`Snapshots saved to .memo/dhf-snapshots/\n`));
}
