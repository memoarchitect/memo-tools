// ─── The default compiler ────────────────────────────────────────────────────
//
// The compilers that fill the validator and lowering roles when a project, the
// user and the command line all leave them unnamed, in order of preference:
// SysIDE Pro where it is installed (it is the fastest, and its licence covers
// running it from another tool), else sysml-toolkit where `@sysml/wasm` is
// installed (open source, in-process, no daemon), else OpenSysML, which is open
// source and comes with MEMO. The last one is taken without asking whether it
// is there. It is not `recommended.ts`: that one is what `init` writes and the
// test suite runs under. No imports, so `effective.ts` can read it without naming a provider.
// ─────────────────────────────────────────────────────────────────────────────

export const DEFAULT_COMPILERS: readonly string[] = ['syside', 'sysml-toolkit', 'opensysml'];
