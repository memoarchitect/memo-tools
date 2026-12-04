// ─── The arm's deliberate defects ────────────────────────────────────────────
//
// The robotic arm of the architecture-views plan (§1) is committed in
// memo/examples/robot-cell-family without its ✗ defects, so that example
// validates clean. The defects live here, on an arm-shaped fixture, and each
// must make its rule fire on exactly the element it breaks:
//   - toolChanger declared loose (CR-ONT-109), and realized by nothing (CR-ONT-112);
//   - a function allocated to nothing (CR-MED-022), in no flow (CR-MED-023);
//   - gripperService realizing nothing (CR-ONT-011, CR-ONT-117);
//   - the untyped forceSensing connection between hardware items (CR-ONT-119);
//   - a hazard chain whose only tie to the arm is ScopedTo (CR-ONT-120).
// Two ✗ items of §1 have no rule, on purpose: gripperDrive created under the
// wrong parent is a step to undo, not a state of the model, and a physical port
// with no connector or pins waits on gap G7.
// With a compiler configured (`MEMO_SYSIDE_PYTHON`, or the pinned OpenSysML).
// ─────────────────────────────────────────────────────────────────────────────

import { describe, expect, it } from 'vitest';
import { flaggedBy, rulesCompilers, validateWithFixture, type RuleReport } from './helpers/rule-fixture.js';

const PKG = 'fixture_arm';
const F = 'memo_architecture_functional_functions';

const ARM = `package ${PKG} {
    private import memo::*;
    action armFunctions : ${F}::SystemFunction {
        action planTrajectory : ${F}::SystemFunction;
        action driveTheJoints : ${F}::SystemFunction;
        action closeTheGripper : ${F}::SystemFunction;
        action reportTheGrasp : ${F}::SystemFunction;
        action armCycle : ${F}::FunctionalFlow {
            perform action step1 :> armFunctions.planTrajectory;
            perform action step2 :> armFunctions.driveTheJoints;
            perform action step3 :> armFunctions.closeTheGripper;
            first start then step1;
            first step1 then step2;
            first step2 then step3;
            first step3 then done;
        }
    }
    port def ArmLinkPort;
    interface def ArmLink { end p1 : ArmLinkPort; end p2 : ArmLinkPort; }
    port def ArmDrivePort :> PhysicalPort;
    interface def ArmDriveLink specializes PhysicalInterface { end p1 : ArmDrivePort; end p2 : ArmDrivePort; }
    part def ArmSystem specializes memo_architecture_logical_structure::System {
        part armController : LogicalComponent { port cmdOut : ArmLinkPort; }
        part endEffector : LogicalComponent {
            port cmdIn : ArmLinkPort;
            part gripperDrive : LogicalComponent { port driveIn : ArmLinkPort; }
            bind cmdIn = gripperDrive.driveIn;
        }
        interface : ArmLink connect armController.cmdOut to endEffector.cmdIn;
        allocate armFunctions.planTrajectory to armController;
        allocate armFunctions.driveTheJoints to armController;
        allocate armFunctions.closeTheGripper to endEffector.gripperDrive;
    }
    #${F}::FunctionalRoot dependency from ArmSystem to armFunctions;
    part arm : ArmSystem;
    // ✗ declared on its own, in no system.
    part toolChanger : LogicalComponent;
    part armHardware : HardwareAssembly {
        part controllerBoard : HardwareComponent { attribute :>> patientContact = false; port driveOut : ArmDrivePort; }
        part gripperAssembly : HardwareComponent { attribute :>> patientContact = false; port driveIn : ArmDrivePort; }
        part forceTorqueSensor : HardwareComponent { attribute :>> patientContact = false; }
        interface : ArmDriveLink connect controllerBoard.driveOut to gripperAssembly.driveIn;
        // ✗ an untyped connection between two implementation items.
        connection forceSensing connect forceTorqueSensor to controllerBoard;
    }
    part armSoftware : SoftwareSystem {
        part trajectoryPlanner : SoftwareComponent;
        // ✗ realizes nothing.
        part gripperService : SoftwareComponent;
    }
    allocation : RealizedBy allocate arm to armHardware;
    allocation : RealizedBy allocate arm to armSoftware;
    allocation : RealizedBy allocate arm.armController to armSoftware.trajectoryPlanner;
    allocation : RealizedBy allocate arm.armController to armHardware.controllerBoard;
    allocation : RealizedBy allocate arm.endEffector to armHardware.forceTorqueSensor;
    allocation : RealizedBy allocate arm.endEffector.gripperDrive to armHardware.gripperAssembly;
    // ✗ a hazard chain tied to the arm only by scope.
    item strikeHazard : Hazard;
    item personInReach : HazardousSituation;
    connection : TracesRisk connect strikeHazard to personInReach;
    connection : ScopedTo connect strikeHazard to arm;
}
`;

for (const { name, flags } of rulesCompilers) {
    describe(`The arm's defects, through ${name}`, () => {
        let report: RuleReport;
        const run = () => (report ??= validateWithFixture(PKG, ARM, flags));

        const flagged = (ruleId: string) => flaggedBy(run(), ruleId, PKG);

        it('a logical component declared on its own belongs to no system, and nothing realizes it', () => {
            expect(flagged('CR-ONT-109')).toEqual(['toolChanger']);
            expect(flagged('CR-ONT-112')).toEqual(['toolChanger']);
        }, 480_000);

        it('a function allocated to nothing, in no flow, is reported; the flow\'s steps are not', () => {
            expect(flagged('CR-MED-022')).toEqual(['reportTheGrasp']);
            expect(flagged('CR-MED-023')).toEqual(['reportTheGrasp']);
        }, 480_000);

        it('a software component that realizes nothing is reported, and its sibling that does is not', () => {
            expect(flagged('CR-ONT-011')).toEqual(['gripperService']);
            expect(flagged('CR-ONT-117')).toEqual(['gripperService']);
        }, 480_000);

        it('an untyped connection between hardware items is reported; the typed interface is not', () => {
            expect(flagged('CR-ONT-119')).toEqual(['forceSensing']);
        }, 480_000);

        it('a hazard tied to the arm only by scope does not reach it', () => {
            expect(flagged('CR-ONT-120')).toEqual(['strikeHazard']);
        }, 480_000);

        it('the placed, wired and realized parts break none of these rules', () => {
            const placed = ['armController', 'endEffector', 'gripperDrive', 'controllerBoard', 'gripperAssembly', 'forceTorqueSensor', 'trajectoryPlanner'];
            for (const ruleId of ['AR-IBD-001', 'CR-ONT-109', 'CR-ONT-112', 'CR-ONT-117', 'CR-ONT-118', 'CR-ONT-032']) {
                expect(flagged(ruleId).filter(leaf => placed.includes(leaf))).toEqual([]);
            }
        }, 480_000);
    });
}
