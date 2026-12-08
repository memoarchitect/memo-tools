import type { OperationalWriteContext } from '../model/operational-work.js';
import type { FunctionalWriteContext } from '../model/functional-work.js';
// ─── WebSocket Protocol Messages ──────────────────────────────────────────────
//
// Shared types for the CLI dev server ↔ Web app WebSocket protocol.
// ─────────────────────────────────────────────────────────────────────────────

import type { MemoModelDTO } from '../model/semantic.js';
import type { ValidationResult, CompletenessReport } from '../validator/types.js';
import type { OntologyPackageInfo } from '../model/ontology-loader.js';
import type { MethodologyDescriptor } from '../model/methodology-loader.js';
import type { EffectiveRule, RuleResolutionDiagnostic } from '../model/methodology-resolver.js';
import type {
    RelationshipCreateRequest,
    RelationshipDeleteRequest,
    RelationshipUpdateRequest,
    RelationshipDiagnostic,
} from '../model/relationship-legality.js';
import type { ChatMessage } from '../llm/llm-provider.js';
import type { ProposedChange } from '../llm/chat-engine.js';
import type { QueuedProposal } from '../llm/proposal-queue.js';
import type { AiClientCheck, AiClientId, AiClientStatus } from '../mcp/clients.js';
import type { LlmSettingsStatus, LLMProviderName } from '../llm/llm-settings.js';
import type { UserToolchainStatus } from '../toolchain/user-settings-status.js';
import type { ClauseFact } from '../validator/rule-clauses.js';
import type { ConditionSpec } from '../server/rule-writer.js';

/**
 * Transport ordering for one live project workspace. This intentionally sits
 * beside the protocol rather than in the semantic DTO: restarts make a new
 * session, while a client applies an incremental publication only when its
 * `baseRevision` is the revision it already holds.
 */
export interface WorkspaceRevision {
    workspaceSessionId: string;
    revision: number;
    baseRevision: number | null;
    sourceGraphHash: string;
    reusableRegistryHash: string;
    projectRegistryHash: string;
    changedSourceIds: string[];
    modelDelta?: ModelDelta;
    snapshot?: boolean;
}

/** Incremental semantic-model changes between adjacent workspace revisions. */
export interface ModelDelta {
    upsertElements: Record<string, MemoModelDTO['elements'][string]>;
    removeElementIds: string[];
    /** Non-element collections/metadata are replaced atomically. */
    patch: Omit<MemoModelDTO, 'elements'>;
}

interface WorkspacePublication {
    revision?: WorkspaceRevision;
}

// ─── Server → Client ────────────────────────────────────────────────────────

export type ServerMessage =
    | UserPreferencesMessage
    | ModelUpdateMessage
    | ValidationUpdateMessage
    | CompletenessUpdateMessage
    | ErrorMessage
    | ImportResultMessage
    | SourceImportResultMessage
    | SuspectReviewResultMessage
    | DiagramParseResultMessage
    | DiagramSourceResultMessage
    | ElementSourceResultMessage
    | OntologyPackagesMessage
    | MethodologyUpdateMessage
    | RulesUpdateMessage
    | DiagramLayoutSavedMessage
    | DiagramLayoutMessage
    | OntologyInstallResultMessage
    | OntologyRemoveResultMessage
    | LlmStatusMessage
    | LlmAskResultMessage
    | LlmChatResultMessage
    | LlmApplyResultMessage
    | AiProposalsMessage
    | LlmChatDeltaMessage
    | AiProposalsResultMessage
    | AiClientsMessage
    | AiClientsCheckResultMessage
    | LlmSettingsMessage
    | LlmSettingsSaveResultMessage
    | ToolchainSettingsMessage
    | ToolchainSettingsSaveResultMessage
    | LlmGenerateResultMessage
    | LlmDraftResultMessage
    | LlmSuggestResultMessage
    | RestartRequiredMessage
    | EditConflictMessage
    | DhfDocsMessage
    | DhfSettingsMessage
    | DhfTemplatesResultMessage
    | DhfTemplateContentMessage
    | DhfTemplateSaveResultMessage
    | DhfAssetSaveResultMessage
    | DashboardsMessage
    | DashboardResultMessage
    | RelationshipCreateResultMessage
    | RelationshipDeleteResultMessage
    | RelationshipUpdateResultMessage
    | ElementDeleteResultMessage
    | ElementMutationResultMessage
    | PackageMutationResultMessage
    | DiagramResultMessage
    | QueryResultMessage
    | MethodologySourceResultMessage
    | RulePolicyWriteResultMessage
    | RulePreviewResultMessage
    | RuleCreateResultMessage
    | ScreenCaptureUploadResultMessage
    | SourceCoherenceMessage
    | SourceChangedMessage
    | PinnedInfoMessage
    | VersionsUpdateMessage
    | VersionReadyMessage
    | VersionErrorMessage
    | ReleaseDiffResultMessage
    | DefinitionHistoryResultMessage
    | ReleaseCreateResultMessage
    | DeviceDhfResultMessage
    | GuideResultMessage
    | ImpactResultMessage;

/**
 * What a read-only server says about itself when a client connects: a pinned release or ref, or a
 * plain read-only view. Sent to each client, never recorded as state.
 */
export interface PinnedInfo {
    kind: 'release' | 'ref' | 'read-only';
    /** What the person chose: the record, or the ref. */
    label: string;
    /** The commits the model was built from, the version's first. */
    commits?: { name: string; commit: string }[];
    /** True for an unreleased ref (a tag, a branch): content can change with every commit. */
    notARelease?: boolean;
    /** Where the working model is served, for the way back. */
    workingUrl?: string;
    /**
     * The workspace to open on (a system definition's element id): a release of one system shows that
     * system, as T2's closure draws it, and not the whole model of the commit.
     */
    workspace?: string;
    /**
     * Packages whose version in this commit's lock differs from the one this server resolves: the model is built with
     * today's ontology, not the one the commit was made with, so rules and kinds may differ from then.
     */
    ontologyDrift?: { name: string; locked: string; used: string }[];
}

export interface PinnedInfoMessage {
    type: 'pinned:info';
    payload: PinnedInfo;
}

/** The unreleased refs a Version selector offers; the releases come from the model itself. */
export interface VersionsUpdateMessage {
    type: 'versions:update';
    payload: { refs: { name: string; kind: 'tag' | 'branch'; commit: string; label: string }[] };
}

/** The answer to `release:create`: the file written and the commit the record pins, or why not. */
export interface ReleaseCreateResultMessage {
    type: 'release:create:result';
    payload: { requestId?: string; success: boolean; filePath?: string; name?: string; modelCommit?: string; error?: string };
}

/** Where the model stands against its method (`guide:evaluate`): each step done, open or waiting on another team, and the next. */
export interface GuideResultMessage {
    type: 'guide:result';
    payload: import('../methodology/guide-service.js').GuideResult & { requestId?: string };
}

/** What the working tree's change reaches (`impact:compute`), or why it could not be computed. */
export interface ImpactResultMessage {
    type: 'impact:result';
    payload: { requestId?: string; error?: string; report?: import('../model/impact.js').ImpactReport };
}

/** The design history of one regulated device was generated, or why not. */
export interface DeviceDhfResultMessage {
    type: 'dhf:device:result';
    payload: {
        requestId?: string;
        success: boolean;
        error?: string;
        outputDir?: string;
        device?: { name: string; jurisdiction: string; submissionId?: string };
        releases?: { record: string; commit: string; workspace?: string; excludedVariants: string[]; documents: { id: string; title: string; group: string; path: string; warnings: number }[] }[];
        riskDocuments?: number;
        notes?: string[];
    };
}

