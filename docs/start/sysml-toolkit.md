# Install and Configure sysml-toolkit (Rust)

`sysml-toolkit` is Open-MBEE's Rust SysML v2 compiler (`Open-MBEE/sysml-toolkit`).
A project that sets `toolchain.compiler: sysml-toolkit` runs it **in-process**
inside Node.js via its WebAssembly runtime (`@sysml/wasm`) for both validation
and Stage 1 lowering:

| Role | What MEMO runs | Needs |
| --- | --- | --- |
| Validator | `@sysml/wasm` `Session.check()` | `@sysml/wasm` installed in `node_modules` or pointed to by `MEMO_SYSML_TOOLKIT_WASM` / `toolchain.sysml-toolkit.wasm` |
| Lowering (stage 1) | `@sysml/wasm` `PreparedLibrary` + `Session` | Same `@sysml/wasm` package (includes the bundled OMG SysML v2 standard library snapshot) |

Because `@sysml/wasm` runs in-process inside Node.js, it requires **no Python
interpreter**, **no background gRPC daemon**, and **no license key**. MEMO caches
the OMG standard library plus project library roots in a content-hashed
`PreparedLibrary` and reuses settled outcomes across warm edits.

!!! note "Optional / external install"
    `@sysml/wasm` is distributed through `Open-MBEE/sysml-toolkit` GitHub Releases
    (`sysml-wasm-<version>.tgz`) and GitHub Packages rather than public npmjs.org.
    MEMO does not bundle it as a hard dependency so default `npm install` runs
    without extra registry authentication.

## Install `@sysml/wasm`

You can either install the release tarball directly into your project's
`node_modules` (MEMO detects it automatically) or extract it once into a local
directory and point MEMO at it.

### Option A: Install into a project with npm

Works identically on macOS, Linux, and Windows:

```bash
npm install --save-dev https://github.com/Open-MBEE/sysml-toolkit/releases/download/v0.13.1/sysml-wasm-0.13.1.tgz
```

When `@sysml/wasm` is in `node_modules`, MEMO finds `sysmlv2.js`, `sysmlv2_bg.wasm`,
and `stdlib/` automatically with no environment variable required.

### Option B: Extract once per machine

Extract `sysml-wasm-0.13.1.tgz` to a persistent folder and register its `package`
directory in your MEMO user config (or `MEMO_SYSML_TOOLKIT_WASM`).

=== "macOS"

    ```bash
    mkdir -p "$HOME/.local/share/sysml-wasm"
    curl -fsSL https://github.com/Open-MBEE/sysml-toolkit/releases/download/v0.13.1/sysml-wasm-0.13.1.tgz \
      | tar -xz -C "$HOME/.local/share/sysml-wasm"

    # Persist for MEMO (writes ~/.config/memo/settings.yaml)
    memo-architect config set sysml-toolkit.wasm "$HOME/.local/share/sysml-wasm/package"
    ```

    Or set the environment variable in `~/.zshrc` (or `~/.bash_profile`):

    ```bash
    export MEMO_SYSML_TOOLKIT_WASM="$HOME/.local/share/sysml-wasm/package"
    ```

=== "Linux"

    ```bash
    mkdir -p "$HOME/.local/share/sysml-wasm"
    curl -fsSL https://github.com/Open-MBEE/sysml-toolkit/releases/download/v0.13.1/sysml-wasm-0.13.1.tgz \
      | tar -xz -C "$HOME/.local/share/sysml-wasm"

    # Persist for MEMO (writes ~/.config/memo/settings.yaml)
    memo-architect config set sysml-toolkit.wasm "$HOME/.local/share/sysml-wasm/package"
    ```

    Or set the environment variable in `~/.bashrc` (or `~/.profile`):

    ```bash
    export MEMO_SYSML_TOOLKIT_WASM="$HOME/.local/share/sysml-wasm/package"
    ```

=== "Windows (PowerShell)"

    ```powershell
    $dest = Join-Path $env:LOCALAPPDATA "sysml-wasm"
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    $tgz = Join-Path $env:TEMP "sysml-wasm-0.13.1.tgz"
    Invoke-WebRequest -Uri "https://github.com/Open-MBEE/sysml-toolkit/releases/download/v0.13.1/sysml-wasm-0.13.1.tgz" -OutFile $tgz
    tar -xzf $tgz -C $dest

    # Persist for MEMO (recommended)
    memo-architect config set sysml-toolkit.wasm (Join-Path $dest "package")
    ```

    Or set the environment variable for the current PowerShell session (or permanently for your user):

    ```powershell
    # Current session
    $env:MEMO_SYSML_TOOLKIT_WASM = Join-Path $env:LOCALAPPDATA "sysml-wasm\package"

    # Persist across future sessions
    [Environment]::SetEnvironmentVariable(
      "MEMO_SYSML_TOOLKIT_WASM",
      (Join-Path $env:LOCALAPPDATA "sysml-wasm\package"),
      "User"
    )
    ```

