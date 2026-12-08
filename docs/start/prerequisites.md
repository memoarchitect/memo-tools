# Prerequisites

## Use MEMO Tools

| Required | Purpose |
| --- | --- |
| Node.js 26 or later | Run the `memo` command |
| npm, pnpm, or Yarn | Install `@memoarchitect/tools` |

`@memoarchitect/tools` installs the compatible MEMO Ontology package. A
separate ontology checkout is not required.

MEMO supports three interchangeable SysML v2 compilers — see
[Choose a SysML v2 Compiler](compilers.md) for a comparison and setup guides:

| Tool | Needed when |
| --- | --- |
| [SysIDE Pro](syside.md) (`syside`) | A project selects `syside` (current recommended default; requires a Sensmetry license) |
| [OpenSysML](opensysml.md) (`opensysml`) | A project selects `opensysml` (bundled via `@openmbee/opensysml` on `npm install`) |
| [sysml-toolkit](sysml-toolkit.md) (`sysml-toolkit`) | A project selects `sysml-toolkit` (optional external `@sysml/wasm` in-process Rust/WASM runtime) |
| [`sysand`](https://docs.sysand.org/) | A project selects `sysand` for package creation or SysAnd-specific exchange |

When selected, the executable must be available on `PATH` or configured in the
project's `memo.package.yaml`.

## Build or contribute to MEMO Tools

| Required | Purpose |
| --- | --- |
| Git | Clone the repository |
| Node.js 26 or later | Build and test Tools |
| pnpm 9.15 | Install the locked development dependencies |
| Python 3 | Build the documentation |

Install the documentation dependencies with:

```bash
python3 -m pip install "mkdocs>=1.6" "mkdocs-material>=9.5" "pymdown-extensions>=10.0"
```

Continue to [Install and Create a Project](install.md).
