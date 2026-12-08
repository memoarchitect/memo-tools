import { describe, expect, it } from 'vitest';
import { documentModelView } from '../operations/project-snapshot.js';
import { resolveDiagramRef } from '../dhf/diagram-embed.js';
import { compilerConfigured, examplesPresent, withExample } from './helpers/compile-source.js';

// An exported document reads the model through the query context's model view. The command-line
// export built that view without the model's views, so every `select: diagram` block and every
// `{{diagram:…}}` directive reported its view missing, though the Architect's preview drew it.
// This pins the view an export compiles against: it carries the derived diagrams, found by the
// id a document is written with, alongside the ontology's kinds an interfaces section reads.
const SOURCE = `package t {
    private import memo_viewpoints_definitions::*;
    private import memo_core_common::MemoIdentity;
    view vPumpStructure : MemoDiagramView {
        @MemoIdentity { :>> providedId = "VIEW-PUMP-01"; :>> label = "Pump structure"; }
    }
}`;

describe.runIf(compilerConfigured && examplesPresent)('the model view an exported document reads', () => {
    it('carries the model\'s views, so a diagram reference resolves by its provided id', async () => {
        await withExample({ 'model/catalog/document_model_view.sysml': SOURCE }, project => {
            const view = documentModelView(project.model, project.registries);
            const diagram = resolveDiagramRef(view, 'VIEW-PUMP-01');
            expect(diagram?.name).toBe('Pump structure');
        });
    });

    it('carries the ontology\'s kinds and relationships', async () => {
        await withExample({ 'model/catalog/document_model_view.sysml': SOURCE }, project => {
            const view = documentModelView(project.model, project.registries);
            expect(view.registries?.kinds.length).toBeGreaterThan(0);
            expect(view.registries?.relationships.length).toBeGreaterThan(0);
        });
    });
});
