// Browser-safe @memoarchitect/tools surface. Keep this entrypoint free of parser,
// filesystem, server, and other Node-only dependencies.
export * from '../model/naming.js';
export * from '../model/edge-attachment.js';
export * from '../model/quantity-format.js';
export * from '../model/quantity-core.js';
export * from '../model/relation-selection.js';
export * from '../model/semantic.js';
export type { WorkspaceMembershipDTO } from '../model/workspace-membership.js';
export type { OperationalLevel } from '../model/operational-level.js';
export * from '../model/source-affinity.js';
export * from '../model/relationship-legality.js';
// How the writer states a relationship, so a page offers only what it would write in the form it expects.
export { notationFor, notationIsNameable, type RelationshipNotation } from '../server/sysml-notation.js';
export * from '../model/activity-notation.js';
// The SysML metaclass names, generated from SysML.ecore. A consumer asking
// "is this kind SysML, or is it undefined entirely?" needs the vocabulary the
// standard declares, not a list someone typed. The names-only module is here
// on purpose: `sysml-metamodel.js` answers the same question and costs every
// metaclass descriptor to do it.
export * from '../sysml-ir/generated/sysml-metaclass-names.js';
export * from '../model/view-deriver.js';
export * from '../model/view-kinds.js';
export * from '../analysis/dsm.js';
export * from '../analysis/impact.js';
export * from '../analysis/interfaces-between.js';
export * from '../analysis/interface-parts.js';
export * from '../analysis/interfaces-document.js';
export * from '../analysis/port-reading.js';
export * from '../analysis/suspect-links.js';
export * from '../model/variability.js';
export * from '../model/model-diff.js';
export * from '../model/contract-changes.js';
export * from '../analysis/where-used.js';
export * from '../model/definition-history.js';
export { defaultReleaseFile, isInSystemFolder } from '../model/release-target.js';
export { READ_ONLY_MESSAGES, isReadOnlyMessage } from '../server/mutation-domain.js';
export * from '../import/import-sources.js';
export * from '../import/recipes.js';
export * from '../import/column-mapper.js';
export type * from '../validator/types.js';
export { ruleStatus } from '../validator/types.js';
export type * from '../protocol/messages.js';
export type { StandardsReport } from '../dhf/standards-report.js';
export { layersWithRules, standardsWithRules, rulesSelectedBy } from '../model/methodology-resolver.js';
export type { ClauseFact } from '../validator/rule-clauses.js';
export type { ConditionSpec } from '../server/rule-writer.js';
export type { MethodologyDescriptor } from '../model/methodology-loader.js';
export type { OntologyPackageInfo } from '../model/ontology-loader.js';

// LLM types only. These modules reach for node:fs and fetch, but `export type`
// is erased at compile time, so nothing Node-only reaches the bundle.
export type { ChatMessage, ToolCall, LLMProviderName } from '../llm/llm-provider.js';
export type {
    ProposedChange,
    ProposedElementCreate,
    ProposedElementUpdate,
    ProposedRelationshipCreate,
    ProposedRelationshipDelete,
} from '../llm/chat-engine.js';
export type { LlmSettingsStatus, LlmSettingsOrigin } from '../llm/llm-settings.js';
export type { QueuedProposal } from '../llm/proposal-queue.js';
export type { AiClientCheck, AiClientId, AiClientStatus } from '../mcp/clients.js';
export type { UserToolchainStatus, UserSettingReport } from '../toolchain/user-settings-status.js';

// A diagram referenced from a document: read, checked, resolved and described the same way everywhere.
export * from '../dhf/diagram-embed.js';

// The Word document built from a DHF document (a real .docx; the `docx` package runs in a browser).
export { docxToBlob, buildDocxDocument, fitToPage, WORD_TEXT_WIDTH_PX } from '../dhf/exporters/docx-document.js';
export type {
    DhfDocument, DhfBlock, DhfDocumentSection, DhfFrontmatter, DhfInline, DhfImage, DhfLogoImage, DhfCell, DhfRow,
} from '../dhf/document-ir.js';
export * from '../model/variant-overlay.js';

export { functionalStructure, functionTrees, treeMembers } from '../model/functional-structure.js';
export { functionalScope, functionalScopes, functionalDisplayIds } from '../model/functional-scope.js';
export { completenessPercent, healthNumbers, healthTrend, idsInWorkspace, validationForWorkspace, workspaceElementIds, type HealthHistory, type HealthNumbers, type HealthPoint, type HealthTrend } from '../model/model-health.js';

export { canonicalFunctionId, exchangeItem, exchangeItemDefinitions, functionalCatalog, functionalFlowFunctions, functionalFlowsInScope, functionalFlowSteps, functionalLinks, itemDefinitionId, realizingFunctions, type FunctionalLink, type FunctionalStep, type FunctionalWriteContext, type FunctionalStepInput, type StepPasses } from '../model/functional-work.js';
export { operationalCatalog, operationalChildren, operationalConforms, operationalTree, operationalWorkLevel, includedUseCases, workflowCases, wouldIncludeCycle } from '../model/operational-work.js';
export type { OperationalTree, OperationalTreeKinds, OperationalWriteContext, OperationalWorkLevel } from '../model/operational-work.js';
export { groupUseCases, useCaseListView } from '../model/use-case-view.js';
export type { UseCaseEntry, UseCaseFolder, UseCaseGroup, UseCaseListRow } from '../model/use-case-view.js';
export { enumLiteralOf, enumLiteralValue, kindAttributes, type OfferedAttribute } from '../model/kind-attributes.js';
export { textualName } from '../stage2/sysml-names.js';
