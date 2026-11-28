import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeElement } from '../operations/authoring.js';
import { selectedOutlineSource } from '../authoring/outline-source.js';
import { loadProjectModel } from '../toolchain/project-model.js';
import { previewWrites, unifiedDiff } from '../server/source-writes.js';
import { readElementDeclaration, writeElementDeclaration } from '../server/element-source.js';
import { modelToDTO } from '../model/semantic.js';
import { compilerConfigured, examplesPresent, withExample } from './helpers/compile-source.js';

// P3.2: a write can be previewed. The same writer runs, the selected compiler judges the text, and the answer is
// what would be written; no file changes and the compiled model is the one before.

const file = 'model/catalog/preview_parts.sysml';
const source = `package preview_parts {
    private import memo::*;
    part def PreviewSystem specializes System {
        part controller : LogicalComponent;
    }
}
`;
const config = () => ({ toolchain: { compiler: process.env.MEMO_TOOLCHAIN_COMPILER } }) as never;

describe('a unified diff of one change', () => {
    it('states an insertion with its context, and nothing for no change', () => {
        const before = 'a\nb\nc\nd\n';
        const after = 'a\nb\nnew\nc\nd\n';
        expect(unifiedDiff('f.sysml', before, after, 1)).toBe('--- a/f.sysml\n+++ b/f.sysml\n@@ -2,2 +2,3 @@\n b\n+new\n c');
        expect(unifiedDiff('f.sysml', before, before)).toBe('');
        expect(unifiedDiff('n.sysml', undefined, 'x\n').split('\n').slice(0, 2)).toEqual(['--- /dev/null', '+++ b/n.sysml']);
    });
});

describe.runIf(compilerConfigured && examplesPresent)('a previewed write', () => {
    it('returns the diff the compiler accepted, and leaves the files and the compiled model as they were', async () => {
        await withExample({ [file]: source }, async (project, root) => {
            const context = { projectDir: root, config: config(), outlines: selectedOutlineSource(root, config()) };
            const before = readFileSync(join(root, file), 'utf8');
            const { result, writes } = await previewWrites(() => writeElement(context, {
                id: 'preview_parts::PreviewSystem::logger', shortName: 'logger', name: 'Event logger', kind: 'LogicalComponent',
                construct: 'part def', file, package: 'preview_parts::PreviewSystem', attributes: {},
            } as never));
            expect(result.success, result.error).toBe(true);
            expect(result.revision).toBeUndefined();
            expect(writes.map(write => write.absolutePath)).toEqual([join(root, file)]);
            const diff = unifiedDiff(file, writes[0].before, writes[0].after);
            expect(diff).toMatch(/\n\+\s+part logger : LogicalComponent \{/);
            expect(readFileSync(join(root, file), 'utf8')).toBe(before);
            const after = await loadProjectModel({ projectRoot: root, config: config(), cache: false });
            expect([...after.model.elements.keys()].sort()).toEqual([...project.model.elements.keys()].sort());
        });
    }, 180_000);

    it('reports why a change the compiler refuses is not accepted, and writes nothing', async () => {
        await withExample({ [file]: source }, async (_project, root) => {
            const context = { projectDir: root, config: config(), outlines: selectedOutlineSource(root, config()) };
            const before = readFileSync(join(root, file), 'utf8');
            const { result, writes } = await previewWrites(() => writeElement(context, {
                id: 'preview_parts::PreviewSystem::broken', shortName: 'broken', name: 'Broken', kind: 'NoSuchKindAnywhere',
                construct: 'part def', file, package: 'preview_parts::PreviewSystem', attributes: {},
            } as never));
            expect(result.success).toBe(false);
            expect(result.error).toMatch(/not accepted/);
            expect(writes).toEqual([]);
            expect(readFileSync(join(root, file), 'utf8')).toBe(before);
        });
    }, 180_000);

    it('reads one element\'s declaration and replaces it in place, checked by the compiler (P3.5)', async () => {
        await withExample({ [file]: source }, async (project, root) => {
            const outlines = selectedOutlineSource(root, config());
            const model = modelToDTO(project.model);
            const id = 'preview_parts::PreviewSystem::controller';
            const read = await readElementDeclaration(root, model, id, outlines);
            expect(read).toMatchObject({ success: true, declaration: { file, text: '        part controller : LogicalComponent;', startLine: 4, endLine: 4, writable: true } });
            if (!read.success) return;
            const revision = read.declaration.revision;
            const before = readFileSync(join(root, file), 'utf8');
            const preview = await previewWrites(() => writeElementDeclaration(root, model, id, 'part controller : LogicalComponent { doc /* Runs the loop. */ }', revision, outlines));
            expect(preview.result.success, preview.result.error).toBe(true);
            expect(unifiedDiff(file, preview.writes[0].before, preview.writes[0].after)).toContain('+        part controller : LogicalComponent { doc /* Runs the loop. */ }');
            expect(readFileSync(join(root, file), 'utf8')).toBe(before);
            const refused = await writeElementDeclaration(root, model, id, 'part controller : NoSuchKindAnywhere;', revision, outlines);
            expect(refused.success).toBe(false);
            expect(readFileSync(join(root, file), 'utf8')).toBe(before);
            expect(await writeElementDeclaration(root, model, id, 'part controller : LogicalComponent;', 'stale', outlines)).toMatchObject({ success: false, conflict: true });
            const written = await writeElementDeclaration(root, model, id, 'part controller : LogicalComponent { doc /* Runs the loop. */ }', revision, outlines);
            expect(written.success, written.error).toBe(true);
            expect(readFileSync(join(root, file), 'utf8')).toContain('part controller : LogicalComponent { doc /* Runs the loop. */ }');
        });
    }, 180_000);
});
