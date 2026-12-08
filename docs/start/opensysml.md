# Install and Configure OpenSysML

OpenSysML is the open-source SysML v2 compiler from Open-MBEE. A project that
sets `toolchain.compiler: opensysml` uses it as both validator and lowering, in
place of [SysIDE](syside.md) or [sysml-toolkit (Rust)](sysml-toolkit.md). MEMO
has no compiler of its own: every provider produces the SysML v2 API JSON that
the rest of MEMO builds from. See [Choose a SysML v2 Compiler](compilers.md) for
a side-by-side comparison.

!!! note "Newer than SysIDE support"
    OpenSysML support arrived in MEMO 0.15.0 and is labelled experimental there.
    It has had less use than the SysIDE path. Pin an exact MEMO version.

## Install

There is nothing to install by hand. MEMO depends on the pinned npm package
`@openmbee/opensysml`, and `npm install` fetches the platform package that holds
the `sysml-grpc` service for your operating system and CPU
(`@openmbee/opensysml-sysml-grpc-<platform>-<arch>`, an optional dependency).
MEMO starts one `sysml-grpc` process per MEMO process, or connects to one that is
already running.

=== "macOS"

    ```bash
    npm install @memoarchitect/tools    # installs @openmbee/opensysml + darwin binary
    memo compile --probe                # confirms opensysml availability and version
    ```

=== "Linux"

    ```bash
    npm install @memoarchitect/tools    # installs @openmbee/opensysml + linux binary
    memo compile --probe                # confirms opensysml availability and version
    ```

=== "Windows (PowerShell)"

    ```powershell
    npm install @memoarchitect/tools    # installs @openmbee/opensysml + win32 binary
    memo compile --probe                # confirms opensysml availability and version
    ```

When the platform package is not installed, the client looks for a `sysml-grpc`
(or `sysml-grpc.exe` on Windows) on `PATH`. You can also point MEMO at a custom
binary or an already-running service (below).

## Configure a project

Name the compiler in the project's checked-in `memo.package.yaml` (or
`memo.tools.yaml`):

```yaml
toolchain:
  compiler: opensysml
```

Or switch for yourself (a project that names a compiler beats this; use `MEMO_TOOLCHAIN_COMPILER` for one run):

```bash
memo-architect config set compiler opensysml            # yours: the default for projects that name none
memo-architect config set compiler opensysml --project  # the whole project
memo-architect config get                               # which layer decided it
```

To try a project against OpenSysML for one command:

```bash
memo validate --toolchain.compiler=opensysml
```

### Settings for one machine

These belong to one machine, so a project's checked-in file may not carry them. Set
them with `memo-architect config set <setting> <value>`, with a flag, or with a
variable. Most people never need them.

| Setting | Variable | Use |
| --- | --- | --- |
| `toolchain.opensysml.binary` | `OPENSYSML_BINARY` | the `sysml-grpc` executable to start, instead of the one the platform package installed |
| `toolchain.opensysml.service` | `OPENSYSML_SERVICE` | the address of a `sysml-grpc` that is already running, used instead of starting one |
| `toolchain.opensysml.client` | `MEMO_OPENSYSML_CLIENT` | a built `dist/node/index.js` of the Node client, to try a client ahead of its release |

To override the binary or connect to a running `sysml-grpc` service:

=== "macOS / Linux"

    ```bash
    # Point at a custom sysml-grpc binary
    export OPENSYSML_BINARY="$HOME/.local/opt/opensysml/bin/sysml-grpc"
    # Or connect to an already-running gRPC daemon
    export OPENSYSML_SERVICE="127.0.0.1:50051"

    # Persist in user settings instead of env vars:
    memo-architect config set opensysml.binary "$HOME/.local/opt/opensysml/bin/sysml-grpc"
    ```

=== "Windows (PowerShell)"

    ```powershell
    # Point at a custom sysml-grpc.exe binary for this session
    $env:OPENSYSML_BINARY = "C:\tools\opensysml\bin\sysml-grpc.exe"
    # Or connect to an already-running gRPC daemon
    $env:OPENSYSML_SERVICE = "127.0.0.1:50051"

    # Persist in user settings instead of env vars:
    memo-architect config set opensysml.binary "C:\tools\opensysml\bin\sysml-grpc.exe"
    ```

A long-lived MEMO process (`memo dev`, Architect) keeps the service running and
re-parses a file only when it changes, because the service caches a parsed model by
its content.

## Differences from SysIDE

- OpenSysML parses the project and its library roots as one model, so the
  SysIDE settings (`toolchain.syside.*`, including `syside.toml`) do not apply to it.
- `validator-exceptions.json` entries name a provider. An entry written for
  `syside` is ignored when OpenSysML runs, and is not reported stale.
- There is no separate Python interpreter to find: everything runs through the
  Node client.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `opensysml` shown unavailable in `memo compile --probe` | The platform package did not install. Run `npm install` again, or set `OPENSYSML_BINARY`. |
| `No SysML compiler is configured` | Set `toolchain.compiler`. |
