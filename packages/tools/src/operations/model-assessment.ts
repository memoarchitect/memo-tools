// ─── How a build stands: its problems and its completeness ───────────────────
//
// The one place a built model is checked: the project's effective rule set run over it (as `memo validate`
// resolves it), once for the whole model and once per workspace, and the completeness that follows from
// that. The dev server calls it on every build for the numbers Architect shows; a build of a past commit
// (the history of the Home's numbers) calls it too, so a number now and a number then are the same sum.
// ─────────────────────────────────────────────────────────────────────────────

import {
    collectApiConstraints, computeCompleteness, validateModel,
    type BuilderRegistries, type EffectiveRule, type MemoModel, type MethodologyDescriptor,
} from '@memoarchitect/tools';
import { isRulePackageInScope, resolveProjectRules, scopedSubjectIds } from '../model/effective-scope.js';
import { computeWorkspaceMembership, selectWorkspace, type WorkspaceMembership, type WorkspaceScope } from '../model/workspace-membership.js';
import { isProjectSource, resolutionLoads } from '../stage2/project-from-api.js';
import type { NativeProjectResolution } from '../model/native-project.js';
import type { RuleResolutionDiagnostic } from '../model/methodology-resolver.js';
import type { ApiModel } from '../stage2/api-model.js';

export interface BuildAssessmentInput {
    model: MemoModel;
    registries?: BuilderRegistries;
    resolution?: NativeProjectResolution;
    methodology: MethodologyDescriptor;
    /** The rule constraints the build states; read from `api` when not given. */
    constraints?: ReturnType<typeof collectApiConstraints>;
    /** The handoff, to read the constraints from. */
    api?: ApiModel;
}

export interface BuildAssessment {
    validation: ReturnType<typeof validateModel>;
    completeness: ReturnType<typeof computeCompleteness>;
    membership?: WorkspaceMembership;
    constraints: ReturnType<typeof collectApiConstraints>;
    ruleSet: { rules: EffectiveRule[]; diagnostics: RuleResolutionDiagnostic[] };
}

/** The rules a build's own files and its resolution load, for the project's own rule files to run too. */
export function ruleFileFilter(resolution: NativeProjectResolution | undefined): ((file: string) => boolean) | undefined {
    return resolution ? (file: string) => resolutionLoads(resolution)(file) || isProjectSource(resolution)(file) : undefined;
}

export function assessBuild(input: BuildAssessmentInput): BuildAssessment {
    const { model, registries, resolution, methodology } = input;
    const constraints = input.constraints
        ?? (input.api ? collectApiConstraints(input.api, undefined, resolution?.filePackages, ruleFileFilter(resolution)) : []);
    const kindRegistry = registries?.kindRegistry;
    // Which workspace holds each element; each is validated on its own below, as `memo validate --workspace` does.
    const membership = kindRegistry && registries?.relationshipRegistry
        ? computeWorkspaceMembership(model, registries)
        : undefined;
    const runAll = (run: (workspace?: WorkspaceScope) => ReturnType<typeof validateModel>) => {
        const validation = run();
        if (membership && !membership.missingSystem) {
            const byWorkspace: Record<string, ReturnType<typeof validateModel>> = {};
            for (const workspace of membership.workspaces) {
                const selection = selectWorkspace(model, membership, workspace.root);
                if (selection.ok) byWorkspace[workspace.root] = run(selection.scope);
            }
            validation.byWorkspace = byWorkspace;
        }
        return validation;
    };
    let validation: ReturnType<typeof validateModel>;
    let ruleSet: BuildAssessment['ruleSet'];
    // Rule resolution must never take a build down: a bad policy is a finding about the methodology.
    try {
        const filePackages = resolution?.filePackages ?? new Map<string, string>();
        const { rules: resolved, scope } = resolveProjectRules({
            constraints,
            effective: methodology.effective,
            filePackages,
            kindSourceFile: kind => kindRegistry?.getKind(kind)?.sourceFile,
            isOwnFile: resolution ? isProjectSource(resolution) : undefined,
        });
        // Scope decides which elements rules RUN ON, not the model they navigate.
        const inScopeIds = scope && scope.mode !== 'allAvailable'
            ? scopedSubjectIds(model, kind => {
                const sourceFile = kindRegistry?.getKind(kind)?.sourceFile;
                const declaringPackage = sourceFile ? filePackages.get(sourceFile) : undefined;
                return !declaringPackage || isRulePackageInScope(scope, declaringPackage);
            })
            : undefined;
        validation = runAll(workspace => validateModel(
            model, resolved.activeConstraints, kindRegistry, resolved.rules,
            inScopeIds && (element => inScopeIds.has(element.id)), workspace, membership, registries?.relationshipRegistry));
        ruleSet = { rules: resolved.rules, diagnostics: resolved.diagnostics };
    } catch (error) {
        validation = runAll(workspace => validateModel(
            model, constraints, kindRegistry, undefined, undefined, workspace, membership, registries?.relationshipRegistry));
        ruleSet = { rules: [], diagnostics: [{ code: 'resolution-failed' as const, message: error instanceof Error ? error.message : String(error) }] };
    }
    return { validation, completeness: computeCompleteness(model, validation), membership, constraints, ruleSet };
}
