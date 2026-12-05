import { describe, expect, it } from 'vitest';
import { ElementIndex } from '../model/element-index.js';
import { modelToDTO } from '../model/semantic.js';
import { computeWorkspaceMembership, workspaceMembershipToDTO, type WorkspaceMembership } from '../model/workspace-membership.js';
import type { ProjectModel } from '../toolchain/project-model.js';
import { compiledExample, compilerConfigured, examplesPresent, withExample } from './helpers/compile-source.js';

// T2: which workspace holds each element, on the E0 test bed (robot-cell-family), whose
// expected placement is the oracle in plans/memo-model-product-project-structure.md §7.
// Written from the oracle before the closure was run, then amended where the oracle
// was silent (the constituent-system slots and the ICD ends); E0's chain became a workflow realizing the clinical use case.

const membership = (project: ProjectModel): WorkspaceMembership =>
    computeWorkspaceMembership(project.model, project.registries!);

/** `Owner::name` for an owned element, the name alone otherwise: the oracle's spelling. */
const label = (project: ProjectModel, id: string): string => {
    const element = project.model.elements.get(id)!;
    return element.owner ? `${project.model.elements.get(element.owner)!.shortName}::${element.shortName}` : element.shortName!;
};

const membersOf = (project: ProjectModel, result: WorkspaceMembership, rootName: string): string[] => {
    const workspace = result.workspaces.find(candidate => project.model.elements.get(candidate.root)!.shortName === rootName)!;
    return [...workspace.members].map(id => label(project, id)).sort();
};