/** One definition across the releases, newest first, as `definition:history` answers it. */
export interface DefinitionHistoryResultMessage {
    type: 'definition:history:result';
    payload: { requestId?: string; error?: string; versions?: import('../model/definition-history.js').DefinitionVersion[] };
}

/** What changed between two releases, as `release:diff` answers it. */
export interface ReleaseDiffResultMessage {
    type: 'release:diff:result';
    payload: {
        requestId?: string;
        error?: string;
        /** The older side and the newer side: the record, its item, and the commit. */
        before?: { label: string; commit: string };
        after?: { label: string; commit: string };
        /** True when `before` was found as the previous release of `after`, not named. */
        previous?: boolean;
        diff?: import('../model/model-diff.js').ModelDiffSummary;
    };
}

/** A pinned view is running at this address; the client goes there. */
export interface VersionReadyMessage {
    type: 'version:ready';
    payload: { requestId?: string; url: string; info: PinnedInfo };
}

/** A version could not be opened, with the reason (an ordering error, an unpinned folder, drift). */
export interface VersionErrorMessage {
    type: 'version:error';
    payload: { requestId?: string; error: string };
}

export interface ModelUpdateMessage extends WorkspacePublication {
    type: 'model:update';
    payload: MemoModelDTO;
}

export interface ValidationUpdateMessage extends WorkspacePublication {
    type: 'validation:update';
    payload: ValidationResult;
}

export interface CompletenessUpdateMessage extends WorkspacePublication {
    type: 'completeness:update';
    payload: CompletenessReport;
}

export interface ErrorMessage {
    type: 'error';
    payload: { message: string };
}

/** Server sends ontology package metadata when client connects or memo.package.yaml changes */
export interface OntologyPackagesMessage {
    type: 'ontology:packages';
    payload: { packages: OntologyPackageInfo[] };
}

/**
 * Server → Client: which source files changed on disk, sent with the rebuild
 * they caused.
 *
 * `model:update` says what the model is now; this says what moved. A surface
 * showing a file — the SysML editor, a view, an element — needs the second to
 * know whether it is looking at stale content, since the model DTO alone
 * cannot distinguish "your file changed" from "some other file changed".
 */
export interface SourceChangedMessage {
    type: 'source:changed';
    payload: {
        /** Project-relative paths that changed, added, or were removed. */
        files: string[];
        /** Model revision produced by the rebuild these changes triggered. */
        revision: number;
        /** Wall-clock time of the rebuild, for "updated 2s ago" affordances. */
        at: number;
        /** Accepted server writes observed in this watcher batch, file → transaction ID. */
        serverTransactions?: Record<string, string>;
    };
}

/**
 * Server sends the effective rule set: which rules are active, at what
 * severity, and under whose authority.
 *
 * Section 10.4 makes this governance data, not enforcement evidence. It says
 * what the effective SET is and how it got that way; whether a rule's predicate
 * fires is the separate question section 4.1 answers with Option P.
 */
export interface RulesUpdateMessage {
    type: 'rules:update';
    payload: {
        rules: EffectiveRule[];
        diagnostics: RuleResolutionDiagnostic[];
        /** Every clause of every standard the model carries, for naming and choosing what a rule enforces. */
        clauses?: ClauseFact[];
        /** The project's own `.sysml` files, project-relative: where a rule of the user's may be written. */
        projectFiles?: string[];
        /** The kinds the rules refuse at each end of a relation, for an authoring surface to leave out. */
        relationshipEndScopes?: import('../model/relationship-legality.js').RelationshipEndScopes;
    };
}

/** Server's answer to a RulePolicy write. */
export interface RulePolicyWriteResultMessage {
    type: 'rule:policy:write:result';
    payload: {
        requestId: string;
        success: boolean;
        /** Refusal code from `checkRulePolicy`, when the decision was rejected. */
        code?: string;
        error?: string;
        revision?: string;
        transactionId?: string;
        conflict?: boolean;
    };
}

/**
 * Client asks the server to write a RulePolicy into methodology source.
 *
 * The editor never composes SysML text itself. It names the rule and the
 * decision; Tools renders the `RulePolicy` and writes it through the same
 * precondition-checked path as every other mutation, so a rule tailored from
 * the browser is subject to the same conflict rules as one typed in a text editor.
 */
export interface RulePolicyWriteMessage {
    type: 'rule:policy:write';
    payload: {
        requestId: string;
        /** What the policy governs: exactly one of a rule's `constraint def` name, a standard's qualified name, or a layer namespace. */
        targetRuleType?: string;
        targetStandard?: string;
        targetCategory?: string;
        disposition: 'enabled' | 'disabled' | 'replaced';
        severityOverride?: 'error' | 'warning' | 'info';
        replacementRuleType?: string;
        rationaleText: string;
        authority?: string;
        approvalReference?: string;
        /** Methodology source file to write into. */
        sourceFile: string;
        baseRevision: string;
    };
}

/** What a rule of the user's is, as the form states it. The server turns the condition into the expression. */
export interface RuleFormPayload {
    requestId: string;
    id: string;
    typeName: string;
    appliesTo: string;
    condition: ConditionSpec;
    severity: 'error' | 'warning' | 'info';
    rationaleText: string;
    tailoring?: 'assurance' | 'methodology';
    /** The rule's normative strength (a standard's shall, should, may); written as `attribute obligation`. */
    obligation?: 'required' | 'recommended' | 'bestPractice';
    /** Qualified names of the clauses the rule enforces; each is written as a typed `#EnforcesClause dependency`. */
    enforces?: string[];
    /** Project-relative file the rule is written into. */
    file: string;
}

/** Client asks what a rule would flag in the model as it stands. Writes nothing. */
export interface RulePreviewMessage {
    type: 'rule:preview';
    payload: RuleFormPayload;
}

export interface RulePreviewResultMessage {
    type: 'rule:preview:result';
    payload: {
        requestId: string;
        success: boolean;
        code?: string;
        error?: string;
        predicateExpression?: string;
        /** The target file's revision when previewed; send it back with `rule:create`. */
        baseRevision?: string;
        subjects?: number;
        flagged?: { elementId: string; elementKind: string; elementName: string }[];
    };
}

/**
 * Client asks the server to write a rule of the user's. The form names the
 * rule; Tools renders the `constraint def`, checks it, and writes it through
 * the compile-before-commit path, so the browser never composes model source.
 */
export interface RuleCreateMessage {
    type: 'rule:create';
    payload: RuleFormPayload & { baseRevision: string };
}

export interface RuleCreateResultMessage {
    type: 'rule:create:result';
    payload: {
        requestId: string;
        success: boolean;
        code?: string;
        error?: string;
        revision?: string;
        transactionId?: string;
        conflict?: boolean;
    };
}

/** Server sends parsed methodology data — Phase B (data-only, no UI yet) */
export interface MethodologyUpdateMessage {
    type: 'methodology:update';
    payload: MethodologyDescriptor;
}

export interface MethodologySourceRequestMessage {
    type: 'methodology:source:request';
    payload: { requestId: string; sourceFile: string };
}

export interface MethodologySourceSaveMessage {
    type: 'methodology:source:save';
    payload: { requestId: string; sourceFile: string; text: string; baseRevision: string };
}

export interface MethodologySourceResultMessage {
    type: 'methodology:source:result';
    payload: {
        requestId: string;
        sourceFile: string;
        operation: 'load' | 'save';
        success: boolean;
        text?: string;
        revision?: string;
        transactionId?: string;
        conflict?: boolean;
        error?: string;
    };
}

