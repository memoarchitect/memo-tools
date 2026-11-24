import { layoutBlindRevision } from '../model/view-layout-block.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeFunctionalFlow } from '../server/functional-flow-writer.js';
import { functionalFlowSteps, realizingFunctions, functionalCatalog } from '../model/functional-work.js';
import { createFunction } from '../server/function-writer.js';
import { functionalStructure, functionTrees } from '../model/functional-structure.js';
import { modelToDTO } from '../model/semantic.js';
import { computeWorkspaceMembership, workspaceMembershipToDTO } from '../model/workspace-membership.js';
import { selectedOutlineSource } from '../authoring/outline-source.js';
import { loadProjectModel } from '../toolchain/project-model.js';
import { compilerConfigured, examplesPresent, withExample } from './helpers/compile-source.js';
const file = 'model/catalog/function_creation.sysml';
const otherFile = 'model/catalog/component_template.sysml';
const componentKinds = ['SoftwareComponent', 'HardwareComponent'];
const otherSource = `package component_template { private import memo::*; part def ControllerTemplate specializes LogicalComponent { part worker : SoftwareComponent; } }`;
const monitorFile = 'model/catalog/monitor_functions.sysml';
const monitorSource = `package monitor_functions {
    private import memo::*;
    part def TelemetrySystem specializes System;
    action telemetryResponsibilities : SystemFunction {
        action assess : SystemFunction;
    }
    #memo_architecture_functional_functions::FunctionalRoot dependency from TelemetrySystem to telemetryResponsibilities;
}`;
const source = `package function_creation {
    private import memo::*;
    private import component_template::*;
    part def PumpSystem specializes System { part controller : ControllerTemplate; }
    part pump : PumpSystem;
    action def ReusableMeasure specializes SystemFunction;
    part def MonitorSystem specializes System;
    part monitor : MonitorSystem;
    action sharedResponsibility : SystemFunction {
        action measure : SystemFunction;
        action regulate : SystemFunction;
    }
    allocation allocate sharedResponsibility to pump;
    allocation allocate sharedResponsibility to monitor;
    allocation allocate sharedResponsibility.measure to pump;
    allocation allocate sharedResponsibility.regulate to pump;
}`;
function dto(project: Awaited<ReturnType<typeof loadProjectModel>>) {
    return modelToDTO(project.model, { registries: { kinds: project.registries!.kindRegistry!.toDefinitionDTOs(), relationships: [] },
        workspaceMembership: workspaceMembershipToDTO(computeWorkspaceMembership(project.model, project.registries!), project.model) });
}
const config = () => ({ toolchain: { compiler: process.env.MEMO_TOOLCHAIN_COMPILER } }) as any;
describe.runIf(compilerConfigured && examplesPresent)('native functional structure authoring', () => {
    it('takes a top function allocated to the system\'s usage as its tree, and writes nothing', async () => {
        await withExample({ [file]: source, [otherFile]: otherSource }, async (project, root) => {
            const model = dto(project);
            expect(functionalStructure(model, 'function_creation::PumpSystem').root?.id).toBe('function_creation::sharedResponsibility');
            expect(functionTrees(model).find(tree => tree.root.id === 'function_creation::sharedResponsibility')?.systems.sort())
                .toEqual(['function_creation::MonitorSystem', 'function_creation::PumpSystem']);
            const before = readFileSync(join(root, file), 'utf8');
            const result = await createFunction(root, model, { workspace: 'function_creation::PumpSystem' }, '', selectedOutlineSource(root, config()), file);
            expect(result).toMatchObject({ success: true, elementId: 'function_creation::sharedResponsibility' });
            expect(readFileSync(join(root, file), 'utf8')).toBe(before);
        });
    }, 180_000);

    it('gives a system an existing tree no system has, by one FunctionalRoot beside the tree', async () => {
        const loose = source.replace('    allocation allocate sharedResponsibility to monitor;\n', '')
            .replace('action def ReusableMeasure specializes SystemFunction;', 'action def ReusableMeasure specializes SystemFunction;\n    action looseTree : SystemFunction { action check : SystemFunction; }');
        await withExample({ [file]: loose, [otherFile]: otherSource }, async (project, root) => {
            const model = dto(project);
            const tree = functionTrees(model).find(candidate => candidate.root.id === 'function_creation::looseTree');
            expect(tree).toMatchObject({ size: 2, depth: 2, systems: [] });
            const adopted = await createFunction(root, model, { workspace: 'function_creation::MonitorSystem', operation: 'root', rootFunctionId: 'function_creation::looseTree' }, '', selectedOutlineSource(root, config()), file);
            expect(adopted.success, adopted.error).toBe(true);
            expect(readFileSync(join(root, file), 'utf8')).toContain('FunctionalRoot dependency from function_creation::MonitorSystem to function_creation::looseTree;');
            const nested = await createFunction(root, model, { workspace: 'function_creation::MonitorSystem', operation: 'root', rootFunctionId: 'function_creation::looseTree::check' }, '', selectedOutlineSource(root, config()), file);
            expect(nested.error).toBe('Choose a top function: one that no other function contains.');
        });
    }, 180_000);

    it('starts a bare tree for a system with none, never pulling other functions under it, then an allocated component function', async () => {
        const bare = source.replace('    allocation allocate sharedResponsibility to pump;\n', '').replace('    allocation allocate sharedResponsibility to monitor;\n', '');
        await withExample({ [file]: bare, [otherFile]: otherSource }, async (project, root) => {
            const outlines = selectedOutlineSource(root, config());
            const result = await createFunction(root, dto(project), { workspace: 'function_creation::PumpSystem' }, '', outlines, file);
            expect(result).toMatchObject({ success: true, elementId: 'function_creation::rootFunction' });
            const next = await loadProjectModel({ projectRoot: root, config: config(), cache: false });
            expect(next.model.elements.has('function_creation::sharedResponsibility::measure')).toBe(true);
            expect(next.model.relationships.some(edge => edge.type === 'functionalRoot' && edge.targetId === result.elementId)).toBe(true);
            expect(readFileSync(join(root, file), 'utf8')).not.toContain('perform action responsibility');
            // Written as a person would: short ontology names where the file imports memo::*, no blank line in the body.
            const started = readFileSync(join(root, file), 'utf8');
            expect(started).toMatch(/action rootFunction : SystemFunction \{\n {8}@MemoIdentity \{ :>> label = "[^"]+"; \}\n {4}\}/);
            expect(started).toContain('#FunctionalRoot dependency from PumpSystem to rootFunction;');
            const child = await createFunction(root, dto(next), { workspace: 'function_creation::PumpSystem', componentId: 'component_template::ControllerTemplate::worker', componentKinds, componentSourceHash: layoutBlindRevision(readFileSync(join(root, otherFile), 'utf8')) }, 'Compute rate', outlines, file);
            expect(child.success, child.error).toBe(true);
            expect(child.sourceFiles).toEqual(expect.arrayContaining([file, otherFile]));
            const final = await loadProjectModel({ projectRoot: root, config: config(), cache: false });
            expect(final.model.elements.get(child.elementId!)?.kind).toBe('ComponentFunction');
            expect(final.model.relationships.filter(edge => edge.type === 'allocatedTo' && edge.sourceId === child.elementId).map(edge => edge.targetId)).toEqual(['component_template::ControllerTemplate::worker']);
            expect(final.model.relationships.some(edge => edge.type === 'composes' && edge.sourceId === result.elementId && edge.targetId === child.elementId)).toBe(true);
            const before = readFileSync(join(root, file), 'utf8');
            const otherBefore = readFileSync(join(root, otherFile), 'utf8');
            const repeated = await createFunction(root, dto(final), { workspace: 'function_creation::PumpSystem' }, '', outlines, file);
            expect(repeated.elementId).toBe(result.elementId);
            expect(readFileSync(join(root, file), 'utf8')).toBe(before);
            const stale = await createFunction(root, dto(final), { workspace: 'function_creation::PumpSystem', componentId: 'component_template::ControllerTemplate::worker', componentKinds, componentSourceHash: 'stale' }, 'Stale', outlines, file);
            expect(stale.success).toBe(false);
            expect(readFileSync(join(root, file), 'utf8')).toBe(before);
            expect(readFileSync(join(root, otherFile), 'utf8')).toBe(otherBefore);
            const compilerRefusal = await createFunction(root, dto(final), { workspace: 'function_creation::PumpSystem', componentId: 'component_template::ControllerTemplate::worker', componentKinds, componentSourceHash: layoutBlindRevision(readFileSync(join(root, otherFile), 'utf8')) }, 'Rejected', { ...outlines, verify: async () => { throw new Error('Compiler diagnostic'); } }, file);
            expect(readFileSync(join(root, otherFile), 'utf8')).toBe(otherBefore);
            expect(compilerRefusal).toMatchObject({ success: false, error: expect.stringContaining('Compiler diagnostic') });
            expect(readFileSync(join(root, file), 'utf8')).toBe(before);
            const refused = await createFunction(root, dto(final), { workspace: 'function_creation::PumpSystem', componentId: 'function_creation::sharedResponsibility::measure', componentKinds }, 'Wrong', outlines, file);
            expect(refused.success).toBe(false);
            expect(readFileSync(join(root, file), 'utf8')).toBe(before);
        });
    }, 180_000); // The transaction is followed by several independent full compiler reloads.
    it('guides decomposition, cross-system flows and component realization without duplicating system functions', async () => {
        await withExample({ [file]: source.replace('private import component_template::*;', 'private import component_template::*; private import monitor_functions::TelemetrySystem;'), [otherFile]: otherSource, [monitorFile]: monitorSource }, async (project, root) => {
            const outlines = selectedOutlineSource(root, config());
            const workspace = 'function_creation::PumpSystem';
            const reload = () => loadProjectModel({ projectRoot: root, config: config(), cache: false });
            const parent = await createFunction(root, dto(project), { workspace }, '', outlines, file);
            expect(parent.success, parent.error).toBe(true);
            const rooted = await reload();
            const fn = await createFunction(root, dto(rooted), { workspace, operation: 'system-function', parentFunctionId: parent.elementId }, 'Coordinate delivery', outlines, file);
            expect(fn.success, fn.error).toBe(true);
            const decomposed = await reload();
            const initial = dto(decomposed);
            const monitorFunction = 'monitor_functions::telemetryResponsibilities::assess';
            const catalogBefore = functionalCatalog(initial, workspace).map(fn => fn.id);
            expect(catalogBefore).not.toContain(monitorFunction);
            expect(functionalCatalog(initial, 'monitor_functions::TelemetrySystem').map(fn => fn.id)).toContain(monitorFunction);
            const flow = await writeFunctionalFlow(root, initial, { workspace, operation: 'flow', steps: [
                { functionId: fn.elementId! }, { functionId: monitorFunction }, { functionId: fn.elementId! },
            ] }, 'Deliver safely', outlines, file);
            expect(flow.success, flow.error).toBe(true);
            const flowed = await reload();
            expect(functionalCatalog(dto(flowed), workspace).map(fn => fn.id)).toEqual(catalogBefore);
            const steps = functionalFlowSteps(dto(flowed), flow.elementId!);
            expect(steps.steps.map(step => step.functionId)).toEqual([fn.elementId, monitorFunction, fn.elementId]);
            expect(new Set(steps.steps.map(step => step.step.id)).size).toBe(3);
            expect(readFileSync(join(root, monitorFile), 'utf8')).toBe(monitorSource);
            expect(flowed.model.relationships.some(edge => edge.type === 'succession' && edge.sourceId === steps.steps[0].step.id && edge.targetId === steps.steps[1].step.id)).toBe(true);
            const reversed = await writeFunctionalFlow(root, dto(flowed), { workspace, operation: 'update-flow', flowId: flow.elementId, steps: steps.steps.slice().reverse().map(item => ({ stepId: item.step.id, functionId: item.functionId! })) }, '', outlines, file);
            expect(reversed.success, reversed.error).toBe(true);
            const reordered = await reload();
            expect(functionalFlowSteps(dto(reordered), flow.elementId!).steps.map(step => step.step.id)).toEqual(steps.steps.slice().reverse().map(step => step.step.id));
            const implementation = await createFunction(root, dto(reordered), { workspace, operation: 'component-function', systemFunctionId: fn.elementId, componentId: 'component_template::ControllerTemplate::worker', componentKinds, componentSourceHash: layoutBlindRevision(readFileSync(join(root, otherFile), 'utf8')) }, 'Compute schedule', outlines, file);
            expect(implementation.success, implementation.error).toBe(true);
            const final = dto(await reload());
            expect(realizingFunctions(final, fn.elementId!).map(item => [item.element.id, item.components.map(component => component.id)])).toEqual([[implementation.elementId, ['component_template::ControllerTemplate::worker']]]);
            const before = readFileSync(join(root, file), 'utf8');
            const wrongScope = await writeFunctionalFlow(root, final, { workspace, operation: 'flow', steps: [{ functionId: parent.elementId! }] }, 'Recursive flow', outlines, file);
            expect(wrongScope.success).toBe(false);
            expect(readFileSync(join(root, file), 'utf8')).toBe(before);
        });
    }, 240_000);

});