describe.runIf(compilerConfigured && examplesPresent)('workspace membership on E0', () => {
    it('places every element as the oracle expects', async () => {
        const project = await compiledExample('robot-cell-family');
        const result = membership(project);

        // A system holds its own slot in the cell too: the usage of its definition is the system, so what is
        // scoped to that slot (ScopedTo) lands in the system's workspace.
        expect(membersOf(project, result, 'NavigationSystem')).toEqual([
            'RoboticCell::navigation', 'GraspEvent', 'GraspEventPort', 'NavigationSystem', 'NavigationSystem::safetyRelay',
            'NavigationSystem::mapEngine', 'NavigationSystem::pGraspEventIn', 'NavigationSystem::pPointCloudIn',
            'RobotPose', 'PointCloud', 'PointCloudPort', 'SafetyRelayModule', 'cellOperator',
            'fnBuildMap', 'fnTagGrasp', 'ucAcquireMap',
        ].sort());
        // The arm is grown down to Realization with its assurance (plan §16), so its workspace is listed by what it
        // must hold from each layer, and by holding nothing of its neighbours.
        const manipulator = membersOf(project, result, 'ManipulatorSystem');
        expect(manipulator).toEqual(expect.arrayContaining([
            'RoboticCell::manipulation', 'GraspEvent', 'GraspEventPort', 'RobotPose', 'ManipulatorSystem', 'cellOperator',
            'ManipulatorSystem::armController', 'endEffector::gripperDrive', 'jointDrives::wrist', 'ManipulatorSystem::pGraspEventOut',
            'fnExecuteGrasp', 'ucExecuteGrasp', 'armHardware', 'armSoftware', 'controllerCpu', 'armFirmwareImage',
            'handlePartsSafely', 'stopOnCollision', 'movingArmStrikesAPerson', 'cellRiskMatrix', 'collisionStopTest', 'trajectory',
        ]));
        for (const foreign of ['NavigationSystem::mapEngine', 'PerceptionSystem::sensorHub', 'fnBuildMap', 'fnAcquirePointClouds', 'PointCloud']) {
            expect(manipulator).not.toContain(foreign);
        }
        expect(membersOf(project, result, 'PerceptionSystem')).toEqual([
            'RoboticCell::perception', 'PointCloud', 'PointCloudPort', 'SafetyRelayModule', 'PerceptionSystem',
            'PerceptionSystem::sensorHub', 'PerceptionSystem::safetyRelay', 'PerceptionSystem::pPointCloudOut',
            'fnAcquirePointClouds', 'cellTechnician', 'ucRecordRun',
        ].sort());
        // The lab holds its constituent systems as parts but not their definitions, the two ICDs with
        // their ends, and the use case whose subject is the lab. The workflow that realizes the lab's use case comes in through
        // `realizesUseCase`, with its scenario and steps by ownership. The workflow is a part, so its scenario is
        // named by its owner here, as the systems' parts are.
        expect(membersOf(project, result, 'RoboticCell')).toEqual([
            'GraspEventPort', 'ManipulationToNavigationIcd', 'ManipulationToNavigationIcd::consumer', 'ManipulationToNavigationIcd::provider',
            'PointCloudPort', 'RoboticCell', 'RoboticCell::manipulation', 'RoboticCell::navigation',
            'RoboticCell::perception', 'PerceptionToNavigationIcd', 'PerceptionToNavigationIcd::consumer',
            'PerceptionToNavigationIcd::provider', 'cellOperator', 'robotCell', 'cellTechnician', 'ucPerformPickAndPlace',
            'wfMapGuidedPick', 'wfMapGuidedPick::scMapGuidedPick', 'stepAcquire', 'stepBuildMap', 'stepGrasp', 'stepTag',
            // What is scoped to the arm's slot in the lab is the lab's too, as that slot is.
            'handlePartsSafely', 'stopOnCollision', 'keepControlTaskDeadlines', 'movingArmStrikesAPerson', 'collisionNotDetected',
            'personInsideTheArmSReachWhileItMoves', 'crushOrImpactInjury', 'safeStopOnCollision', 'armStrikeInjuryRisk',
            'cellRiskMatrix', 'collisionStopTest', 'trajectory', 'tamperedTrajectory', 'signedTrajectoryUpload',
            'rejectUnsignedTrajectories', 'tamperedTrajectoryTest',
        ].sort());
    }, 120_000);

    it('counts shared over systems only', async () => {
        const project = await compiledExample('robot-cell-family');
        const result = membership(project);
        expect(result.shared.map(id => label(project, id)).sort()).toEqual([
            'GraspEvent', 'GraspEventPort', 'PointCloud', 'PointCloudPort', 'RobotPose', 'SafetyRelayModule', 'cellOperator',
        ]);
        // The lab reaches cellTechnician and the clinical use case's participants, and neither makes it shared.
        expect(result.shared.map(id => label(project, id))).not.toContain('cellTechnician');
        expect(result.unresolvedTypes).toEqual([]);
    }, 120_000);

    it('has nothing Unassigned but the bare workpiece, and requires a system', async () => {
        const result = membership(await compiledExample('robot-cell-family'));
        // The context's `part workpiece : System` is a usage of no system definition, so no workspace holds it
        // (board row "Context creates a bare System usage", CR-ONT-107).
        expect(result.unassigned).toEqual(['robot_cell_family_sos::workpiece']);
        expect(result.missingSystem).toBe(false);
    }, 120_000);

    it('reports a model with no System definition as missing one', async () => {
        // E0 with its System and SystemOfSystems definitions taken out: no root, so no workspace and no implicit one.
        const project = await compiledExample('robot-cell-family');
        const elements = new ElementIndex();
        for (const element of project.model.elements.values()) {
            if (!(element.isDefinition && ['System', 'SystemOfSystems'].includes(element.kind))) elements.define(element);
        }
        const result = membership({ ...project, model: { ...project.model, elements } } as ProjectModel);
        expect(result.workspaces).toEqual([]);
        expect(result.missingSystem).toBe(true);
    }, 120_000);

    it('puts the hardware a logical component is allocated to in the same system, nothing nested', async () => {
        // The logical and the implementation structures stay separate and are joined by a typed allocation
        // (RealizedBy, the logical component as source). The hardware follows the logical component.
        const source = `package realized {
            private import memo_architecture_logical_structure::*;
            private import memo_architecture_implementation_hardware_structure::*;
            private import memo_architecture_realization_deployment::*;
            part workstation : HardwareAssembly;
            part def DemoSystem specializes System {
                part core : LogicalComponent;
                allocation coreOnWorkstation : RealizedBy allocate core to workstation;
            }
        }`;
        await withExample({ 'model/catalog/shared/realized.sysml': source }, project => {
            expect(project.model.relationships.filter(r => r.type === 'realizedBy' && label(project, r.sourceId).startsWith('DemoSystem'))
                .map(r => `${label(project, r.sourceId)} -> ${label(project, r.targetId)}`)).toEqual(['DemoSystem::core -> workstation']);
            const result = membership(project);
            expect(membersOf(project, result, 'DemoSystem')).toEqual(['DemoSystem', 'DemoSystem::core', 'workstation']);
            expect(result.unassigned.map(id => label(project, id))).toEqual(['workpiece']);
        }, 'robot-cell-family');
    }, 120_000);

    it('roots a workspace at a virtual system that names its systems by reference, and gives each system its parents', async () => {
        // A pump family (the system of systems) is made of its own pump. A line of pumps, the group, names
        // that pump and a compatible one nobody here holds. A top-level usage (as a trace file declares) adds no parent.
        const source = `package pumpline {
            private import memo_architecture_logical_structure::*;
            part def PumpA specializes System { part motor : LogicalComponent; }
            part def PumpB specializes System { part valve : LogicalComponent; }
            part def PumpFamily specializes SystemOfSystems { part own : PumpA; }
            part def PumpLine specializes VirtualSystem { ref part own : PumpA; ref part other : PumpB; }
            part pumpFamily : PumpFamily;
            part soiPumpA : PumpA;
        }`;
        await withExample({ 'model/catalog/shared/pumpline.sysml': source }, project => {
            const result = membership(project);
            const named = (name: string) => result.workspaces.find(w => project.model.elements.get(w.root)!.shortName === name)!;
            expect(project.model.elements.get(`${named('PumpLine').root}::own`)?.attributes.isReference).toBe('true');
            expect(project.model.elements.get(`${named('PumpFamily').root}::own`)?.attributes.isReference).toBeUndefined();
            // A reference is not contained: no `composes` edge leads to it, so nothing judges it as a part of the group.
            const composes = (id: string) => project.model.relationships.some(r => r.type === 'composes' && r.targetId === id);
            expect(composes(`${named('PumpLine').root}::own`)).toBe(false);
            expect(composes(`${named('PumpFamily').root}::own`)).toBe(true);
            expect(named('PumpLine').scope).toBe('virtual');
            expect(named('PumpLine').parents).toEqual([]);
            expect(named('PumpA').parents).toEqual([named('PumpFamily').root, named('PumpLine').root].sort());
            expect(named('PumpB').parents).toEqual([named('PumpLine').root]);
            expect(membersOf(project, result, 'PumpLine')).toEqual(expect.arrayContaining(['PumpA::motor', 'PumpB::valve']));
            expect(membersOf(project, result, 'PumpA')).not.toContain('PumpB::valve');
            // A group naming both pumps does not make their elements shared.
            expect(result.shared.map(id => label(project, id))).not.toContain('PumpA::motor');
            const shipped = workspaceMembershipToDTO(result, project.model);
            expect(shipped.workspaces.find(w => w.root === named('PumpB').root)?.parents).toEqual([named('PumpLine').root]);
        }, 'robot-cell-family');
    }, 120_000);

    it('ships as plain JSON on the model DTO, enough to filter by a chosen workspace', async () => {
        const project = await compiledExample('robot-cell-family');
        const dto = modelToDTO(project.model, { workspaceMembership: workspaceMembershipToDTO(membership(project), project.model) });
        const shipped = JSON.parse(JSON.stringify(dto.workspaceMembership));
        expect(shipped.workspaces.map((w: { scope: string }) => w.scope).sort()).toEqual(['sos', 'system', 'system', 'system']);
        expect(shipped.workspaces.every((w: { name: string; root: string }) => w.name && w.root)).toBe(true);
        const root = (name: string) => shipped.workspaces.find((w: { root: string }) => w.root.endsWith(`::${name}`)).root;
        const inWorkspace = (name: string) => Object.keys(shipped.membership).filter(id => shipped.membership[id].includes(root(name))).map(id => label(project, id)).sort();
        expect(inWorkspace('ManipulatorSystem')).toContain('fnExecuteGrasp');
        expect(inWorkspace('ManipulatorSystem')).not.toContain('fnBuildMap');
        expect(shipped.shared.map((id: string) => label(project, id))).toContain('PointCloud');
        expect(shipped.missingSystem).toBe(false);
    }, 120_000);

    it('lists a seeded orphan as Unassigned and nothing else new', async () => {
        const orphan = 'package orphans { private import memo_architecture_logical_structure::*; part def StrayModule specializes LogicalComponent; }';
        await withExample({ 'model/catalog/shared/orphan.sysml': orphan }, project => {
            expect(membership(project).unassigned.map(id => label(project, id))).toContain('StrayModule');
            expect(membership(project).unassigned.map(id => label(project, id)).sort()).toEqual(['StrayModule', 'workpiece']);
        }, 'robot-cell-family');
    }, 120_000);

    it('resolves each usage to its definition, so a client never matches a type by name', async () => {
        const project = await compiledExample('robot-cell-family');
        const result = membership(project);
        const byLabel = (name: string) => [...project.model.elements.keys()].find(id => label(project, id) === name)!;
        // Lab -> its constituent slot -> the system definition -> a part of it -> that part's definition.
        const lab = project.model.elements.get(byLabel('robotCell'))!;
        expect(result.definitionOf.get(lab.id)).toBe(byLabel('RoboticCell'));
        expect(result.definitionOf.get(byLabel('RoboticCell::navigation'))).toBe(byLabel('NavigationSystem'));
        expect(result.definitionOf.get(byLabel('NavigationSystem::safetyRelay'))).toBe(byLabel('SafetyRelayModule'));
        expect(workspaceMembershipToDTO(result, project.model).definitionOf[byLabel('NavigationSystem::safetyRelay')]).toBe(byLabel('SafetyRelayModule'));
        // The clinical use case includes each system use case (the use-case grouping reads these edges).
        const includes = project.model.relationships.filter(r => r.type === 'includesStep')
            .map(r => `${label(project, r.sourceId)}>${label(project, r.targetId)}`).sort();
        expect(includes).toEqual([
            'ucPerformPickAndPlace>ucAcquireMap', 'ucPerformPickAndPlace>ucExecuteGrasp', 'ucPerformPickAndPlace>ucRecordRun',
        ]);
    }, 120_000);
});