// ─── Client → Server ────────────────────────────────────────────────────────

export type ClientMessage =
    | UserPreferencesSaveMessage
    | ProjectPreferencesSaveMessage
    | RequestRefreshMessage
    | ElementUpdateMessage
    | ElementCreateMessage
    | ElementDeleteMessage
    | RelationshipCreateMessage
    | RelationshipDeleteMessage
    | RelationshipUpdateMessage
    | ScreenCaptureUploadMessage
    | CsvImportMessage
    | SourceImportMessage
    | SuspectReviewMessage
    | DiagramCreateMessage
    | QueryRunMessage
    | DiagramUpdateMessage
    | DiagramDeleteMessage
    | DiagramParseMessage
    | DiagramSourceRequestMessage
    | DiagramSourceSaveMessage
    | MethodologySourceRequestMessage
    | MethodologySourceSaveMessage
    | RulePolicyWriteMessage
    | RulePreviewMessage
    | RuleCreateMessage
    | OntologySaveSelectionMessage
    | OntologyInstallMessage
    | OntologyRemoveMessage
    | DiagramLayoutUpdateMessage
    | LlmAskMessage
    | LlmChatMessage
    | LlmApplyMessage
    | AiProposalsApplyMessage
    | AiProposalsDiscardMessage
    | AiClientsSetMessage
    | AiClientsCheckMessage
    | LlmSettingsSaveMessage
    | ToolchainSettingsSaveMessage
    | LlmGenerateMessage
    | LlmDraftMessage
    | LlmSuggestMessage
    | DhfDocsLoadMessage
    | DhfDocSaveMessage
    | DhfDocDeleteMessage
    | DhfSettingsSaveMessage
    | DhfTemplatesListMessage
    | DhfTemplateReadMessage
    | DhfTemplateSaveMessage
    | DhfAssetSaveMessage
    | DashboardSaveMessage
    | DashboardDeleteMessage
    | DashboardMoveMessage;

export interface RequestRefreshMessage {
    type: 'request:refresh';
}

/** Preconditions carried by a browser mutation before Tools writes SysML. */
export interface ModelMutationPrecondition {
    workspaceSessionId: string;
    baseRevision: number;
    sourceFile: string;
    expectedSourceHash: string;
    targetElementIds: string[];
}

/** Client requests the server to persist ontology selection to memo.package.yaml */
export interface OntologySaveSelectionMessage {
    type: 'ontology:save-selection';
    payload: { selected: string[] };
}

/** Client requests installing an ontology from git URL, npm package, or local path */
export interface OntologyInstallMessage {
    type: 'ontology:install';
    payload: { source: string };
}

/** Server responds to ontology:install with success/failure */
export interface OntologyInstallResultMessage {
    type: 'ontology:install:result';
    payload: { success: boolean; packageName?: string; error?: string };
}

/** Client requests removing an installed ontology package */
export interface OntologyRemoveMessage {
    type: 'ontology:remove';
    payload: { packageName: string };
}

/** Server responds to ontology:remove with success/failure */
export interface OntologyRemoveResultMessage {
    type: 'ontology:remove:result';
    payload: { success: boolean; packageName: string; error?: string };
}

/** Client requests an element field update (2-way sync) */
export interface ElementUpdateMessage {
    type: 'element:update';
    payload: {
        requestId: string;
        id: string;
        elementId: string;
        doc?: string;
        attributes?: Record<string, string>;
        precondition: ModelMutationPrecondition;
        /** Answer with what the write would be (`WritePreview`) and write nothing. */
        preview?: boolean;
    };
}

/** Client requests a new element creation in SysML */
export interface ElementCreateMessage {
    type: 'element:create';
    payload: {
        requestId: string;
        id: string;
        name: string;
        kind: string;
        construct: string;
        /** Server-owned native functional structure creation; id is empty until compilation. */
        functionContext?: FunctionalWriteContext;
        operationalContext?: OperationalWriteContext;
        attributes?: Record<string, string>;
        precondition: ModelMutationPrecondition;
        /** Answer with what the write would be (`WritePreview`) and write nothing. */
        preview?: boolean;
    };
}

/**
 * What a previewed write would do (a request sent with `preview: true`): each file it would change, as a unified diff,
 * and whether the selected compiler accepted the text. Nothing was written. A refusal's reason is the result's `error`.
 */
export interface WritePreview {
    files: { file: string; diff: string }[];
    accepted: boolean;
}

export interface ElementMutationResultMessage {
    type: 'element:mutation:result';
    payload: {
        requestId: string;
        elementId: string;
        success: boolean;
        transactionId?: string;
        conflict?: boolean;
        sourceFile?: string;
        expectedSourceHash?: string;
        currentSourceHash?: string;
        rejectedDraft?: unknown;
        error?: string;
        /**
         * The write was addressed to an IR identity the current revision does
         * not have (§6.2). Reported separately from a source-hash conflict
         * because the remedy is the same but the cause is not: the file may be
         * untouched and the *address* out of date.
         */
        stale?: boolean;
        /** Present when the request asked for a preview. */
        preview?: WritePreview;
        /** IR identity of the written declaration, for the client's next edit. */
        irIdentity?: string;
        /** Advisory notes about a write that succeeded — see ElementWriteWarning. */
        warnings?: Array<{ code: string; message: string }>;
    };
}

/**
 * Result of a containment edit: creating, renaming or removing a package, or
 * moving an element into one.
 *
 * One message type for all four because they answer the same question — what
 * does the model contain now — and a client that acts on containment reacts to
 * them identically.
 */
export interface PackageMutationResultMessage {
    type: 'package:mutation:result';
    payload: {
        requestId: string;
        success: boolean;
        /** Project-relative files the operation wrote. */
        filePaths?: string[];
        /** Qualified name the operation produced or acted on. */
        qualifiedName?: string;
        error?: string;
        /** The move was addressed to an IR identity the revision does not have. */
        stale?: boolean;
        /** Advisory notes about a write that succeeded — see PACKAGE_EDIT_IS_TEXT_ONLY. */
        warnings?: Array<{ code: string; message: string }>;
    };
}

/** A scoped project-source conflict; other files remain editable. */
export interface EditConflictMessage {
    type: 'app:edit-conflict';
    payload: {
        /**
         * Why the edit was refused.
         *
         * `source-changed` — the file moved under the edit. `stale-identity` —
         * the file may be untouched and the *address* out of date (§6.2). The
         * remedy is the same reload, but telling the user the file changed when
         * it did not is a false explanation, so the two are named apart.
         */
        reason?: 'source-changed' | 'stale-identity';
        /** The server's own account of the refusal, when it has one. */
        detail?: string;
        sourceFile: string;
        targetElementIds: string[];
        baseRevision: number | string;
        currentRevision: number | string;
        expectedSourceHash: string;
        currentSourceHash: string;
        rejectedCommandId: string;
        rejectedDraft: unknown;
    };
}

/** Client requests deletion of one project-owned element and its relationships. */
export interface ElementDeleteMessage {
    type: 'element:delete';
    payload: { requestId: string; elementId: string; precondition: ModelMutationPrecondition };
}

/** Server confirms that the element and connected relationships were removed. */
export interface ElementDeleteResultMessage {
    type: 'element:delete:result';
    payload: {
        requestId: string;
        elementId: string;
        success: boolean;
        sourceFiles?: string[];
        removedRelationshipIds?: string[];
        error?: string;
    };
}

