// ─── Nothing floats in the logical tree ──────────────────────────────────────
//
// A logical component is a part of a system or of another logical component, up
// to the system. One declared on its own belongs to no system, and the rule
// (CR-ONT-109) says so. The rule must fire on a deliberate defect and on nothing
// placed, and its subject count is what lets a page say satisfied, partly or not.
// With a compiler configured (`MEMO_SYSIDE_PYTHON`, or the pinned OpenSysML).
// ─────────────────────────────────────────────────────────────────────────────

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openSysMLFlags, openSysMLUnderTest } from './helpers/compile-source.js';
import { ruleStatus } from '../validator/types.js';

const example = resolve(__dirname, '../../../../../memo/examples/temperature-alarm');
const cli = resolve(__dirname, '../../lib/bin/memo.js');
const python = process.env.MEMO_SYSIDE_PYTHON;

// The example declares its two channels at package level, outside any system: two deliberate defects.
const PLACED = `package fixture_placed {
    private import memo::*;
    part def FixtureSystem specializes memo_architecture_logical_structure::System {
        part placedChannel : LogicalComponent {
            part placedLeaf : LogicalComponent;
        }
    }
}
`;

interface Report {
    violations: { ruleId: string; elementId: string }[];
    ruleResults?: Record<string, { subjects: number; failed: number }>;
}

function validate(root: string, flags: string[]): Report {
    try {
        return JSON.parse(execFileSync(process.execPath, [cli, 'validate', '.', '--format', 'json', ...flags], { cwd: root, encoding: 'utf8', env: process.env }));
    } catch (error) {
        // validate exits 1 when there are errors; the report is still on stdout.
        return JSON.parse(String((error as { stdout?: string }).stdout ?? '{}'));
    }
}

function placement(name: string, flags: string[]): void {
    describe(`logical placement, through ${name}`, () => {
        it('flags the loose components and nothing that is placed, and counts its subjects', () => {
            const root = realpathSync(mkdtempSync(join(tmpdir(), 'memo-logical-placement-')));
            try {
                cpSync(example, root, { recursive: true, filter: source => !source.includes(`${example}/.memo`) });
                writeFileSync(join(root, 'model/catalog/fixture_placed.sysml'), PLACED);
                const report = validate(root, flags);
                const flagged = report.violations.filter(v => v.ruleId === 'CR-ONT-109').map(v => v.elementId.split('::').pop()).sort();
                expect(flagged).toEqual(['chMonitor', 'chPrimary']);
                const result = report.ruleResults?.['CR-ONT-109'];
                expect(result?.failed).toBe(2);
                expect(result!.subjects).toBeGreaterThanOrEqual(4);
                expect(ruleStatus(result!)).toBe('partly');
            } finally {
                rmSync(root, { recursive: true, force: true });
            }
        }, 240_000);
    });
}

if (python && existsSync(example)) placement('SysIDE', ['--toolchain.compiler=syside', `--toolchain.syside.python=${python}`]);
if (openSysMLUnderTest && existsSync(example)) placement('OpenSysML', openSysMLFlags(openSysMLUnderTest));

describe('rule status', () => {
    it('reads satisfied, partly, not met and untested from the counts', () => {
        expect(ruleStatus({ subjects: 3, failed: 0 })).toBe('satisfied');
        expect(ruleStatus({ subjects: 3, failed: 1 })).toBe('partly');
        expect(ruleStatus({ subjects: 3, failed: 3 })).toBe('not');
        expect(ruleStatus({ subjects: 0, failed: 0 })).toBe('untested');
    });
});
