// ─── A rule tried on a deliberate defect ─────────────────────────────────────
//
// The temperature-alarm example copied to a temporary folder with one fixture
// file added, validated through the CLI, so a rule can be shown to fire on what
// the fixture breaks and on nothing it places. One entry per compiler that is
// configured (`MEMO_SYSIDE_PYTHON`, or the pinned OpenSysML); none configured,
// no entries, and the tests that use them are not declared.
// ─────────────────────────────────────────────────────────────────────────────

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openSysMLFlags, openSysMLUnderTest } from './compile-source.js';

const example = resolve(__dirname, '../../../../../../memo/examples/temperature-alarm');
const cli = resolve(__dirname, '../../../lib/bin/memo.js');
const python = process.env.MEMO_SYSIDE_PYTHON;

export interface RuleReport {
    violations: { ruleId: string; elementId: string }[];
    ruleResults?: Record<string, { subjects: number; failed: number }>;
}

/** The compilers configured for this run, each with the flags that select it. */
export const rulesCompilers: { name: string; flags: string[] }[] = existsSync(example) ? [
    ...(python ? [{ name: 'SysIDE', flags: ['--toolchain.compiler=syside', `--toolchain.syside.python=${python}`] }] : []),
    ...(openSysMLUnderTest ? [{ name: 'OpenSysML', flags: openSysMLFlags(openSysMLUnderTest) }] : []),
] : [];

/** The example with `fixture` written as `model/catalog/<name>.sysml`, validated; the report's violations and rule counts. */
export function validateWithFixture(name: string, fixture: string, flags: string[]): RuleReport {
    const root = realpathSync(mkdtempSync(join(tmpdir(), `memo-${name}-`)));
    try {
        cpSync(example, root, { recursive: true, filter: source => !source.includes(`${example}/.memo`) });
        writeFileSync(join(root, `model/catalog/${name}.sysml`), fixture);
        try {
            return JSON.parse(execFileSync(process.execPath, [cli, 'validate', '.', '--format', 'json', ...flags], { cwd: root, encoding: 'utf8', env: process.env }));
        } catch (error) {
            // validate exits 1 when there are errors; the report is still on stdout.
            return JSON.parse(String((error as { stdout?: string }).stdout ?? '{}'));
        }
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

/** The short names of the elements a rule flags, sorted; only those under `pkg` when it is given. */
export function flaggedBy(report: RuleReport, ruleId: string, pkg?: string): string[] {
    return report.violations
        .filter(v => v.ruleId === ruleId && (pkg === undefined || v.elementId.startsWith(`${pkg}::`)))
        .map(v => v.elementId.split('::').pop()!).sort();
}