/** Persist a screen-capture image inside the model repository. */
export interface ScreenCaptureUploadMessage {
    type: 'screen-capture:upload';
    payload: {
        requestId: string;
        /** Geometry view name; used as the asset directory name. */
        viewName: string;
        fileName: string;
        /** Base64 payload without a data-URL prefix. */
        base64: string;
        mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
    };
}

/** Result of persisting a screen-capture image. */
export interface ScreenCaptureUploadResultMessage {
    type: 'screen-capture:upload:result';
    payload: {
        requestId: string;
        success: boolean;
        /** Project-relative URI suitable for ScreenCapture.imageUri. */
        imageUri?: string;
        imageHash?: string;
        error?: string;
    };
}

/**
 * Client requests a new model relationship between two elements.
 *
 * This is a request/response exchange, not fire-and-forget: the server
 * revalidates the request against the ontology before writing, and answers with
 * relationship:create:result. The client shows a pending row until then.
 */
export interface RelationshipCreateMessage {
    type: 'relationship:create';
    payload: RelationshipCreateRequest & { precondition: ModelMutationPrecondition };
}

/** Server response to relationship:create */
export interface RelationshipCreateResultMessage {
    type: 'relationship:create:result';
    payload: {
        requestId: string;
        success: boolean;
        /**
         * Stable ID of the created connection usage.
         *
         * Absent when the relationship was written in a SysML production that
         * takes no declared name — a succession or a flow. See `notation`.
         */
        relationshipId?: string;
        /** SysML production the relationship was written in. */
        notation?: string;
        /** The exact declaration text inserted. */
        declaration?: string;
        /** Normalized camelCase relationship type */
        type?: string;
        sourceId?: string;
        targetId?: string;
        /** Project-relative .sysml file the relationship was written to */
        sourceFile?: string;
        /** Present when the request asked for a preview: what would be written, nothing was. */
        preview?: WritePreview;
        /** Actionable diagnostics (REL-xxx) — populated on failure */
        diagnostics?: RelationshipDiagnostic[];
        error?: string;
    };
}

/** Client requests deletion of one relationship usage */
export interface RelationshipDeleteMessage {
    type: 'relationship:delete';
    payload: RelationshipDeleteRequest & { precondition: ModelMutationPrecondition };
}

/** Server response to relationship:delete */
export interface RelationshipDeleteResultMessage {
    type: 'relationship:delete:result';
    payload: {
        requestId: string;
        success: boolean;
        relationshipId: string;
        /** File the usage was removed from */
        sourceFile?: string;
        /** The exact declaration removed, so the client can offer undo */
        removedDeclaration?: string;
        diagnostics?: RelationshipDiagnostic[];
        error?: string;
    };
}

/** Client requests an atomic endpoint change for one relationship usage. */
export interface RelationshipUpdateMessage {
    type: 'relationship:update';
    payload: RelationshipUpdateRequest & { precondition: ModelMutationPrecondition };
}

/** Server response to relationship:update. */
export interface RelationshipUpdateResultMessage {
    type: 'relationship:update:result';
    payload: {
        requestId: string;
        success: boolean;
        relationshipId: string;
        sourceId?: string;
        targetId?: string;
        sourceFile?: string;
        diagnostics?: RelationshipDiagnostic[];
        error?: string;
    };
}

/** Client sends CSV data for bulk import of elements and/or relationships */
export interface CsvImportMessage {
    type: 'csv:import';
    payload: {
        /** CSV text for elements (optional — can import only relationships) */
        elementsCsv?: string;
        /** CSV text for relationships (optional — can import only elements) */
        relationshipsCsv?: string;
        /** Target package name for generated SysML file */
        packageName?: string;
        /** Target .sysml file path (relative to project root) */
        targetFile?: string;
    };
}

/** Client creates a new user diagram under a viewpoint */
export interface DiagramCreateMessage {
    type: 'diagram:create';
    payload: {
        /**
         * Optional: Architect generates no ids. The element's identifier is the
         * declaration's qualified name; an id is written only when one is given.
         */
        id?: string;
        name: string;
        diagramType: string;
        viewKind?: string;
        viewpointId: string;
        description?: string;
        properties?: Record<string, string>;
        elementIds?: string[];
        /**
         * A matrix view names the package it is declared in, the `view def` it is
         * typed by, and what it declares. The writer puts the declaration in a
         * file that declares the package; without `package` it learns a home from
         * the project's other views.
         */
        package?: string;
        viewDefinition?: string;
        matrix?: import('../model/semantic.js').MatrixDefinitionDTO;
        /** Answered by a `diagram:result` carrying the same id. */
        requestId?: string;
        /**
         * The query a view selects BY, rather than the ids it happens to
         * contain. A traceability matrix is defined by the kinds on its axes
         * and the relations it draws between them, so freezing the ids it
         * showed at creation would make it stale the moment the model grew.
         */
        elementKinds?: string[];
        relationshipTypes?: string[];
    };
}

/** Client updates an existing diagram's metadata */
export interface DiagramUpdateMessage {
    type: 'diagram:update';
    payload: {
        id: string;
        name?: string;
        description?: string;
        properties?: Record<string, string>;
        elementIds?: string[];
        relationshipTypes?: string[];
        /** A matrix view: its new definition, replacing the one it declares. */
        matrix?: import('../model/semantic.js').MatrixDefinitionDTO;
        requestId?: string;
    };
}

/** What happened to a view the client asked to create or change. */
export interface DiagramResultMessage {
    type: 'diagram:result';
    payload: {
        requestId?: string;
        success: boolean;
        error?: string;
        /** The new view's qualified name, which is its element id once the model recompiles. */
        qualifiedName?: string;
        filePath?: string;
    };
}

/** Client asks which elements a memo-query selects, to size an axis before drawing it. */
export interface QueryRunMessage {
    type: 'query:run';
    payload: {
        requestId: string;
        query: string;
        /** Return the ids only when no more than this many match. */
        idLimit?: number;
        previewLimit?: number;
        workspace?: string;
    };
}

/** The elements a query selects: the count, a preview, and the ids when they fit. */
export interface QueryResultMessage {
    type: 'query:result';
    payload: { requestId?: string } & import('../model/semantic.js').AxisQueryResult;
}

/** Client deletes a user-created diagram */
export interface DiagramDeleteMessage {
    type: 'diagram:delete';
    payload: { id: string };
}

/** Client requests server-side SysML parse to extract element IDs */
export interface DiagramParseMessage {
    type: 'diagram:parse';
    payload: {
        diagramId: string;
        text: string;
    };
}

/** Server responds with parsed element IDs (or errors) */
export interface DiagramParseResultMessage {
    type: 'diagram:parse:result';
    payload: {
        diagramId: string;
        elementIds: string[];
        errors: string[];
    };
}

/** Client requests the exact SysML file backing a source-derived diagram. */
export interface DiagramSourceRequestMessage {
    type: 'diagram:source:request';
    payload: {
        requestId: string;
        diagramId: string;
    };
}

/** Client saves the exact SysML file backing a source-derived diagram. */
export interface DiagramSourceSaveMessage {
    type: 'diagram:source:save';
    payload: {
        requestId: string;
        diagramId: string;
        text: string;
        /**
         * Revision the edit was based on, from the load (or last save) that
         * produced the buffer. The server refuses the write when the file has
         * moved on since, so a stale editor cannot silently discard work that
         * arrived from another editor, another client, or the relationship
         * writer. There is no unconditional overwrite route.
         */
        baseRevision: string;
    };
}

/** Server response for loading or saving a diagram's SysML source file. */
/**
 * The element page's SysML tab: `element:source:request` { id } reads the element's declaration;
 * `element:source:save` { id, text, revision, preview? } replaces it, checked by the selected compiler.
 */
