// ─── Nothing floats in Realization ───────────────────────────────────────────
//
// Realization places by allocation, not nesting: a deployment unit is deployed
// to a node (CR-ONT-113), a module is built into a unit, itself or through the
// module it is part of (CR-ONT-114), and a node or memory device is part of, or
// hosted by, a physical element (CR-ONT-115). Each rule must fire on a deliberate
// defect and on nothing placed.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, expect, it } from 'vitest';
import { flaggedBy, rulesCompilers, validateWithFixture } from './helpers/rule-fixture.js';

// Built, deployed and hosted, beside one of each left loose. `inner` is built through `built`; the cloud
// server is hosted outside the product; `nestedNode` is placed by nesting.
const FIXTURE = `package fixture_realization {
    private import memo::*;
    part swRoot : SoftwareSystem {
        part built : SoftwareModule {
            part inner : SoftwareModule;
        }
        part unbuilt : SoftwareModule;
    }
    part board : HardwareAssembly {
        part nestedNode : ProcessingNode;
    }
    part hostedNode : ProcessingNode;
    part looseNode : ProcessingNode;
    part looseMemory : MemoryDevice;
    part cloudNode : ProcessingNode {
        attribute :>> nodeKind = ProcessingNodeKind::cloudServer;
    }
    part deployedUnit : SoftwareDeploymentUnit;
    part looseUnit : SoftwareDeploymentUnit;
    allocation : BuildsInto allocate swRoot.built to deployedUnit;
    allocation : DeploysTo allocate deployedUnit to hostedNode;
    allocation : HostedBy allocate hostedNode to board;
}
`;

for (const { name, flags } of rulesCompilers) {
    describe(`Realization placement, through ${name}`, () => {
        it('flags the undeployed unit, the unbuilt module and the unhosted node and memory, and nothing placed', () => {
            const report = validateWithFixture('fixture_realization', FIXTURE, flags);
            expect(flaggedBy(report, 'CR-ONT-113')).toEqual(['looseUnit']);
            expect(flaggedBy(report, 'CR-ONT-114')).toEqual(['unbuilt']);
            expect(flaggedBy(report, 'CR-ONT-115')).toEqual(['looseMemory', 'looseNode']);
            expect(report.ruleResults?.['CR-ONT-113']).toMatchObject({ subjects: 2, failed: 1 });
            expect(report.ruleResults?.['CR-ONT-114']?.subjects).toBeGreaterThanOrEqual(3);
        }, 240_000);
    });
}
