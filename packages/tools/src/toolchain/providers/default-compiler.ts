// ─── The default compiler ────────────────────────────────────────────────────
//
// The compiler that fills the validator and lowering roles when a project, the
// user and the command line all leave them unnamed: SysIDE Free, which needs no
// licence key; it checks and OpenSysML lowers. With a licence, name `syside`
// (SysIDE Pro), which also lowers and is much faster. It is not `recommended.ts`:
// that one is what `init` writes and the test suite runs under. No imports, so
// `effective.ts` can read it without naming a provider.
// ─────────────────────────────────────────────────────────────────────────────

export const DEFAULT_COMPILER = 'syside-free';
