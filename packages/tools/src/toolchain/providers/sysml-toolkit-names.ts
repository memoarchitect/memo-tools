// ─── What this compiler is called ────────────────────────────────────────────
//
// Every name MEMO uses for the Rust sysml-toolkit provider, in one place.
// ─────────────────────────────────────────────────────────────────────────────

/** The value of `toolchain.compiler` (and of the provider's settings key). */
export const SYSML_TOOLKIT_PROVIDER_ID = 'sysml-toolkit';

/** How messages and docs name it. */
export const SYSML_TOOLKIT_DISPLAY_NAME = 'sysml-toolkit';

/** The npm package the WebAssembly runtime is imported from. */
export const SYSML_TOOLKIT_NPM_PACKAGE = '@sysml/wasm';

/** Environment variables that locate the @sysml/wasm package. */
export const SYSML_TOOLKIT_ENV = {
    /** Directory or module path of `@sysml/wasm` (containing `sysmlv2.js`, `sysmlv2_bg.wasm`, and `stdlib/`). */
    wasm: 'MEMO_SYSML_TOOLKIT_WASM',
} as const;