export interface ElementSourceResultMessage {
    type: 'element:source:result';
    payload: {
        requestId: string;
        id: string;
        operation: 'load' | 'save';
        success: boolean;
        error?: string;
        conflict?: boolean;
        /** On load: the declaration, its file and lines, whether it may be edited, and the file revision to quote. */
        file?: string;
        text?: string;
        startLine?: number;
        endLine?: number;
        writable?: boolean;
        revision?: string;
        /** Set when `text` is the whole file of a read-only dependency, whose declaration is not located. */
        wholeFile?: boolean;
        /** On a previewed save. */
        preview?: WritePreview;
        transactionId?: string;
    };
}

export interface DiagramSourceResultMessage {
    type: 'diagram:source:result';
    payload: {
        requestId: string;
        diagramId: string;
        operation: 'load' | 'save';
        success: boolean;
        sourceFile?: string;
        text?: string;
        error?: string;
        /** Content revision of the file as it now stands on disk. */
        revision?: string;
        transactionId?: string;
        /**
         * Set when a save was refused because the file changed underneath the
         * edit. `text` and `revision` carry the current on-disk state so the
         * client can show the conflict rather than guess.
         */
        conflict?: boolean;
        /**
         * Parse errors in the text that was written. The save still succeeds —
         * saving work in progress is legitimate — but the editor can surface
         * them immediately instead of waiting for the rebuild.
         */
        parseErrors?: string[];
    };
}

// ─── Sidecar Layout ─────────────────────────────────────────────────────────

/** Per-node visual override stored in the view's `@MemoLayoutNode` statements. */
export interface DiagramNodeLayout {
    /**
     * Position, in the coordinate frame named by `parent`.
     *
     * A nested node's position is local to its parent — React Flow's own
     * convention — and a top-level node's is board coordinates. The two are
     * different frames, so a stored pair means nothing without knowing which
     * one it was written in. When a node that used to sit on the board becomes
     * nested (or stops being nested), the saved numbers are silently
     * reinterpreted in the new frame and the node jumps.
     *
     * `parent` records the frame so a reader can rebase instead of guessing.
     * That is the whole fix: layout stays pure presentation and survives a
     * change in model nesting, which is not a presentation change at all.
     */
    x: number;
    y: number;
    /**
     * The node this position was saved relative to; absent means board
     * coordinates. Written since layout v2. Absent in a v1 sidecar, which is
     * why loading must treat "no parent recorded" as "unknown frame" and leave
     * the position alone rather than assume the board.
     */
    parent?: string | null;
    width?: number;
    height?: number;
    color?: string;
    /** Border colour override. Omitted means the notation's automatic colour. */
    borderColor?: string;
    /** Label colour override. Omitted means the notation's automatic colour. */
    textColor?: string;
    /** Label size in px. Omitted means the notation's automatic size. */
    fontSize?: number;
    /** Label weight. Omitted means the notation's automatic weight. */
    fontWeight?: number;
    /** Horizontal label alignment. Omitted means the notation's automatic alignment. */
    textAlign?: 'left' | 'center' | 'right';
    /** Vertical label alignment. Omitted means the notation's automatic alignment. */
    verticalAlign?: 'top' | 'middle' | 'bottom';
    /** Which way the label runs. Omitted means horizontal. */
    textOrientation?: TextOrientation;
    /** Fill opacity 0..1, for dimming context around the parts under review. */
    opacity?: number;
    /** Per-diagram boundary-port positions, relative to the owning node. */
    ports?: Record<string, DiagramPortLayout>;
}

/** Which way a label's text runs: across, or turned a quarter to read bottom to top. */
export type TextOrientation = 'horizontal' | 'vertical';

/** How a label is drawn. Each field omitted means the notation's automatic choice. */
export interface DiagramLabelStyle {
    textColor?: string;
    fontSize?: number;
    fontWeight?: number;
    textOrientation?: TextOrientation;
}

/** Per-diagram boundary-port position, relative to the owning node, and how its name is drawn. */
export interface DiagramPortLayout extends DiagramLabelStyle {
    x: number;
    y: number;
    side?: 'top' | 'bottom' | 'left' | 'right';
    size?: number;
    alongOffset?: number;
    faceOuter?: boolean;
}

/** Per-edge visual override; the label style is the connector label's. */
export interface DiagramEdgeLayout extends DiagramLabelStyle {
    color?: string;
    strokeWidth?: number;
    labelVisible?: boolean;
    style?: 'solid' | 'dashed' | 'dotted';
    /** User-adjusted orthogonal route points in canvas coordinates. */
    points?: Array<{ x: number; y: number }>;
    /** Endpoint identity captured with a manual route. A changed attachment
     * invalidates the bends and returns the edge to automatic routing. */
    source?: string;
    target?: string;
    sourcePortId?: string;
    targetPortId?: string;
    /** `edgeAttachment` of the four ids above, which a layout file keeps instead of the ids. */
    attachment?: string;
    /**
     * Where each end lands on its box: a wall, and a fraction along it.
     *
     * `points` says where the wall WAS when the route was drawn. A landing
     * survives the box moving or resizing, because the coordinate is derived
     * from the box's current rect rather than stored. Both are kept: the
     * points draw the route today, the landing rebuilds it tomorrow.
     */
    manualLanding?: boolean;
    sourceSide?: 'top' | 'bottom' | 'left' | 'right';
    sourceT?: number;
    targetSide?: 'top' | 'bottom' | 'left' | 'right';
    targetT?: number;
    /** False when the router computed `points`, so the next routing may replace them. */
    manualRoute?: boolean;
    routingType?: string;
    routingOverride?: string;
    labelPoint?: { x: number; y: number };
    /** True once a person has placed the label: routing keeps `labelPoint` instead of recomputing it. */
    manualLabel?: boolean;
    /** Where each end leaves its box, relative to the box. */
    sourceOffset?: { x: number; y: number; side?: 'top' | 'bottom' | 'left' | 'right' };
    targetOffset?: { x: number; y: number; side?: 'top' | 'bottom' | 'left' | 'right' };
}

/** Presentation-only annotation stored with a diagram, never as a model fact. */
export interface DiagramAnnotation {
    kind: 'note' | 'text' | 'constraint';
    x: number;
    y: number;
    width?: number;
    height?: number;
    text: string;
    color?: string;
}

/** Full layout for one diagram, read from the layout statements of its view. */
export interface DiagramLayout {
    nodes: Record<string, DiagramNodeLayout>;
    edges: Record<string, DiagramEdgeLayout>;
    annotations?: Record<string, DiagramAnnotation>;
    canvas?: {
        zoom?: number;
        pan?: { x: number; y: number };
        grid?: number;
        snap?: boolean;
        /** False after the first user geometry override. */
        autoLayout?: boolean;
        /** Connector routing is independent of automatic node placement. */
        routingType?: 'manhattan' | 'orthogonal' | 'straight' | 'elbow' | 'rounded' | 'curved' | 'arc';
        routingMode?: 'automatic' | 'manual';
        /** Animate directional flow along connectors. */
        flowAnimation?: boolean;
        /** IBD display choices persist with the view rather than component state. */
        portDisplay?: 'all' | 'ports' | 'none';
        connectionDisplay?: 'summary' | 'all' | 'none';
        showPortText?: boolean;
        showConnectionText?: boolean;
        /**
         * Which wall each boundary port straddles, by port id. Unlike
         * `nodes[].ports`, this is a constraint rather than geometry: automatic
         * layout still places and orders the port, it just does so on the
         * declared wall. It therefore survives a layout reset, which clears
         * hand-authored positions but not the drawing's intent.
         */
        portWalls?: Record<string, 'top' | 'bottom' | 'left' | 'right'>;
        /** Model enum that classifies blocks for this view's legend. */
        legend?: {
            enum: string;
            /** Element attribute carrying one literal of `enum`. */
            attribute: string;
            /** Literal → author-chosen colour. No renderer palette is implied. */
            colors: Record<string, string>;
        };
    };
}