### Verify the install

```bash
memo compile --probe
```

Confirm that `sysml-toolkit` is listed as available with transport `in-process`
and its package version (for example, `0.13.1`).

## Optional: Install the native `sysmlv2` CLI

MEMO itself only needs `@sysml/wasm`. If you also want the standalone native
`sysmlv2` command-line tool (for example, to run `sysmlv2 check --strict`
directly outside MEMO), download the release archive for your platform from
`Open-MBEE/sysml-toolkit`:

=== "macOS"

    ```bash
    # Apple Silicon (arm64); use x86_64-apple-darwin on Intel Macs
    mkdir -p "$HOME/.local/bin"
    curl -fsSL https://github.com/Open-MBEE/sysml-toolkit/releases/download/v0.13.1/sysmlv2-0.13.1-aarch64-apple-darwin.tar.gz \
      | tar -xz -C "$HOME/.local/bin"
    sysmlv2 --version
    ```

=== "Linux"

    ```bash
    # x86_64; use aarch64-unknown-linux-gnu on ARM64 Linux
    mkdir -p "$HOME/.local/bin"
    curl -fsSL https://github.com/Open-MBEE/sysml-toolkit/releases/download/v0.13.1/sysmlv2-0.13.1-x86_64-unknown-linux-gnu.tar.gz \
      | tar -xz -C "$HOME/.local/bin"
    sysmlv2 --version
    ```

=== "Windows (PowerShell)"

    ```powershell
    $binDir = Join-Path $env:LOCALAPPDATA "sysml-toolkit\bin"
    New-Item -ItemType Directory -Force -Path $binDir | Out-Null
    $zip = Join-Path $env:TEMP "sysmlv2-0.13.1-x86_64-pc-windows-msvc.zip"
    Invoke-WebRequest -Uri "https://github.com/Open-MBEE/sysml-toolkit/releases/download/v0.13.1/sysmlv2-0.13.1-x86_64-pc-windows-msvc.zip" -OutFile $zip
    Expand-Archive -Path $zip -DestinationPath $binDir -Force

    # Add to your user PATH once, then open a new terminal
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if ($userPath -notlike "*$binDir*") {
      [Environment]::SetEnvironmentVariable("Path", "$userPath;$binDir", "User")
    }
    & (Join-Path $binDir "sysmlv2.exe") --version
    ```

## Configure a project

Name the compiler in the project's checked-in `memo.package.yaml` (or
`memo.tools.yaml`):

```yaml
toolchain:
  compiler: sysml-toolkit
```

Or switch for yourself (a project that names a compiler beats this; use
`MEMO_TOOLCHAIN_COMPILER` for one run):

```bash
memo-architect config set compiler sysml-toolkit            # yours: default for projects that name none
memo-architect config set compiler sysml-toolkit --project  # the whole project
memo-architect config get                                   # which layer decided it
```

To try a project against `sysml-toolkit` for a single command:

```bash
memo validate --toolchain.compiler=sysml-toolkit
```

### Settings for one machine

Machine-specific paths may not be placed in checked-in project files. Set them
with `memo-architect config set <setting> <value>`, a CLI flag, or an
environment variable:

| Setting | Flag / Variable | Use |
| --- | --- | --- |
| `toolchain.sysml-toolkit.wasm` | `--toolchain.sysml-toolkit.wasm` / `MEMO_SYSML_TOOLKIT_WASM` | Directory (or module file inside it) containing `sysmlv2.js`, `sysmlv2_bg.wasm`, and `stdlib/` |

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `sysml-toolkit` shown unavailable in `memo compile --probe` | `@sysml/wasm` is not in `node_modules` and `toolchain.sysml-toolkit.wasm` / `MEMO_SYSML_TOOLKIT_WASM` is unset or points to the wrong folder. Point it at the `package` directory that directly contains `sysmlv2.js` and `sysmlv2_bg.wasm`. |
| `ENOENT` on `stdlib/sysml-library.prepared.gz` | Incomplete extract of `sysml-wasm-<ver>.tgz`. Re-extract the full tarball so `stdlib/` sits beside `sysmlv2.js`. |
| `No SysML compiler is configured` | Set `toolchain.compiler: sysml-toolkit` in `memo.package.yaml` or run `memo-architect config set compiler sysml-toolkit`. |
