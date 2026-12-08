# MEMO Tools 0.26: project and automation guide

MEMO Tools reads a SysML v2 project, compiles its source and evaluates the methodology declared by the model.
It also supplies the shared model services used by Architect, document exports and analysis notebooks.
This guide describes the 0.26.0 source release.
Check your configured registry before you install that version.

## Product responsibilities

| Product | Responsibility |
| --- | --- |
| Ontology | Types, relationships, rules, methods, viewpoints and built-in templates |
| Tools (`memo`) | Compilation, rule evaluation, inspection and packaging |
| Architect (`memo-architect`) | Project setup, configuration, interactive authoring, imports and document exports |

Both commands are documented in the [command reference](../reference/commands.md).
A command's `--help` shows the options available in your installed version.

## What changes in 0.26

- AADL counterparts, cloud concepts and container deployment move into the core ontology.
- Messaging and ROS 2 move from extensions to optional middleware packages.
- SysIDE and OpenSysML providers load the vendored AADL library through their respective compatibility paths.
- Interface documents describe ports, connected parts, characteristics and model gaps through one shared service.
- Documents can embed a diagram, its description and a table of its exposed elements.
- Project templates retain categories, standards, headers, footers and logos.
- Virtual systems can root workspaces; viewpoints use ontology-defined categories and identifiers.
- Rule findings carry the rule's fix and the attributes and relationships it reads.

