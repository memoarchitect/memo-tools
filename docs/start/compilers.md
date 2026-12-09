# Choose a SysML v2 Compiler

MEMO does not embed its own SysML v2 compiler. Instead, its toolchain delegates
validation (`memo toolchain check`) and Stage 1 compilation (exporting OMG SysML v2
API JSON) to one of three interchangeable compiler providers:

| Compiler | Provider ID | License / Distribution | Runtime Transport | Install Footprint | Best For |
| --- | --- | --- | --- | --- | --- |
| [**SysIDE Pro**](syside.md) | `syside` | Commercial (Sensmetry license key required) | `syside` CLI + Python Automator API | Separate Python 3.12+ (`uv tool install syside`) | Teams already licensed for SysIDE Pro; MEMO's default where installed |
| [**OpenSysML**](opensysml.md) | `opensysml` | Open source (Open-MBEE) | Bundled `sysml-grpc` daemon | Installed automatically with `@memoarchitect/tools` | Zero-setup open-source compilation and CI without a license key |
| [**sysml-toolkit (Rust)**](sysml-toolkit.md) | `sysml-toolkit` | Open source (Open-MBEE, Rust / WASM) | In-process WebAssembly (`@sysml/wasm`) | Optional external `@sysml/wasm` tarball (no daemon, no Python) | Fast in-process open-source compilation with bundled OMG stdlib snapshot; MEMO's default where installed and SysIDE Pro is not |

Every provider produces the same Stage 1 API JSON contract, so your SysML v2
models, views, matrices, traceability, and DHF exports remain identical regardless
of which compiler you select.

## Select a compiler

MEMO resolves the active compiler in this order (highest precedence first):

1. **Command-line flag** for one invocation:
   ```bash
   memo validate --toolchain.compiler=sysml-toolkit
   ```
2. **Environment variable** for a shell session or CI job:
   === "macOS / Linux"
       ```bash
       MEMO_TOOLCHAIN_COMPILER=opensysml memo validate
       ```
   === "Windows (PowerShell)"
       ```powershell
       $env:MEMO_TOOLCHAIN_COMPILER = "opensysml"
       memo validate
       ```
3. **Project configuration** in checked-in `memo.package.yaml` (or `memo.tools.yaml`):
   ```yaml
   toolchain:
     compiler: syside   # syside | opensysml | sysml-toolkit
   ```
   Or set it via CLI:
   ```bash
   memo-architect config set compiler syside --project
   ```
4. **User settings** (`~/.config/memo/settings.yaml`) for projects that do not pin one:
   ```bash
   memo-architect config set compiler sysml-toolkit
   ```
5. **Built-in default**, when none of the above names one: `syside` where SysIDE
   Pro is installed, else `sysml-toolkit` where `@sysml/wasm` is installed, else
   `opensysml`, which ships with MEMO.

## Check what MEMO sees

Use `memo compile --probe` to inspect every registered provider, whether it is
available on this machine, its version, and its transport:

```bash
memo compile --probe
```

Use `memo-architect config get` to see which configuration layer chose the
active compiler:

```bash
memo-architect config get
```

## Per-tool installation guides

- [Install and Configure SysIDE Pro](syside.md) — `syside` CLI, Python Automator API, license key setup, and `MEMO_SYSIDE_PYTHON`.
- [Install and Configure OpenSysML](opensysml.md) — bundled `@openmbee/opensysml` binary and `OPENSYSML_BINARY` / `OPENSYSML_SERVICE` overrides.
- [Install and Configure sysml-toolkit (Rust)](sysml-toolkit.md) — `@sysml/wasm` package / release tarball, `MEMO_SYSML_TOOLKIT_WASM`, and optional native `sysmlv2` CLI.

## Shared troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `No SysML compiler is configured` | Neither project config nor user settings name a compiler, or the selected one is unavailable. Run `memo compile --probe` and follow the install guide for your chosen compiler. |
| Provider shows `unavailable` in `memo compile --probe` | Machine-specific path or runtime is missing (`MEMO_SYSIDE_PYTHON`, `OPENSYSML_BINARY`, or `MEMO_SYSML_TOOLKIT_WASM`). Never put machine-specific paths in checked-in `memo.package.yaml`; set them in user config (`memo-architect config set ...`) or environment variables. |
| Switching compilers changed nothing | A higher-precedence layer is overriding your setting (for example, `memo.package.yaml` overrides user settings). Run `memo-architect config get` to see which layer won. |
