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

import { describe, expect, it } from 'vitest';
import { flaggedBy, rulesCompilers, validateWithFixture } from './helpers/rule-fixture.js';

// One loose software module, one loose hardware component and one unrealized logical component; the rest
// is placed. The example's own UI element sits at package level and is not software placement's to judge.
// `mapper` is reached through three steps whose middle one is declared in the definition that types the
// system: a walk that only follows types stops on `control` and leaves `mapper` unrealized.
const FIXTURE = `package fixture_implementation {
    private import memo::*;
    part def FixtureSystem specializes memo_architecture_logical_structure::System {
        part control : LogicalComponent {
            part mapper : LogicalComponent;
        }
    }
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
    allocation : RealizedBy allocate fixtureSystem.control to swRoot.swLeaf;
    allocation : RealizedBy allocate fixtureSystem.control.mapper to swRoot.swLeaf;
}
`;

for (const { name, flags } of rulesCompilers) {
    describe(`Implementation placement and realization, through ${name}`, () => {
        it('flags the loose and unrealized parts and nothing placed', () => {
            const report = validateWithFixture('fixture_implementation', FIXTURE, flags);
            expect(flaggedBy(report, 'CR-ONT-110')).toEqual(['looseSoftware']);
            expect(flaggedBy(report, 'CR-ONT-111')).toEqual(['looseHardware']);
            // The example's two channels are realized by nothing either.
            expect(flaggedBy(report, 'CR-ONT-112')).toEqual(['chMonitor', 'chPrimary', 'unrealizedChannel']);
            for (const ruleId of ['CR-ONT-110', 'CR-ONT-111']) {
                expect(report.ruleResults?.[ruleId]?.failed).toBe(1);
                expect(report.ruleResults?.[ruleId]?.subjects).toBeGreaterThanOrEqual(3);
            }
        }, 240_000);
    });
}