See the [release notes](../release-notes.md#0260) for details.
Use the [ontology migration guide](https://memoarchitect.com/memo/reference/migration-0.26/) for source changes.

## Install or upgrade

For a Tools-only installation, select an exact package version:

```bash
npm install --save-exact @memoarchitect/tools@0.26.0
npx memo --help
```

For an application project with Architect already available:

1. Commit the model and its package locks.
2. Preview the upgrade.

   ```bash
   npx memo-architect upgrade 0.26.0 --dry-run
   ```

3. Apply the upgrade.

   ```bash
   npx memo-architect upgrade 0.26.0
   ```

4. Check the installed versions.

   ```bash
   npm ls @memoarchitect/architect @memoarchitect/tools @memoarchitect/ontology
   ```

The upgrade command pins the package versions and regenerates `memo.lock.yaml`.
Commit package locks with the source migration.
Use `npm ci` in CI to reproduce the dependency installation.
See [installation](install.md) for setup and notebook prerequisites.

## Select and inspect the compiler

SysIDE Pro needs a Python interpreter that imports `syside` and the appropriate licence.
The standalone `syside` executable does not by itself provide the Python compiler API.
OpenSysML uses its packaged service; 0.26.0 updates that service to 0.13.0.

When no setting selects a compiler, MEMO chooses SysIDE where installed and OpenSysML otherwise.
An explicitly selected provider that cannot run produces an error.

```bash
npx memo compile --probe
npx memo compile --effective
```

`--probe` reports provider availability and versions.
`--effective` reports the resolved settings.
For one run, override the compiler without editing project files:

```bash
npx memo compile . --toolchain.compiler=syside
npx memo compile . --toolchain.compiler=opensysml
```

If SysIDE's Python is outside the normal search locations, set `MEMO_SYSIDE_PYTHON` or pass `--toolchain.syside.python`.
Keep machine-specific paths in personal settings or environment variables.
Use `memo-architect config set compiler <id> --project` to record the team's compiler choice.
See [SysIDE setup](syside.md), [OpenSysML setup](opensysml.md) and [configuration](../reference/configuration.md).

## Understand the project files

| Location | Purpose |
| --- | --- |
| `.sysml` source and native imports | Model meaning, ownership, traces and methodology binding |
| `model/methodology/project.sysml` | Entry into the project's methodology and import graph |
| `memo.tools.yaml` | Toolchain and command settings |
| `memo.package.yaml` | Package identity and source location; also settings when no separate tools file exists |
| `memo.lock.yaml` | Resolved package versions and hashes |
| `memo.user.yaml` | Personal workbench preferences |
| `.memo/stage1/` | Cached compiler output |
| `dhf/documents/` | Authored project documents |
| `dhf/templates/` | Reusable project templates |
| `assets/branding/` | Project branding assets |

YAML settings do not replace native SysML imports or methodology declarations.
See [native model format](https://memoarchitect.com/memo/reference/native-model-format/).

## Compile, assess and inspect

1. Compile the source.

   ```bash
   npx memo compile .
   ```

2. Run the model's methodology rules.

   ```bash
   npx memo validate .
   ```

3. Inspect a finding's rule.

   ```bash
   npx memo validate --explain-rule CR-ONT-124
   ```

4. Inspect the affected element with its model identifier; replace the example identifier below.

   ```bash
   npx memo compile --inspect "hardware::controller" --provenance
   ```

`compile` checks the source through the selected compiler.
`validate` reuses a fresh compilation and evaluates MEMO rules.
A compilation error stops rule evaluation.
`memo toolchain check` runs the configured validator against explicit SysML paths; it does not evaluate MEMO rules.

For CI, capture a machine-readable report:

```bash
npx memo validate . --format junit --output validation.xml
npx memo validate . --format json --output validation.json
```

JSON findings include fix metadata and the model features the rule reads.
Preserve the compiler version with the report.
See [validation](../tasks/validate.md) and [CI](../tasks/ci.md).

## Produce interface documentation

Place this block in a project document after you replace `of` with a part in your model:

````markdown
```memo-query
select: interfaces
of: hardware::controller
ports: PhysicalPort
sections: overview, ports, port-details, connected-parts, characteristics, gaps
```
````

| Key | Meaning |
| --- | --- |
| `of` | Required part identifier |
| `with` | Keep ports connected to a second part |
| `ports` | Filter by one or more port types; includes their subtypes |
| `sections` | Choose sections and their order; defaults to all six |
| `group: none` | Remove type groups from port descriptions |
| `limit` | Limit the number of described ports and report the remainder |

One section produces no extra block title, so you can place it under an authored heading.
Port wording comes from `MemoDirectionWords` on its type, with inherited defaults.
Descriptions and carried items come from the model.
Missing descriptions or connections appear under gaps; correct them in the source.

## Embed a model view

````markdown
```memo-query
select: diagram
ref: VIEW-ARCH-01
include: full
caption: true
height: 480
```
````

Replace `VIEW-ARCH-01` with an existing view's identifier, short identifier or name.

| `include` | Content |
| --- | --- |
| `diagram` | Picture; default mode |
| `description` | Authored description |
| `both` | Picture and description |
| `full` | Picture, description and exposed elements table |

The inline equivalent is `{{diagram:VIEW-ARCH-01 include=full caption=true height=480}}`.
Both forms reject unknown options, invalid values and missing views in every mode.
Tools supplies the shared interpretation and text; Architect supplies the interactive canvas and export images.
The plain command-line text path can show a diagram note instead of a rendered image.

## Export and package

Run these from the model project:

```bash
npx memo-architect export json --output build/model.json
npx memo-architect export doc DOC-ARCH-001 --format docx --output build/documents
npx memo-architect export dhf --format html --output build/dhf
```

Replace `DOC-ARCH-001` with an existing document's identifier.
Word export can render a template's logo, header and footer, including page fields.
PDF export needs an available Chromium browser.
See [the Architect document guide](https://memoarchitect.com/memo-architect/users/dhf-workbench/) for document composition and rendering.

`memo pack` uses `toolchain.packager`.
The `sysand` provider creates a KPAR archive; `internal` creates a `.memo-bundle`.
These are different formats.
Packaging uses the declared project or package sources and dependency metadata.
See [export and sharing](../tasks/export.md).

## Diagnose common problems

| Symptom | Next check |
| --- | --- |
| Old extension import fails | Apply the 0.26 ontology migration. |
| SysIDE Python cannot import `syside` | Check the interpreter selected by the provider. |
| Explicit provider fails | Check `compile --probe`; install or configure that provider. |
| Model compiles but new rules fail | Explain the rule; review ownership, timing and deployment information. |
| Diagram embed reports a missing view | Check the reference against authored views, including description-only embeds. In 0.26.0, `memo-architect export dhf` reports every view missing, existing ones included; the preview is not affected. This is fixed after 0.26.0; see the [release notes](../release-notes.md#unreleased). |
| Interface section reports gaps | Correct the part or port information in the model. |
| Exported artifact has unexpected scope | Check the workspace or device selection and document identity. |

For release evidence, retain the source commit, package locks, compiler version, validation reports and exported artifacts.
Generated documents still need engineering review and the project's approval process.
