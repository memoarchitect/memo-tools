// ─── Writing model sources, or previewing the write ──────────────────────────
//
// Every writer ends by replacing a source file's text. They all do it here, so
// one switch can turn a write into a preview: inside `previewWrites`, each
// write is recorded with the text it would replace and nothing touches disk.
// A writer is run exactly as for a real edit (located, generated, checked by
// the selected compiler), which is what makes the preview the same request and
// not a second path that could disagree with it.
// ─────────────────────────────────────────────────────────────────────────────

import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { assertWritable } from './write-guard.js';

/** One file a previewed write would change: its text before (absent for a new file) and after. */
export interface PreviewedWrite {
    absolutePath: string;
    before?: string;
    after: string;
}

const previewing = new AsyncLocalStorage<Map<string, PreviewedWrite>>();

/** Whether the current call is inside `previewWrites`, so a caller can skip what only follows a real write. */
export function isPreviewing(): boolean {
    return previewing.getStore() !== undefined;
}

/**
 * Run `work` with every source write recorded instead of made. Returns what `work` returned and each file it would
 * have written, once, with its first text before and its last text after.
 */
export async function previewWrites<T>(work: () => Promise<T>): Promise<{ result: T; writes: PreviewedWrite[] }> {
    const writes = new Map<string, PreviewedWrite>();
    const result = await previewing.run(writes, work);
    return { result, writes: [...writes.values()].filter(write => write.before !== write.after) };
}

/**
 * Replace a file's text through a sibling temp file, so a crash cannot leave a half-written model. Inside
 * `previewWrites` the text is recorded and the file is left as it is.
 */
export function atomicWrite(absolutePath: string, contents: string): void {
    assertWritable(absolutePath);
    const recorded = previewing.getStore();
    if (recorded) {
        const earlier = recorded.get(absolutePath);
        const before = earlier ? earlier.before : existsSync(absolutePath) ? readFileSync(absolutePath, 'utf8') : undefined;
        recorded.set(absolutePath, { absolutePath, before, after: contents });
        return;
    }
    const dir = dirname(absolutePath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const tempPath = `${absolutePath}.${process.pid}.tmp`;
    try {
        writeFileSync(tempPath, contents, 'utf8');
        renameSync(tempPath, absolutePath);
    } catch (e) {
        if (existsSync(tempPath)) {
            try { unlinkSync(tempPath); } catch { /* best effort cleanup */ }
        }
        throw e;
    }
}

/**
 * A unified diff of one file's change, line by line: the lines both texts share at the start and the end are context,
 * the rest is one hunk. Writers insert, replace or remove one region, which this states exactly.
 */
export function unifiedDiff(file: string, before: string | undefined, after: string, context = 3): string {
    const a = before === undefined ? [] : before.split('\n');
    const b = after.split('\n');
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    if (head === a.length && head === b.length) return '';
    const start = Math.max(0, head - context);
    const endA = Math.min(a.length, a.length - tail + context);
    const endB = Math.min(b.length, b.length - tail + context);
    const lines = [
        ...a.slice(start, head).map(line => ` ${line}`),
        ...a.slice(head, a.length - tail).map(line => `-${line}`),
        ...b.slice(head, b.length - tail).map(line => `+${line}`),
        ...a.slice(a.length - tail, endA).map(line => ` ${line}`),
    ];
    const header = [`--- ${before === undefined ? '/dev/null' : `a/${file}`}`, `+++ b/${file}`,
        `@@ -${a.length ? start + 1 : 0},${endA - start} +${start + 1},${endB - start} @@`];
    return [...header, ...lines].join('\n');
}
