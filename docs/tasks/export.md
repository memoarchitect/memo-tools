# Export and Share

Choose an output based on the consumer.

| Consumer | Command | Output |
|---|---|---|
| Script or data pipeline | `memo-architect export json` | Semantic model JSON |
| Graph tooling | `memo-architect export dot` | Graphviz DOT |
| Design-history review | `memo-architect export dhf` | HTML, Markdown, or DOCX documents |
| SysML package consumer | `memo pack` with `toolchain.packager: sysand` | KPAR archive |
| Ontology consumer | `memo-architect ontology export` | OWL or SysAnd-oriented output |

## Model exports

```bash
memo-architect export json --output build/model.json
memo-architect export dot --output build/model.dot
```

## Design History File outputs

Check readiness before generation:

```bash
memo-architect dhf status
memo-architect export dhf --format html --output build/dhf
memo-architect export dhf --format docx --output build/dhf-docx
```

Generated documents reflect model content. Review and approve them through your
quality process; generation is not approval.

## Package the model

```bash
memo pack --output build/my-device.kpar
```

If `toolchain.packager` is `sysand`, packaging delegates to SysAnd and writes a KPAR archive.
The `internal` provider writes a `.memo-bundle`, which is a different format.
Keep the
toolchain version and project configuration with release evidence so the
artifact can be reproduced.
