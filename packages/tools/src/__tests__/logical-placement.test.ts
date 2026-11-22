// ─── Nothing floats in the logical tree ──────────────────────────────────────
//
// A logical component is a part of a system or of another logical component, up
// to the system. One declared on its own belongs to no system, and the rule
// (CR-ONT-109) says so. The rule must fire on a deliberate defect and on nothing
// placed, and its subject count is what lets a page say satisfied, partly or not.
// With a compiler configured (`MEMO_SYSIDE_PYTHON`, or the pinned OpenSysML).
// ─────────────────────────────────────────────────────────────────────────────

import { describe, expect, it } from 'vitest';
import { flaggedBy, rulesCompilers, validateWithFixture } from './helpers/rule-fixture.js';
import { ruleStatus } from '../validator/types.js';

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

for (const { name, flags } of rulesCompilers) {
    describe(`logical placement, through ${name}`, () => {
        it('flags the loose components and nothing that is placed, and counts its subjects', () => {
            const report = validateWithFixture('fixture_placed', PLACED, flags);
            expect(flaggedBy(report, 'CR-ONT-109')).toEqual(['chMonitor', 'chPrimary']);
            const result = report.ruleResults?.['CR-ONT-109'];
            expect(result?.failed).toBe(2);
            expect(result!.subjects).toBeGreaterThanOrEqual(4);
            expect(ruleStatus(result!)).toBe('partly');
        }, 240_000);
    });
}

describe('rule status', () => {
    it('reads satisfied, partly, not met and untested from the counts', () => {
        expect(ruleStatus({ subjects: 3, failed: 0 })).toBe('satisfied');
        expect(ruleStatus({ subjects: 3, failed: 1 })).toBe('partly');
        expect(ruleStatus({ subjects: 3, failed: 3 })).toBe('not');
        expect(ruleStatus({ subjects: 0, failed: 0 })).toBe('untested');
    });
});