/** Server → Client: initial layout data for all diagrams that have sidecars */
export interface DiagramLayoutMessage {
    type: 'diagram:layout';
    payload: { layouts: Record<string, DiagramLayout> };
}

/** Server → sender: saveViewLayout completed (including a deliberate default removal).
 * This confirms a synchronous file operation, not fsync or multi-client arbitration.
 */
export interface DiagramLayoutSavedMessage {
    type: 'diagram:layout:saved';
    payload: { diagramId: string; requestId: string; error?: string };
}

/** Client → Server: save updated positions after user drags nodes */
export interface DiagramLayoutUpdateMessage {
    type: 'diagram:layout:update';
    payload: {
        requestId?: string;
        diagramId: string;
        layout: DiagramLayout;
    };
}

// ─── LLM Messages ────────────────────────────────────────────────────────────

/** Server → Client: whether an LLM provider is configured and available */
export interface LlmStatusMessage {
    type: 'llm:status';
    payload: { available: boolean; provider?: string; model?: string };
}

/** Client → Server: ask a natural language question about the model */
export interface LlmAskMessage {
    type: 'llm:ask';
    payload: { requestId: string; question: string };
}

/** Server → Client: answer to a model Q&A question */
export interface LlmAskResultMessage {
    type: 'llm:ask:result';
    payload: { requestId: string; answer?: string; error?: string };
}

/**
 * Client → Server: one turn of a multi-turn model conversation.
 *
 * `history` is the transcript returned by the previous turn, tool calls and
 * all — the server holds no per-conversation state.
 */
export interface LlmChatMessage {
    type: 'llm:chat';
    payload: {
        requestId: string;
        question: string;
        history?: ChatMessage[];
        /** Let the model stage edits. Read-only when absent or false. */
        allowEdits?: boolean;
    };
}

/** Server → Client: assistant reply plus any changes staged for approval */
export interface LlmChatResultMessage {
    type: 'llm:chat:result';
    payload: {
        requestId: string;
        answer?: string;
        proposedChanges?: ProposedChange[];
        /** Updated transcript to send back as `history` on the next turn. */
        messages?: ChatMessage[];
        truncated?: boolean;
        error?: string;
    };
}

/** Client → Server: apply the changes the user approved */
export interface LlmApplyMessage {
    type: 'llm:chat:apply';
    payload: { requestId: string; changes: ProposedChange[] };
}

/** Server → Client: per-change outcome of an apply */
export interface LlmApplyResultMessage {
    type: 'llm:chat:apply:result';
    payload: {
        requestId: string;
        applied?: string[];
        failed?: Array<{ id: string; error: string }>;
        error?: string;
    };
}

/** Server → Client: the assistant's answer text as the model writes it, before the turn's result. */
export interface LlmChatDeltaMessage {
    type: 'llm:chat:delta';
    payload: { requestId: string; text: string };
}

/** Server → Client: the proposals AI coding tools made over MCP, waiting for the engineer (`memo.ai-proposals.json`). */
export interface AiProposalsMessage {
    type: 'ai:proposals';
    payload: { proposals: QueuedProposal[] };
}

/** Client → Server: apply waiting proposals, through the path an approved chat proposal takes. */
export interface AiProposalsApplyMessage {
    type: 'ai:proposals:apply';
    payload: { requestId: string; ids: string[] };
}

/** Client → Server: drop waiting proposals without applying them. */
export interface AiProposalsDiscardMessage {
    type: 'ai:proposals:discard';
    payload: { requestId: string; ids: string[] };
}

/** Server → Client: what an apply or discard did. Applied and discarded proposals leave the queue. */
export interface AiProposalsResultMessage {
    type: 'ai:proposals:result';
    payload: {
        requestId: string;
        applied?: string[];
        failed?: Array<{ id: string; error: string }>;
        error?: string;
    };
}

/** Server → Client: which AI coding tools are connected to this model, and how. */
export interface AiClientsMessage {
    type: 'ai:clients';
    /** `projectRoot`: the model's folder on this machine, which a tool opens (VS Code, Cursor) or starts in (Claude Code). */
    payload: { clients: AiClientStatus[]; projectRoot?: string; error?: string };
}

/** Client → Server: connect or disconnect one AI coding tool, or change whether it may propose edits. */
export interface AiClientsSetMessage {
    type: 'ai:clients:set';
    payload: { requestId: string; id: AiClientId; connected: boolean; proposesEdits?: boolean };
}

/** Client → Server: run one AI coding tool's `memo` entry as the tool would, and report what answers. */
export interface AiClientsCheckMessage {
    type: 'ai:clients:check';
    payload: { requestId: string; id: AiClientId };
}

/** Server → Client: what the check found: the version the entry runs and the tools it offers. */
export interface AiClientsCheckResultMessage {
    type: 'ai:clients:check:result';
    payload: { requestId: string; check: AiClientCheck };
}

/** Server → Client: current LLM settings. Never includes the API key itself. */
export interface LlmSettingsMessage {
    type: 'llm:settings';
    payload: { settings: LlmSettingsStatus };
}

/**
 * Client → Server: update LLM settings.
 *
 * `apiKey` is written to the user's credentials file outside the project;
 * provider/model/baseUrl go to project settings. Omitted fields are left alone;
 * an empty `apiKey` string clears the stored key.
 */
export interface LlmSettingsSaveMessage {
    type: 'llm:settings:save';
    payload: {
        requestId: string;
        provider?: LLMProviderName;
        model?: string;
        baseUrl?: string;
        apiKey?: string;
    };
}

/** Server → Client: settings after the save, or why it failed */
export interface LlmSettingsSaveResultMessage {
    type: 'llm:settings:save:result';
    payload: { requestId: string; settings?: LlmSettingsStatus; error?: string };
}

/**
 * Server → Client: the user's own toolchain settings (which compiler, where its
 * tools are) and the layer that decided each. They live in the user's settings
 * file, outside the project, so they are never part of the model.
 */
export interface ToolchainSettingsMessage {
    type: 'toolchain:settings';
    payload: { settings: UserToolchainStatus };
}

/**
 * Client → Server: set one toolchain setting; an omitted `value` removes it. The
 * default scope is the user's own settings file; `project` writes the project's
 * checked-in settings file instead, and every user of the project then runs it.
 */
export interface ToolchainSettingsSaveMessage {
    type: 'toolchain:settings:save';
    payload: { requestId: string; path: string; value?: string; scope?: 'user' | 'project' };
}

/** Server → Client: the settings after the save, or why it failed. A change applies when Architect restarts. */
export interface ToolchainSettingsSaveResultMessage {
    type: 'toolchain:settings:save:result';
    payload: { requestId: string; settings?: UserToolchainStatus; appliesOnRestart?: boolean; error?: string };
}

/** Client → Server: generate SysML v2 from a natural language description */
export interface LlmGenerateMessage {
    type: 'llm:generate';
    payload: { requestId: string; description: string };
}

