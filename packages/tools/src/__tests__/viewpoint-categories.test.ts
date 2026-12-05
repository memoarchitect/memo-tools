import { describe, expect, it } from 'vitest';
import { deriveModelViews } from '../model/view-deriver.js';
import { VIEWPOINT_CODE } from '../model/complete-model.js';
import { compilerConfigured, examplesPresent, withExample } from './helpers/compile-source.js';

// A viewpoint names its category and its code in it; its id is the category's prefix and the code. A nested
// viewpoint takes its parent's category. Architect groups the Home's viewpoints by category, so the category
// reaches the DTO with its label and order, never read from a viewpoint's own name.
const SOURCE = `package t {
    private import memo_viewpoints_definitions::*;
    private import memo_core_common::MemoIdentity;
    part globalCategory : MemoViewpointCategory {
        @MemoIdentity { :>> label = "Global viewpoints"; }
        attribute :>> idPrefix = "VPG"; attribute :>> order = 1;
    }
    part featureCategory : MemoViewpointCategory {
        @MemoIdentity { :>> label = "Feature viewpoints"; }
        attribute :>> idPrefix = "VPF"; attribute :>> order = 2;
    }
    viewpoint vpOperational : MemoViewpoint {
        @MemoIdentity { :>> label = "Operational"; }
        ref :>> category = globalCategory; attribute :>> idCode = "OP";
        viewpoint vpWorkflows : MemoViewpoint { attribute :>> idCode = "OP-WFL"; }
    }
    viewpoint vpPacing : MemoViewpoint {
        @MemoIdentity { :>> providedId = "VP-OLD-PACING"; :>> label = "Pacing"; }
        ref :>> category = featureCategory; attribute :>> idCode = "PACING";
    }
    viewpoint vpTwin : MemoViewpoint { ref :>> category = featureCategory; attribute :>> idCode = "PACING"; }
    viewpoint vpRisk : MemoViewpoint { ref :>> category = globalCategory; attribute :>> idCode = "RSK"; }
    viewpoint vpLoose : MemoViewpoint { attribute :>> idCode = "LOOSE"; }
    view vWorkflows : MemoView { ref :>> viewpointDefinition = vpOperational.vpWorkflows; }
    view vPacing : MemoView { ref :>> viewpointDefinition = vpPacing; }
}`;

async function model() {
    return withExample({ 'model/catalog/viewpoint_categories.sysml': SOURCE }, project => ({
        model: project.model, registry: project.registries?.kindRegistry,
    }));
}

describe.runIf(compilerConfigured && examplesPresent)('a viewpoint category', () => {
    it('gives a viewpoint the id <prefix>-<code>, over a providedId, and a nested one its parent\'s category', async () => {
        const { model: built, registry } = await model();
        expect(built.elements.lookup('vpPacing')?.displayId).toBe('VPF-PACING');
        const { viewpoints } = deriveModelViews(built, registry);
        const workflows = viewpoints.find(vp => vp.id === 'VPG-OP-WFL');
        expect(workflows).toMatchObject({ parentId: 'VPG-OP', category: { id: 'globalCategory', label: 'Global viewpoints', idPrefix: 'VPG', order: 1 } });
        expect(viewpoints.find(vp => vp.id === 'VPG-OP')?.category?.label).toBe('Global viewpoints');
        expect(viewpoints.find(vp => vp.id === 'VPF-PACING')?.category).toMatchObject({ label: 'Feature viewpoints', order: 2 });
    });

    it('lists a viewpoint in a category that no view binds to yet, and not one in none', async () => {
        const { model: built, registry } = await model();
        const { viewpoints } = deriveModelViews(built, registry);
        expect(viewpoints.find(vp => vp.id === 'VPG-RSK')).toMatchObject({ category: { id: 'globalCategory' } });
        expect(viewpoints.some(vp => vp.name === 'vpLoose')).toBe(false);
    });

    it('reports two viewpoints with one id, and a code with no category', async () => {
        const { model: built } = await model();
        const messages = built.errors.filter(error => error.code === VIEWPOINT_CODE).map(error => error.message);
        expect(messages.some(message => message.includes('both have the id VPF-PACING'))).toBe(true);
        expect(messages.some(message => message.includes('"vpLoose" has a code but no category'))).toBe(true);
    });
});
