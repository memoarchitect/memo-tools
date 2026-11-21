// ─── Nothing floats in the Implementation trees ──────────────────────────────
//
// Implementation nests each family apart: software in software, hardware in
// hardware, each up to a root that realizes the system. A part declared on its
// own belongs to no system (CR-ONT-110 for software, CR-ONT-111 for hardware),
// and a logical component that nothing realizes is a responsibility nothing
// built carries (CR-ONT-112). Each rule must fire on a deliberate defect and on
// nothing placed. With a compiler configured (`MEMO_SYSIDE_PYTHON`, or the
// pinned OpenSysML).
// ─────────────────────────────────────────────────────────────────────────────

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openSysMLFlags, openSysMLUnderTest } from './helpers/compile-source.js';

const example = resolve(__dirname, '../../../../../memo/examples/temperature-alarm');
const cli = resolve(__dirname, '../../lib/bin/memo.js');
const python = process.env.MEMO_SYSIDE_PYTHON;

// One loose software module, one loose hardware component and one unrealized logical component; the rest
// is placed. The example's own UI element sits at package level and is not software placement's to judge.
const FIXTURE = `package fixture_implementation {
    private import memo::*;
    part def FixtureSystem specializes memo_architecture_logical_structure::System;
    part fixtureSystem : FixtureSystem {
        part realizedChannel : LogicalComponent;
        part unrealizedChannel : LogicalComponent;
    }
    part hwRoot : HardwareAssembly {
        part hwLeaf : HardwareComponent;
    }
    part swRoot : SoftwareSystem {
        part swLeaf : SoftwareModule;
    }
    part looseHardware : HardwareComponent;
    part looseSoftware : SoftwareModule;
    allocation : RealizedBy allocate fixtureSystem to hwRoot;
    allocation : RealizedBy allocate fixtureSystem to swRoot;
    allocation : RealizedBy allocate fixtureSystem.realizedChannel to swRoot.swLeaf;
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
    describe(`Implementation placement and realization, through ${name}`, () => {
        it('flags the loose and unrealized parts and nothing placed', () => {
            const root = realpathSync(mkdtempSync(join(tmpdir(), 'memo-implementation-placement-')));
            try {
                cpSync(example, root, { recursive: true, filter: source => !source.includes(`${example}/.memo`) });
                writeFileSync(join(root, 'model/catalog/fixture_implementation.sysml'), FIXTURE);
                const report = validate(root, flags);
                const flagged = (ruleId: string) => report.violations.filter(v => v.ruleId === ruleId).map(v => v.elementId.split('::').pop()).sort();
                expect(flagged('CR-ONT-110')).toEqual(['looseSoftware']);
                expect(flagged('CR-ONT-111')).toEqual(['looseHardware']);
                // The example's two channels are realized by nothing either.
                expect(flagged('CR-ONT-112')).toEqual(['chMonitor', 'chPrimary', 'unrealizedChannel']);
                for (const ruleId of ['CR-ONT-110', 'CR-ONT-111']) {
                    expect(report.ruleResults?.[ruleId]?.failed).toBe(1);
                    expect(report.ruleResults?.[ruleId]?.subjects).toBeGreaterThanOrEqual(3);
                }
            } finally {
                rmSync(root, { recursive: true, force: true });
            }
        }, 240_000);
    });
}

if (python && existsSync(example)) placement('SysIDE', ['--toolchain.compiler=syside', `--toolchain.syside.python=${python}`]);
if (openSysMLUnderTest && existsSync(example)) placement('OpenSysML', openSysMLFlags(openSysMLUnderTest));