/** Server → Client: generated SysML v2 code */
export interface LlmGenerateResultMessage {
    type: 'llm:generate:result';
    payload: {
        requestId: string;
        sysml?: string;
        /** Original draft; used by the client to make the repair diff visible. */
        initialSysml?: string;
        explanation?: string;
        suggestedFile?: string;
        attempts?: number;
        diagnostics?: import('../toolchain/diagnostic.js').Diagnostic[];
        changeRecord?: {
            guidanceVersion: string;
            compiler: { id: string; version?: string };
            libraries: Record<string, string>;
        };
        error?: string;
    };
}

/** Client → Server: draft one or all sections of a DHF document type */
export interface LlmDraftMessage {
    type: 'llm:draft';
    payload: { requestId: string; documentTypeId: string; targetSections?: string[] };
}

/** Server → Client: drafted DHF markdown content */
export interface LlmDraftResultMessage {
    type: 'llm:draft:result';
    payload: { requestId: string; markdown?: string; summary?: string; error?: string };
}

/** Client → Server: ask for AI-driven completeness suggestions */
export interface LlmSuggestMessage {
    type: 'llm:suggest';
    payload: { requestId: string };
}

/** Server → Client: list of suggested next modeling steps */
export interface LlmSuggestResultMessage {
    type: 'llm:suggest:result';
    payload: { requestId: string; suggestions?: string[]; error?: string };
}

/**
 * Server → Client: whether the project source currently compiles.
 *
 * Invalid source in the working tree is a normal state, not a fault: the
 * compiler reports it and the editor keeps working. While `coherent` is false
 * the server withholds the degraded model, so every client keeps the last
 * successfully compiled scene on screen and hangs these diagnostics off it.
 * The next coherent rebuild clears the condition on its own — a source typo is
 * never a reason to restart the runtime.
 *
 * This is deliberately *not* a `RestartRequiredMessage`. That one means the
 * frozen semantic environment is stale (the ontology moved under us), which
 * only a fresh process can resolve.
 */
export interface SourceCoherenceMessage {
    type: 'source:coherence';
    payload: {
        coherent: boolean;
        /** Files that failed to parse, the first-error file first. Empty when coherent. */
        files: string[];
        /** Diagnostics from the failed parse. Empty when coherent. */
        diagnostics: Array<{ file: string; message: string; line?: number; column?: number }>;
        /** Revision of the model the client is still showing — the last good one. */
        lastGoodRevision: number;
    };
}

/** Server → Client: ontology changed on disk — client must reload after server restart */
export interface RestartRequiredMessage {
    type: 'app:restart-required';
    reason: 'ontology-source-changed' | 'ontology-selection-changed'
        | 'dependency-closure-uncomputable' | 'transaction-independence-uncomputable';
    changedFile: string;
    instruction: string;
}

// ─── DHF Workbench Documents ─────────────────────────────────────────────────

/** A DHF workbench document persisted as markdown in the project's dhf/documents/ */
export interface DhfDocDTO {
    id: string;
    title: string;
    group: string;
    /**
     * Element id of the system this document belongs to.
     *
     * A design history file is per-device, and a system-of-systems project has
     * more than one device in it. Absent means the document is project-wide —
     * the workbench files those under "Global" rather than under a system.
     */
    systemId?: string;
    templateId: string;
    /** Full markdown source including YAML frontmatter */
    content: string;
    createdAt: number;
    /** "Name | Role" entries, one per line */
    authors: string;
    /** "Name | Role" entries, one per line */
    approvers: string;
}

/** Project-level DHF settings persisted in .memo/dhf-settings.json */
export interface DhfSettingsDTO {
    company?: string;
    product?: string;
    deviceType?: string;
    version?: string;
    phase?: string;
    documentNumberingPrefix?: string;
    primaryColor?: string;
    [key: string]: unknown;
}

/** A markdown file in the project repo usable as a document template */
export interface DhfRepoTemplateInfo {
    /** Path relative to project root */
    path: string;
    /** Title from frontmatter or first heading, falls back to filename */
    title: string;
    /** Optional category from template frontmatter */
    category?: string;
    /** Optional regulatory standard designation from template frontmatter */
    standard?: string;
}

/** Client → Server: request all persisted DHF documents */
export interface DhfDocsLoadMessage {
    type: 'dhf:docs:load';
}

/** Server → Client: all persisted DHF documents (on connect and after changes) */
export interface DhfDocsMessage {
    type: 'dhf:docs';
    payload: { docs: DhfDocDTO[] };
}

/** Client → Server: create or update a DHF document file */
export interface DhfDocSaveMessage {
    type: 'dhf:doc:save';
    payload: { doc: DhfDocDTO };
}

/** Client → Server: delete a DHF document file */
export interface DhfDocDeleteMessage {
    type: 'dhf:doc:delete';
    payload: { docId: string };
}

/** Server → Client: persisted DHF settings (on connect) */
export interface DhfSettingsMessage {
    type: 'dhf:settings';
    payload: { settings: DhfSettingsDTO };
}

/** Client → Server: persist DHF settings */
export interface DhfSettingsSaveMessage {
    type: 'dhf:settings:save';
    payload: { settings: DhfSettingsDTO };
}

/** Client → Server: list markdown files in the repo usable as templates */
export interface DhfTemplatesListMessage {
    type: 'dhf:templates:list';
    payload: { requestId: string };
}

/** Server → Client: repo template listing */
export interface DhfTemplatesResultMessage {
    type: 'dhf:templates:result';
    payload: { requestId: string; templates: DhfRepoTemplateInfo[] };
}

/** Client → Server: read one repo template file */
export interface DhfTemplateReadMessage {
    type: 'dhf:template:read';
    payload: { requestId: string; path: string };
}

/** Server → Client: repo template content */
export interface DhfTemplateContentMessage {
    type: 'dhf:template:content';
    payload: { requestId: string; path: string; content?: string; error?: string };
}

/** Client → Server: add a reusable project template under dhf/templates. */
export interface DhfTemplateSaveMessage {
    type: 'dhf:template:save';
    payload: {
        requestId: string;
        title: string;
        content: string;
        category?: string;
        standard?: string;
        header?: string;
        footer?: string;
        logo?: string;
    };
}

/** Server → Client: project template persistence result. */
export interface DhfTemplateSaveResultMessage {
    type: 'dhf:template:save:result';
    payload: { requestId: string; path?: string; error?: string };
}

/** Client → Server: upload a branding logo image into assets/branding/. */
export interface DhfAssetSaveMessage {
    type: 'dhf:asset:save';
    payload: { requestId: string; filename: string; base64: string };
}

/** Server → Client: branding asset persistence result. */
export interface DhfAssetSaveResultMessage {
    type: 'dhf:asset:save:result';
    payload: { requestId: string; url?: string; error?: string };
}

// ─── Custom dashboards ───────────────────────────────────────────────────────

/**
 * Where a dashboard file lives. `shared` is committed with the project
 * (`dashboards/`); `user` is one person's and ignored by git
 * (`dashboards/user/`, listed in the project `.gitignore`). Same id in both:
 * the user copy shadows the shared one.
 */
export type DashboardScope = 'shared' | 'user';

/** A dashboard page: one markdown file, id = filename stem. */
export interface DashboardDTO {
    id: string;
    scope: DashboardScope;
    /** Frontmatter `title`, else the first `#` heading, else the id */
    title: string;
    /** Full markdown source including any frontmatter */
    content: string;
    /** Project-relative path of the file */
    path: string;
    /** File mtime in ms */
    updatedAt: number;
}

/** Server → Client: every dashboard in both scopes (on connect and after any change) */
export interface DashboardsMessage {
    type: 'dashboards';
    payload: { dashboards: DashboardDTO[] };
}

