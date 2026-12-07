// @memoarchitect/tools — public API

// ─── Model (config, semantic, builder) ──────────────────────────────────────
export {
    type SysMLConstruct,
    type DiagramType,
    type MEMOConfig,
    type ToolchainConfig,
} from './model/config.js';
export * from './model/native-project.js';
export * from './model/project-conversion.js';
export * from './server/rule-policy-writer.js';
export * from './server/conflict-policy.js';
export * from './server/mutation-domain.js';
export * from './server/sysml-notation.js';
export * from './validator/builtin-rules.js';
export * from './model/methodology-resolver.js';
export * from './model/effective-scope.js';
export * from './model/settings-boundary.js';
export * from './model/config-loader.js';
export { mergeToolchain } from './model/toolchain-merge.js';
export { userToolchain, userSettingsPath, userSetting, setUserSetting, USER_COMPILER_ENV } from './model/user-settings.js';
export {
    applyUserSetting, applyProjectSetting, userToolchainStatus, userSettingReports, userLeaf, ConfigSettingError,
} from './toolchain/user-settings-status.js';
export { ProjectNamesUserSettingError } from './toolchain/ownership.js';
export { registerProjectCommands, type ProjectCommandHooks } from './cli/project-commands.js';
export * from './model/semantic.js';
export * from './model/element-index.js';
export * from './model/sysml-ir.js';
export * from './model/ir-identity.js';
export * from './model/source-graph.js';
export * from './model/source-provenance.js';
export * from './model/short-id.js';
export * from './stage2/package-metadata-from-api.js';
export * from './model/sysml-files.js';
export * from './model/complete-model.js';
export * from './model/layer-resolver.js';
export * from './model/kind-registry.js';
export * from './model/view-deriver.js';
export * from './model/selector-vocabulary.js';
export * from './model/relation-selection.js';
export * from './model/census.js';
export * from './model/census-projects.js';
export * from './model/view-kinds.js';
export * from './model/relationship-registry.js';
export * from './model/relationship-legality.js';
export * from './model/activity-notation.js';
export * from './model/ontology-loader.js';
export * from './model/manifest.js';
export * from './model/content-store.js';
export * from './toolchain/index.js';
export { memoVersion } from './version.js';
export * from './model/methodology-loader.js';
export * from './model/paths.js';

// ─── Validation + Completeness ──────────────────────────────────────────────
export * from './validator/types.js';
export * from './validator/rule-engine.js';
export * from './validator/behavior-validator.js';
export * from './validator/architecture-validator.js';
export * from './validator/view-validator.js';
export * from './validator/rule-registry.js';
export * from './validator/constraint-eval.js';
export * from './validator/constraint-loader.js';
export * from './validator/constraint-loader-api.js';
export * from './completeness/tracker.js';

// ─── Analysis ────────────────────────────────────────────────────────────────
export * from './analysis/impact.js';
export * from './analysis/dsm.js';
export * from './analysis/interfaces-between.js';
export * from './analysis/interface-parts.js';
export * from './analysis/interfaces-document.js';
export * from './analysis/port-reading.js';
export * from './analysis/suspect-links.js';

// ─── Serializer (CSV import/export, SysML generation) ───────────────────────
export * from './serializer/csv-io.js';
export * from './serializer/sysml-generator.js';

// ─── Import (recipes, column-mapper, diff) ───────────────────────────────────
export * from './import/recipes.js';
export * from './import/column-mapper.js';
export * from './import/import-diff.js';

// ─── Importers (EA, Cameo, SysAnd, OWL/JSON-LD) ────────────────────────────
export * from './importer/index.js';

// ─── DHF (Design History File workbench) ────────────────────────────────────
export * from './dhf/index.js';

// ─── LLM (AI-assisted modeling & document drafting) ─────────────────────────
export * from './llm/index.js';

// ─── Plugin System ──────────────────────────────────────────────────────────
export * from './plugin/index.js';

// The MCP server is intentionally NOT re-exported here. It depends on
// server/persistor, which imports this module by package name — routing it
// through the public index would close a runtime import cycle. `memo-architect mcp`
// imports src/mcp/server.js directly instead.

// ─── Protocol (WebSocket messages) ──────────────────────────────────────────
export * from './protocol/messages.js';

// ─── OWL Export ─────────────────────────────────────────────────────────────
export * from './ontology/owl-exporter.js';

// ─── Project runtime + CLI-shared operations ───────────────────────────────
export * from './operations/index.js';

// ─── Stage 2: the MEMO graph from a SysML compiler's API JSON ──────────────
export * from './stage2/api-model.js';
export * from './stage2/build-from-api.js';
export * from './stage2/handoff-files.js';
export * from './stage2/registries-from-api.js';
export * from './stage2/project-from-api.js';
export * from './stage2/sysml-names.js';
