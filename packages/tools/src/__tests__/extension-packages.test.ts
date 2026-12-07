// ─── Extension packages ──────────────────────────────────────────────────────
//
// An extension is a reusable ontology package that specializes the base and is
// selected by a methodology or a project binding. Two properties have to hold
// at once, and each was broken in a different direction before session 4:
//
//   1. A project that IMPORTS an extension gets its kinds registered, placed
//      where the base type they specialize is placed. Extensions were not
//      library roots at all, so every extension type came back unregistered —
//      visible by name, with no layer, no supertype, and no legality.
//   2. A project that does NOT import one gets nothing from it. Making them
//      library roots exposed the opposite defect: `validate` treated every
//      resolved-but-unimported root as the project's own source, so an
//      extension's usages were counted as an unrelated project's content.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { compiledExample, compilerConfigured } from './helpers/compile-source.js';
import { resolveContentPackageRoot } from '../model/paths.js';

const CONTENT_ROOT = resolveContentPackageRoot();
const ROS_PROJECT = resolve(CONTENT_ROOT, 'examples/ros-mobile-robot');
const PLAIN_PROJECT = resolve(CONTENT_ROOT, 'examples/temperature-alarm');

describe.runIf(compilerConfigured && existsSync(ROS_PROJECT))('a project that imports an extension', () => {
    it('registers the extension kinds, placed by what they specialize', async () => {
        const { registries = {} } = await compiledExample('ros-mobile-robot');
        // The project imports the base ontology and the extension, so both
        // registries are a required part of this acceptance fixture. The
        // public loader type keeps them optional for lightweight callers.
        expect(registries.kindRegistry).toBeDefined();
        expect(registries.relationshipRegistry).toBeDefined();
        const kinds = registries.kindRegistry!;

        // Declared in src/middleware/ros, which is under no `src/architecture/<layer>/`
        // path — so placement comes from the specialization, and because it is an
        // opt-in ontology package rather than an extension, `extension` is undefined.
        expect(kinds.getKind('RosNode')).toMatchObject({
            superType: 'SoftwareComponent', layer: 'implementation',
        });
        expect(kinds.getKind('RosNode')?.extension).toBeUndefined();
        expect(kinds.getKind('ContainerImage')?.extension).toBeUndefined();
        expect(kinds.getKind('SoftwareComponent')?.extension).toBeUndefined();
        // Two links up: RosContainerImage -> ContainerImage -> SoftwareDeploymentUnit.
        expect(kinds.getKind('RosContainerImage')).toMatchObject({
            superType: 'ContainerImage', layer: 'realization',
        });
        expect(kinds.getKind('ContainerImage')?.layer).toBe('realization');

        // A real domain extension (extensions/clinical) still carries its extension metadata.
        const clinical = await compiledExample('surgical-closure-workflow');
        expect(clinical.registries?.kindRegistry?.getKind('ClinicalProcedureWorkflow')?.extension?.name).toBe('clinical');

        // ROS communication uses native item/port/interface families rather
        // than custom publish/subscribe relations.
        expect(kinds.getKind('RosMessage')).toMatchObject({
            superType: 'MessagingMessage', layer: 'implementation',
        });
        expect(kinds.getKind('MessagingMessage')).toMatchObject({
            superType: 'DataItem', layer: 'implementation',
        });
        expect(kinds.getKind('DataItem')).toMatchObject({
            superType: 'MemoItem', sysmlConstruct: 'item def',
        });
        expect(kinds.getKind('SoftwareModule')).toMatchObject({
            superType: 'SoftwareElement', sysmlConstruct: 'part def',
        });
        expect(kinds.getKind('SoftwareComponent')).toMatchObject({
            superType: 'SoftwareElement', sysmlConstruct: 'part def',
        });
        expect(kinds.getKind('RosPublisher')).toMatchObject({
            superType: 'MessagingPublisher', layer: 'implementation',
        });
        expect(kinds.getKind('RosServiceInterface')).toMatchObject({
            superType: 'SoftwareInterface', layer: 'implementation',
        });
        expect(kinds.getKind('RosActionInterface')).toMatchObject({
            superType: 'SoftwareInterface', layer: 'implementation',
        });

        const names = new Set(registries.relationshipRegistry!.entries().map(entry => entry.name));
        expect(names).not.toContain('rosPublishesTo');
        expect(names).not.toContain('rosSubscribesTo');
        // And the base relations the ROS deployment chain reuses unchanged.
        for (const base of ['buildsInto', 'deploysTo', 'deployedOn']) {
            expect(names).toContain(base);
        }
    });
});

describe.runIf(compilerConfigured && existsSync(PLAIN_PROJECT))('a project that imports no extension', () => {
    it('reaches no extension package and treats none of them as its own source', async () => {
        const project = await compiledExample('temperature-alarm');
        const resolution = project.resolution!;

        const reached = [...resolution.closure.keys()].filter(name => name.includes('memo_extension'));
        expect(reached).toEqual([]);

        // Every extension root is offered by the manifest and reached by no
        // import, so each is an unused root — and `validate` computes project
        // source by subtracting selected AND unused roots alike.
        const unusedDirs = resolution.unusedRoots.map(root => root.sysmlDir);
        expect(unusedDirs.some(dir => dir.includes(`extensions`))).toBe(true);

        const projectSource = ((project.api.output.documents ?? []) as { file: string; role: string; root?: string }[])
            .filter(doc => doc.role === 'project');
        expect(projectSource.every(doc => !`${doc.root}/${doc.file}`.includes('/extensions/'))).toBe(true);
        expect(projectSource.length).toBeGreaterThan(0);
    });
});