/** Client → Server: create or overwrite a dashboard file */
export interface DashboardSaveMessage {
    type: 'dashboard:save';
    payload: { requestId?: string; dashboard: { id: string; scope: DashboardScope; content: string } };
}

/** Client → Server: delete a dashboard file */
export interface DashboardDeleteMessage {
    type: 'dashboard:delete';
    payload: { requestId?: string; id: string; scope: DashboardScope };
}

/** Client → Server: move a dashboard between scopes (share / keep to myself) */
export interface DashboardMoveMessage {
    type: 'dashboard:move';
    payload: { requestId?: string; id: string; from: DashboardScope; to: DashboardScope };
}

/** Server → Client: outcome of a dashboard write */
export interface DashboardResultMessage {
    type: 'dashboard:result';
    payload: { requestId?: string; ok: boolean; error?: string };
}

// ─── One person's choices for this model ─────────────────────────────────────

/**
 * What one person chose in Architect for this model, kept in `memo.user.yaml`
 * at the model root and ignored by git. `role` is a stakeholder usage name
 * (`safetyEngineer`) from the viewpoints' `stakeholders`; unset means every role.
 */
export interface UserPreferencesDTO {
    role?: string;
    /**
     * The workspace the person works in: the short id of a system (or system of systems) definition,
     * which keeps across a rename or a package move. Unset means the whole model.
     */
    workspace?: string;
    /** The attribute the Model Explorer splits its folders by; unset means it does not. */
    explorerSplit?: string;
    /** The experimental features this person switched on in Settings, by id; none means all are off. */
    features?: string[];
    /** The features that are on by default and this person switched off (AI Tools, Guided Pathways, Custom Dashboards), by id. */
    featuresOff?: string[];
    /** False lists the Model Explorer without package folders; unset means packages are folders. */
    packageFolders?: boolean;
    /** False hides built-in MEMO document templates in the New Document wizard; unset shows them. */
    memoTemplates?: boolean;
    /** False switches Pathways (guided modelling) off; unset means it is on where the method guide is. */
    pathways?: boolean;
    /** The method step this person last opened, by its short id (its qualified name when it has none): where they continue. */
    lastStep?: string;
    /** What the person marked as a favorite, in the order they added it. */
    favorites?: FavoriteDTO[];
    /** The views (diagram ids) the person opened last, most recent first. */
    recentViews?: string[];
    /** The elements (short ids) the person opened last, most recent first. */
    recentElements?: string[];
    /** The method layers this person hid from the sidebar, by the layer's declared name (`layerRisk`). */
    hiddenLayers?: string[];
    /**
     * The sidebar groups this person opened: a method axis (`architecture`, `assurance`), `guided-pathways` or a navigation
     * section. Every other group is folded: nothing opens on its own.
     */
    openGroups?: string[];
    /**
     * The dashboard sections this person folded, as `<dashboard id>/<section>` (`home/viewpoints`). Every other section
     * is open: a dashboard is a page to read.
     */
    foldedSections?: string[];
    /** The sections of the built-in Home this person hid, as `home/<section>`. */
    hiddenSections?: string[];
    /** The order this person put the built-in Home's sections in, as `home/<section>`; a section not listed keeps its place after them. */
    sectionOrder?: string[];
}

/** What a favorite points at: the model's own id for it, never one Architect makes up. */
export type FavoriteType = 'element' | 'view' | 'viewpoint' | 'package' | 'folder';

/**
 * One favorite. `ref` is an element's short id, a diagram id, a viewpoint id, or a package's qualified name. A
 * `folder` is the Model Explorer's folder for one element type: `ref` is the type, and `packageName`
 * narrows it to that type inside one package.
 */
export interface FavoriteDTO {
    type: FavoriteType;
    ref: string;
    packageName?: string;
}

/** Server → Client: the person's choices (on connect and after a save) */
export interface UserPreferencesMessage {
    type: 'user-preferences';
    payload: UserPreferencesDTO;
    /** Team defaults from `memo.package.yaml`'s `preferences:` block. */
    projectDefaults?: UserPreferencesDTO;
}

/** Client → Server: replace the person's choices */
export interface UserPreferencesSaveMessage {
    type: 'user-preferences:save';
    payload: UserPreferencesDTO;
}

/** Client → Server: update a shared project default in `memo.package.yaml`. */
export interface ProjectPreferencesSaveMessage {
    type: 'project-preferences:save';
    payload: Pick<UserPreferencesDTO, 'memoTemplates'>;
}

/** Server → Client: CSV import results */
export interface ImportResultMessage {
    type: 'import:result';
    payload: {
        success: boolean;
        elementsImported: number;
        relationshipsImported: number;
        errors: string[];
        warnings: string[];
        /** Path to generated .sysml file */
        generatedFile?: string;
    };
}

// ─── Import from another system, and review of the links it makes suspect ───

/** What a person has chosen to import: the export's text and where it came from. */
export interface SourceImportPayload {
    requestId: string;
    /** The system the export came from; its records are matched by it and their source id. */
    system: string;
    format: 'csv' | 'reqif' | 'trace-matrix';
    text: string;
    /** The export's file name, recorded as the last import's source. */
    fileName?: string;
    /** The kind of a record that names none. */
    kind?: string;
    /** The relationship of a trace row that names none. */
    relation?: string;
    /**
     * Required by `import:apply`: the source file the preview named, with the hash the client saw
     * of it. An apply is refused when the file has changed since, as every semantic write is.
     */
    precondition?: ModelMutationPrecondition;
}

/**
 * Client → Server. `import:preview` computes what an import would do and writes
 * nothing; `import:apply` computes the same thing and writes the file the source
 * owns. Both answer with `source-import:result`.
 */
export interface SourceImportMessage {
    type: 'import:preview' | 'import:apply';
    payload: SourceImportPayload;
}

/** One record in an import preview (see `SourceImportPreview` in `import/source-import.ts`). */
export interface SourceImportPreviewEntry {
    identifier: string;
    elementId: string;
    name: string;
    kind: string;
    from?: string;
    to?: string;
    changes: { field: string; from: string; to: string }[];
    suspectLinks: string[];
    linkCount: number;
}

export interface SourceImportResultMessage {
    type: 'source-import:result';
    payload: {
        requestId: string;
        mode: 'preview' | 'apply';
        success: boolean;
        preview?: {
            system: string;
            added: SourceImportPreviewEntry[];
            changed: SourceImportPreviewEntry[];
            unchanged: number;
            deleted: SourceImportPreviewEntry[];
        };
        /** Columns left out because the kind declares no such attribute, as `Kind.column`. */
        dropped?: string[];
        warnings?: string[];
        errors?: string[];
        /** The project-relative file the import writes: named by a preview, written by an apply. */
        sourceFile?: string;
        /** The hash of that file the preview was computed from ('' when it does not exist yet). */
        sourceHash?: string;
    };
}

/**
 * Client → Server: mark suspect links reviewed. Each is rewritten to carry the
 * current revision of the record it was suspect about, in the file that declares
 * it; one precondition per file the client saw.
 */
export interface SuspectReviewMessage {
    type: 'suspect:review';
    payload: {
        requestId: string;
        reviews: { relationshipId: string; elementId: string }[];
        preconditions: ModelMutationPrecondition[];
    };
}

export interface SuspectReviewResultMessage {
    type: 'suspect:review:result';
    payload: {
        requestId: string;
        success: boolean;
        reviewed: string[];
        sourceFiles?: string[];
        error?: string;
    };
}
