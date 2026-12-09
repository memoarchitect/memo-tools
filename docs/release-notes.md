# Release notes

Versioned under [semantic versioning](https://semver.org/). Before 1.0 a breaking change to the ontology raises the minor number; any other release raises the patch. Every release is tagged in the repository. The notes for all three packages are also on [memoarchitect.com/releases.html](https://memoarchitect.com/releases.html).

## 0.26.2

- **Added.** sysml-toolkit (`sysml-toolkit`), Open-MBEE's open-source Rust SysML v2 compiler, as a validator and stage 1 lowering provider. It runs in-process through its WebAssembly package `@sysml/wasm`, with no daemon, Python or licence key; `@sysml/wasm` is an optional install from the sysml-toolkit GitHub releases ([install guide](start/sysml-toolkit.md)).
- **Added.** [Choose a SysML v2 compiler](start/compilers.md): the three compilers compared, how one is selected, and install guides for each on macOS, Linux and Windows.
- **Changed.** The default compiler, used when no project, user setting, environment variable or flag names one, is SysIDE Pro (`syside`) where it is installed, else sysml-toolkit (`sysml-toolkit`) where `@sysml/wasm` is installed, else OpenSysML. A project, user setting, `MEMO_TOOLCHAIN_COMPILER` or `--toolchain.compiler` still chooses another.

## 0.26.1

- **Added.** The [0.26 project and automation guide](start/release-0.26.md): setup, compiler selection, migration, validation, model queries, exports and packaging.
- **Fixed.** `memo-architect export dhf` and the export of a regulated device give each document the model's views (`documentModelView`). In 0.26.0 the command-line export read a model without them, so every `select: diagram` block and `{{diagram:…}}` directive reported its view missing, and the device export resolved neither diagram references nor interface sections.

## 0.26.0

- **Changed.** The AADL counterparts and the middleware packages are read from the ontology's core and `src/middleware/` (memo 0.26.0). The SysIDE stage 1 loads the standard library through `Environment.from_stdlib_files`, and the OpenSysML provider adapts the verbatim `aadl.library` files in memory, so both compilers resolve them.
- **Added.** `interfacesDocument` writes a part's interfaces for the app and the command line alike, from a `memo-query` block with `select: interfaces` or the `{{interfaces:A | B | ports=…}}` shorthand: an overview, a port table grouped by type, each port described (what it carries, which way, in its type's `MemoDirectionWords`), the connected parts, the part's characteristics and the gaps in the model. A block chooses and orders the sections (`sections:`, `group:`), and `ports:` takes port types, several separated by commas, subtypes included.
- **Added.** `select: diagram` in a `memo-query` block and `{{diagram:ref include=… caption=… height=…}}` place a view in a document: the picture, its description, both, or both with a table of the elements it exposes (`dhf/diagram-embed.ts`, shared with Architect). Both forms are checked alike; an unknown option, a bad value or a `ref` that names no view in the model is reported, in every include mode. Template lint checks `{{diagram:…}}` options.
- **Added.** DHF templates read an optional `category` and `standard`, and a saved project template keeps its `category`, `standard`, `header`, `footer` and `logo`. `dhf:asset:save` stores an uploaded logo under `assets/branding/`, and the Word export draws the cover and header logo, a running header and a footer with page fields. `memoTemplates` in `memo.user.yaml` or `memo.package.yaml` hides or shows MEMO's built-in templates.
- **Added.** A viewpoint in a `MemoViewpointCategory` takes the id `<idPrefix>-<idCode>`; a nested viewpoint takes its parent's category. A bad code, a code with no category or two viewpoints with one id is a model error, and every viewpoint in a category is listed, with views or not.
- **Added.** A `VirtualSystem` roots a workspace (scope `virtual`) that takes in every workspace it names. Each workspace lists its `parents`: the system of systems it is part of and the virtual systems that name it.
- **Added.** `operationalTree` and `useCaseListView` give pages their use-case data: a use case's includes, realizing workflows, scenarios and steps, and the Use Cases explorer's list folded by the kinds the ontology declares under `UseCase`.
- **Added.** `memo.user.yaml` keeps `foldedSections`, `hiddenSections` and `sectionOrder` for the dashboard sections a person folds, hides and orders.
- **Fixed.** A project's own subtype of an extension's kind carries that extension (`extensionOf` walks the specialization chain, as `colorOf` does).
- **Fixed.** A variant is a composite usage: the variants of gastric-bypass-variants kept no `composes` edges, because SysIDE leaves `isComposite` off them as it does off a `ref part`.
- **Changed.** The dev server checks a build through `assessBuild` (`operations/model-assessment.ts`), and the Home's numbers are counted by `healthNumbers` (`model/model-health.ts`), with `idsInWorkspace` and `validationForWorkspace` moved there from Architect. `healthTrend` gives a number's change and line from a history of them.
- **Fixed.** Completeness averaged from its layers read a field the report does not have; it reads each layer's percentage.

- **Changed.** The default compiler, used when no project, user setting, environment variable or flag names one, is SysIDE Pro (`syside`) where it is installed, and OpenSysML otherwise. Architect's Compiler control names the two SysIDE Pro and OpenSysML.
- **Changed.** OpenSysML 0.13.0, from 0.10.0. Since 0.11.0 the service names the standard-library elements a model references beside the API JSON rather than in it; MEMO reads them there, so quantity kinds, `start`/`done` successions and realizations that reference the library resolve as before. A decision's `else` branch keeps its `[else]` label, now that the service writes the decision in as its source, and a feature the service leaves unresolved by name (a chain onto a calculation's result, as in `ScenarioSuccess`) is read again, so the roll-up calculations give the same numbers as before.
- **Added.** The change impact report lists each removed relationship with its two ends (`removedLinks`), which a drawing can no longer mark. Architect: change marks read Added, Changed, Affected and Holds a change; the Realization read view draws, filters, marks and exports like the other read views; saving a used definition asks only for an attribute its usages inherit, listing each user as a link; a downloaded diagram carries only the styles it uses.
- **Added.** The rule language reads `owningType` (the element that owns the current one), `typedUsages` (the usages a definition types) and `traced()` (everything reached over the ontology's trace relations, either way). A rule may declare a `subjectCondition`, and a finding carries its rule's `fix`, in `memo validate --format json` too.
- **Fixed.** An untyped usage, or a usage typed only by its metaclass (`action`, `connection`, `interface`), is a subject of rules about that metaclass. An untyped `connect`, named or not, is a rule subject named by its ends.
- **Fixed.** `memo validate --workspace` and the method guide judge a connection when both its ends are in the workspace; before, no workspace held a connection, so its findings never showed there.
- **Fixed.** AR-IBD-001 counts a `bind` from an outer port to an inner part's port as that part's connection, and the parts between.
- **Fixed.** Architect: each open item offers its rule's fix, and a rule with none offers to open the element. A layer lists the rules its method steps name and no rule another layer's steps name; any other rule shows where its subject's kind belongs, and a connection where its ends belong. Realization no longer repeats Implementation's software rules, CR-MED-022 shows on Logical, and the header counts items under rules.
- **Fixed.** Architect: an untyped `connect` between two parts is offered Make precise.
- **Fixed.** `memo toolchain check` on a folder of projects checks a library installed from one of them (in another's `memo_packages/`) once, as that project, instead of declaring its packages twice. The SysIDE gate fails if such a copy differs from the project it installs.
- **Fixed.** `memo validate --format json` reports, on each finding, the attributes and relations its rule reads, which the Yes / No and Create and link fixes write.
- **Added.** Architect: Realization's Edit page links a processing node to the board or assembly that hosts it (`hostedBy`), where Allocate to… for an unhosted node lands.
- **Fixed.** Architect: a primary button on a read view (Allocate to…, Realize by…) was white on white.
- **Changed.** Architect's deployment workbench links any software item to a deployment unit, not only a module.
- **Fixed.** Writers name an element by the shortest name that resolves where the statement is written (`server/reference-names.ts`): an end, a `perform`, a subject, an actor's value, an `include` and a dependency's ends, in the relationship, operational and function writers alike. A use case wrote `subject :>> supportingSystem : <pkg>::System`, a workflow link `connect <pkg>::w to <pkg>::u`, and "Start the function tree" on an existing function `#memo_…::FunctionalRoot dependency from <pkg>::S to <pkg>::f;` inside the package that owns both; they are now `: System`, `connect w to u` and `#FunctionalRoot dependency from S to f;`. A name an enclosing namespace or the statement itself would capture stays qualified (`actor cellOperator = shared::cellOperator`), and a dependency's ends are qualified names (`f::g`), never chains.
- **Fixed.** A link whose ends are features of two different definitions was written at package level, where it does not compile (SysML 2.0 §7.15.2; SysIDE accepted it). It is refused, saying why. The function writer's allocation and the operational writer's workflow link are placed by the relationship writer's `linkPlacement`, so every link is placed one way, and the function writer writes `allocate a to b;` like the others.
- **Fixed.** A new element in a file that cannot see its kind's short name was written with a `private import` beside it, inside a part body too. No writer adds an import now: the kind is written by its qualified name there (`kindTypeName`, replacing `kindImportFor`).
- **Fixed.** Saving an element (from the element page) regenerated its whole declaration: it dropped what the head said beyond the name and type (`part c : LogicalComponent :> component` lost `:> component`), wrote every attribute as `attribute redefines x = …` above `@MemoIdentity`, and respelled values it was not asked to change (`0 [milli*s]` as `0 [milli*second]`). An update now edits the declaration in place (`server/declaration-edit.ts`, shared with the operational writer's fields): the head keeps everything except a changed name, type, direction or conjugation, and only the attributes and doc whose value changed are rewritten, where they stand; a new one goes after the identity. The dev server tells the write what the model holds (`ElementWriteRequest.current`), so a value the model spells differently is left alone.
- **Changed.** Generated attributes (a new element, a CSV import) are written `attribute :>> x = …`, as the examples write them.
- **Fixed.** A connection written with what it carries (`attribute transportedItem`) put its body eight spaces in and its closing brace four past its opener.

- **Added.** `verifiedBy` is a relation the writer states. A requirement is written `verify x;` in the case's `objective` (made if missing); any other element is the case's subject, `subject verified : Base::Anything[*] = (x);`, since SysML's `verify` names only a requirement. A second verify of the same element, or a second subject, is refused.
- **Added.** A violation carries `relations`: the relations its rule's predicate navigates (`verifiedBy->size() >= 1`), so a client can offer to create what is missing.
- **Fixed.** A relation that names elements (not a connector) read an end that reaches an inherited feature (`robotCell.manipulation`, declared in `RoboticCell`) as its owner `robotCell`. It now reaches the feature, so `ScopedTo` places an item in that system's scope.
- **Added.** `element:source:request` reads one element's declaration (its file, text and lines, located through the selected compiler's outline), and `element:source:save` replaces it, checked by the compiler and refused when the file changed since it was read; `preview` only says what it would write. A dependency's declaration is read-only and shown with its whole file.
- **Added.** `RelationshipCreateRequest.preview`: a relationship create can be previewed like an element write.
- **Added.** `registries.kinds[].attributes`: the attributes each kind declares, with the type's qualified name, how a value is entered (`valueKind`: enum, boolean, string, integer, real, quantity, other), the declared multiplicity (none declared is `1..1`, as the ontology writes `[0..1]` when optional), the doc, and for a quantity its reference unit and dimension, read from the library's ISQ value types. `kindAttributes` (browser) lists a kind's own and inherited attributes, nearest first.
- **Added.** A violation carries `attributes`: the subject's attributes its rule's predicate reads (`attributes.acceptability`), so a finding can be shown on its field.
- **Fixed.** An attribute value that is an enumeration literal needing quotes (`NeedKind::'stakeholder'`) or a quantity (`100 [milli*s]`) was written as a string. A stale preview no longer broadcasts an edit conflict.
- **Added.** A write can be previewed: `element:create`, `element:update` and `relationship:create` take `preview: true` and answer with `preview` (each file the write would change as a unified diff, and whether the selected compiler accepted it), writing nothing and recompiling nothing. Every writer runs as for a real edit; its file writes are recorded instead (`previewWrites` in `server/source-writes.ts`, now the one `atomicWrite` every writer uses).
- **Added.** The functional-flow writer takes `steps[].passes` (`{ itemId }` or `{ newItem }`): what a step hands to the next. It writes a functional exchange beside the succession, `flow <aToB> : FunctionalExchange from stepA.<out> to stepB.<in>`, adds the `out`/`in` parameters the two functions lack and defines a new item as an `InterfaceItem` in the flow's package, every file in one checked change. An exchange that still joins the same two steps with the same item is kept as written. A flow whose exchanges are not one per arrow between consecutive steps is refused, never trimmed.
- **Added.** `functionalFlowSteps(...).steps[].passes` (the exchange to the next step and its item), `exchangeItem` (what a flow carries: its `of`, else its parameters' item type), `functionalLinks` (every exchange between two actions, and every succession between two steps of a functional flow that no exchange joins, marked order only) and `exchangeItemDefinitions`, in the browser entry.
- **Added.** `functionTrees(...)[].allocatedInside`: the systems a function of the tree is allocated inside, at any depth. It never makes the tree that system's.
- **Changed.** "Start the function tree" (`operation: 'root'`) names the top function from the given name; without one it is still `rootFunction`.
- **Fixed.** Saving a reordered functional flow wrote its members four spaces in and its closing brace in the first column, and named a function in the flow's own package by its package.
- **Added.** `whereUsed(...).usages`: the parts and items typed by a definition (ports are listed in `ports`).
- **Added.** The change impact report's `changedLinks`: the working model's links added or changed, by id, so a drawing can mark them.
- **Changed.** A connection, interface or binding is written in the lowest part that holds both its ends, naming each end from there (`interface i : T connect a.p to b.q;`, `bind p = a.q;`). This now covers ports at any depth, not only two parts of one part. Where that part's declaration cannot hold it, and when an existing one written elsewhere is updated, the ends keep their full paths.
- **Fixed.** Editing a port (its label, say) rewrote its declaration without `in`/`out` or `~`; an update now keeps both unless it states them.
- **Added.** `bind` is a relation the writer can state: a language-native entry in the relationship registry beside `succession`, labelled Binding, written `bind <outer> = <inner>;`, both ends ports.
- **Added.** A relationship create request may give the `name` to declare (`interface deliveryCommand : …`); a name that is taken, or not a name, is refused.
- **Added.** An element write may give a port a `direction` and type it `conjugated` (`in port p : ~Sig;`).
- **Added.** A relationship end typed by a conjugate (`end consumerPort : ~LogicalPort`) is carried as its port type with `conjugated: true`; before, it read as untyped.
- **Changed.** A connection whose two ends are parts of one part is written in that part, naming them as it does (`connection c : T connect a to b;`), as a succession is written in its action. A connection at a port, or between parts no one part holds, is written as before.
- **Added.** `registries.relationships[].isConnector`, from the ontology's `isConnector`, beside `isTrace`; and `notationFor` in the browser entry, so a client offers only what the writer states as a connection.
- **Fixed.** A reference three or more steps deep (`allocate f to robot.control.mapper`) stopped at the second step, silently, when the second was declared in the definition that types the first; each step now looks in the usage's own body before its types.
- **Fixed.** Every unnamed `interface : T connect a to b;` in a package took the same id, so all but one were lost; each now takes an id settled from its type and ends, like an unnamed connection.
- **Added.** `registries.kinds[].color`: the colour the ontology's `KindRendering` gives a kind, resolved through its supertypes (`KindRegistry.colorOf`). Every application reading the model draws a kind alike.
- **Removed.** `LAYER_COLORS`, memo-tools' own layer palette. A layer the ontology gives no `LayerRendering` has an empty `color`, and a client draws it in the colour its kinds share.
- **Added.** `ValidationResult.ruleResults`: for each rule the ontology evaluates, the subjects it judged and how many failed, so a report can say satisfied, partly or not met (`ruleStatus`). `memo validate --format json` includes it.
- **Added.** `element:move-package` takes `targetPart`: the element's declaration moves into that part's body, which is how a loose part is placed in its tree. Every relationship that names the element, or anything inside it, is re-pointed in the same write (a feature path such as `pkg::device.sensors.motor`, or the qualified name where a dependency needs one), and a view's quoted id follows it. A reference that cannot be re-pointed refuses the whole move; all files are checked together and written all or none. `rewriteReferences` is the text edit, beside `elementPath`.
- **Added.** The guide's layers carry `treeKinds` and `placedBy`.
- **Fixed.** The outline source Architect writes through checked a multi-file edit one file at a time, so an edit valid only together (a compiler rename across files, a move with its references) was refused. It now checks all the files together.
- **Added.** `memo.user.yaml` keeps `hiddenLayers` (method layers a person hid from Architect's sidebar, by declared name) and `openGroups` (the sidebar groups they opened; nothing else opens on its own).
- **Added.** A kind an extension declares names its extension (`extension: { name, label }` on the kind registry and on `registries.kinds`): the extension's folder and the label its package's `@MemoIdentity` states.

- **Changed.** A system's function trees are the top functions given to it directly: its `FunctionalRoot`, or an allocation of the top function to the system's usage. A function allocated further down no longer makes the whole tree the system's. Setting up a tree no longer adopts or references other functions on its own. `functionalStructure` returns the system's `trees` and their `members`; `treeMembers` lists a tree's functions.

## 0.24.0

- **Breaking, from the ontology.** The guide reads a task's allocation kinds as a list, `allocationKinds`. Creating a component function checks its component against the kinds the client sends from the method's realization task, not a fixed `LogicalComponent`.
- **Breaking.** The MCP server's `memo_create_element`, which wrote straight to the source, is gone. With `--write` the server offers the Model Assistant's `propose_*` tools instead; a proposal waits in `memo.ai-proposals.json` (git-ignored) until it is applied in Architect.
- **Fixed.** `memo_validate` over MCP, `memo ask`, `memo dhf`, the DHF drafter, the plugin command and a static viewer's snapshot run the project's effective rule set (`validateProject`), the one `memo validate` and Architect run; before, they ran without the project's rules.
- **Fixed.** `memo-architect mcp init` registers `memo-architect mcp`; it registered a `memo mcp` command that does not exist. Applying an approved relationship proposal no longer fails for want of a source precondition, resolves an element applied earlier by its qualified id, and writes a new element beside the elements of its kind.
- **Added.** MCP tools: `memo_guide`, `memo_allocation`, `memo_interfaces`, `memo_change_impact`, `memo_views`, `memo_systems` and `memo_select_system`; `memo_trace` goes upstream; `memo_validate` narrows to an element or a rule; answers link into the running Architect. A prompt for each method step, and the model as resources (`memo://ontology`, `memo://guide`, `memo://element/{id}`). `propose_update_view` for a hand-curated view.
- **Added.** `mcp/clients.ts` connects Claude Code, Cursor and VS Code with no machine path, and checks a connection by running its entry; `memo-architect init` connects all three read-only.
- **Added.** `memo-architect check-change --base <ref>`: what a change reaches, breaking interface changes, releases needing a new release and new findings, failing on what `--fail-on` names.
- **Added.** `agentIndex` and `agentModelMarkdown`: the model as `llms.txt` and `model.md`.
- **Changed.** The Anthropic provider streams, caches the conversation prefix, allows 16000 output tokens and sends each turn back as returned, thinking included. The default model is `claude-opus-5-5`.
- **Added.** `featuresOff` in `memo.user.yaml` and a project's preferences; `userSetting` and `setUserSetting` for a per-machine value outside the toolchain block.

## 0.23.0

- **Breaking, from the ontology.** A model that types an element by `SystemUseCase` or `SystemWorkflow`, or sets a workflow's `entryCondition` or `completionCondition`, fails to compile: the types are `OperationalUseCase` and `OperationalWorkflow`, and the conditions move to the scenario. An element's operational level is `clinical` or `operational`. Ids keep their prefixes (`USE`, `WFL`).
- **Added.** The guide reads the method map from the ontology: its layers, the guided tasks in each, and the views each task opens. Whether a person is guided by Pathways, and the step they last opened, are kept in `memo.user.yaml`.
- **Added.** Writers for guided work: operational use cases, workflows, scenarios and steps edited in place, actors added or unlinked; function trees, functional flows and their realization; typed allocation usages written natively. A function allocated to a part that realizes a system is placed in that system.
- **Added.** A view's layout reads and writes label style and direction, and a label a person placed.
- **Fixed.** A cleared personal choice in `memo.user.yaml` overrides the project default instead of falling back to it.

## 0.22.0

- **Breaking, from the ontology.** A model that sets `name` or `description` on a concern definition fails to compile; the label is `@MemoIdentity` and the description is `doc`.

- **Added.** `memo` and `memo-architect` warn, and still run, when Node.js is older than the patched release of its line in the latest Node.js security announcement (`memo.nodeSecurity` in the package manifest; 26.13.1, 24.22.3 and 22.23.5 for November 2026).
- **Changed.** An element's display name is its `@MemoIdentity` label, else its declared name. Item, action and constraint definitions now take their label too, and a `name` or `title` attribute no longer stands in for one: a view or viewpoint is named the same way. A kind's and a relationship's label is the one the ontology states, not one derived from the identifier.

## 0.21.0

- **Breaking, from the ontology.** A model that types an element by `FunctionalAction`, `ActivityAction` or `ActivityFlow` fails to compile; type the step by its function instead. Fixtures are re-frozen for the removal and for `CR-ONT-105`.

## 0.20.3

- No changes to the tools. The version moves with `@memoarchitect/architect` and `@memoarchitect/ontology`, which pin it exactly.

## 0.20.2

- **Fixed.** `memo compile`, `memo validate` and `memo-architect lock` failed with OpenSysML on a large project (`parse binary: Cannot create a string longer than 0x1fffffe8 characters`). The service wrote the project's api-json as one string, which passed Node's limit at about 512 MiB. The project's documents are now converted ten at a time, and a batch that is still too large is halved. The result is the same model. Compact api-json stays off: it needs a newer OpenSysML, and 0.12.1 compiled the same project far slower, which is open on the board.

## 0.20.1

- **Project defaults.** A `preferences:` block in `memo.package.yaml` sets team defaults for Architect (`role`, `workspace`, `explorerSplit`, `features`, `packageFolders`). Each key a person sets in `memo.user.yaml` replaces the project's value, and `features: []` opts out of every default feature. Saving leaves out a choice equal to the project default, so the person keeps following the team.
- **Delete a package with its contents.** `package:delete` takes `deleteContents: true` and removes the whole declaration, nested members included, with a warning that references from other files are not rewritten. Without the flag the members are still lifted into the enclosing package.
- **Viewpoints name their declaration.** `ViewpointDTO` carries `elementId` and `writable`, so a client can delete an authored viewpoint through the element delete. A library's viewpoint is `writable: false`.
- **Fixed.** The OpenSysML service Architect and `memo compile` share was closed after 60 seconds even in the middle of a call. A compile whose conversion ran past that failed with `http/2 stream closed with error code CANCEL`. The service now closes only when idle.

## 0.20.0

- **Breaking.** Follows the ontology: `minValue`, `maxValue` and `signalRange` are gone and `bitRateBps` is a quantity, so a model that sets the old forms fails to compile.
- **Diff.** A changed link is reported: what it carries, its kind, ports, guard and attributes. So is a changed action parameter, an attribute's multiplicity and an enumeration's members. Model Diff, Releases and Impact all use this.
- **Breaking-change verdicts.** `contractChanges` says whether a change to an item, port or interface is breaking, compatible or cannot be judged, and who is affected. A change it cannot judge is reported, never dropped.
- **Where used.** `whereUsed` lists a definition's producers, consumers, flows, interfaces, ports and behaviours. `definition:history` follows one definition through every release to the working version.
- **Fixed.** `decide d; if ok then b; else c;` builds both branches, with `[ok]` and `[else]`.
- **Fixed.** Interfaces follow `bind` to a nested part, shown as via its parent's port, and report the real port on a compiled model.
- **Fixed.** An untyped part nested in a part or definition is built, so an interface to it is kept.
- **Fixed.** A multiplicity range such as `[0..1]` is read correctly under SysIDE, where it was taken for `[0..*]`, including on the ends of a relation.

## 0.19.0

- **Ids.** A `MemoActor` takes the `ACR` family, not `MEM`.
- **Ids.** A view keeps its number. `INT-7` is recorded in `memo.identity.yaml` as an element's short id is, so adding or removing a view leaves every other view's number alone, a new view takes the next free number, and a retired number is never handed out again. A project's first build records the numbers its views have then. `memo ids rebase` repairs view numbers two branches both handed out.
- **Favorites and recents.** `memo.user.yaml` keeps a person's favorites (an element, a view, a viewpoint, a package, or a type folder) and the views and elements they opened last, at most ten each.
- **Fixed.** A view declared in a new file is written once, whole. Architect wrote the file's package first and the view into it after, which cost a compile to outline the half-written file and a second rebuild for every client.
- **Fixed.** A system's workspace holds every usage of its definition, not only a top-level one. A product imported with `ScopedTo` a constituent slot of the system of systems (`plant.pump`) was only in the system of systems, so a trace scoped to the system showed its items without titles and without links.

## 0.18.0

- **Breaking.** Follows the ontology: a requirement's `statement` is gone, so a model that sets it fails to compile; write `doc` instead.
- **Shorter SysML.** `connect a to b` takes each end's name from the relation definition by position, and Architect, the generator and the EA and Cameo importers write it. `allocate a to b;` is written as an allocation, not a connection.
- **Successions.** A succession between two steps is written in the action that owns them, and it records where it is, so a step can be placed between two others.
- **Relations.** `isTrace` is read from the ontology. Rule scopes on a relation's ends are reported to Architect, and computing them no longer adds seconds to each rebuild.
- **Layout.** Automatic routes are stored in typed fields, and an anonymous connection's id comes from what it connects, so a saved route stays on its connection.
- **Fixed.** `memo export json`, `interfaces` and `anatomy` read only what the project's `include` names. Before, they read every `.sysml` file under the project folder.
- **Fixed.** `memo toolchain check` reads the libraries a project keeps in its own `memo_packages/`, such as a generated anatomy.

## 0.17.1

- **`memo evaluate` under OpenSysML.** A reference in a calculation body that OpenSysML leaves as a name (`{ "@ref": "inner" }`) is read, and an unnamed redefinition (`:>> num`) takes the name of the feature it redefines. Before, every roll-up and trade study evaluated to nothing or to `NaN` under OpenSysML.
- **AI authoring.** The diagnostics sent back to repair a draft are about the draft. A warning in a library the project imports is not the draft's to repair, and counting it made a valid draft take another attempt.

## 0.17.0

- **Operational levels (tools).** The model carries `operationalLevels`; a definition is at the level its usages are, and a usage's type is resolved by classifier or written name. Short ids keep their families for level-typed use cases and workflows. DHF kind lists name the level kinds.
- **Views.** `expose` reaches the action a scenario performs, not one a step subsets; `perform` is followed only within a layer. `variantOverlay` adds per-step rows for each variant that refines a base step.
- **Calc evaluator.** Adds predecessors and successors, `max`, `min` and `reduce`.
- **Layout.** Statements are shorter, routes come last, and each new view has its own file.
- **Breaking.** Follows the ontology: `UseCaseKind::clinical` is `UseCaseKind::care`, and the four removed workflow members fail to compile.

## 0.16.5

- **Saved layouts (tools).** A port, or a port wall, that a view's layout names by its declared name is matched to the port it names. Before, an authored boundary-port position was ignored and the port fell back to automatic placement.
- **IBD (architect).** A connector to a connector-typed port reaches it: the pins' body carries the handles a plain port has, and a flow written to `connector.pin` ends on that pin. Before, every connector to a connector-typed port failed to draw. A saved connector route whose ends no longer meet its ports is routed again instead of hanging in empty space.
- **Diagram toolbar (architect).** The IBD routing controls are icon tiles in the toolbar's own grid, with an opt-in compact mode that hides the group captions.

## 0.16.4

- **`memo evaluate`.** Evaluates a project's calculations and scores its trade studies. The calculations are the ontology's own roll-ups of time, cost and success, read from their bodies: the SysML standard library's functions and operators are implemented, and one that is not fails with its name. Units follow the library's own conversions (`scripts/generate-si-units.mjs`), so minutes and hours add and a rate times a duration is an amount.
- **Builder.** A package-level unit declaration (`attribute <EUR> euro : CurrencyUnit;`) and an analysis case (a `TradeStudy`, its alternatives as `hasSubject` edges) are elements. An untyped `variant part` is an element of its variation's kind. A `perform` of an untyped functional-chain step is no longer an end-kind finding.
- **Validator.** `AR-IBD-001` does not judge the variants of a variation.
- **Gates.** The SysIDE gate and the import check include an example's own generated library.

## 0.16.2

- **Views and viewpoints.** `convert` files a view under the one viewpoint it traces to. It now reads every `viewpointDefinition` in a file, not the first, so a file of views for different viewpoints is no longer misplaced. A view that traces to several viewpoints, or to none, goes under `viewpoints/shared/` (it was `unassigned/`); a view that traces to none still warns (`unclassified-view`). `convert` carries `memo.identity.yaml` with the packages it renames, so a moved element keeps its short id and uuid, and a package outside the project's namespace keeps its name.
- **Pinned builds.** A family whose `systems/` folder sits under `catalog/` (the layout `convert` produces) is found by the build that pins its systems.
- **Validator.** `memo toolchain check` prints OpenSysML warnings without failing on them; SysIDE warnings still fail it.
- **Screen captures.** The dev server serves captures kept under `model/catalog/artifacts/assets/`. An authored id is written as `@MemoIdentity { :>> providedId }`, and a create can name the part it belongs inside, so a region is declared inside its screen.
- **Constraints and quantities.** A model's own constraints are evaluated (`MC-001`); a quantity is read as a number from the library's unit source and keeps its units and its rational point.
- **Export.** The Word export is a real `.docx` with the diagram pictures embedded, and the HTML export carries them too.
- **Build.** The repository's own scripts run as Node, so they work on macOS, Linux and Windows.

## 0.16.0

- **SysIDE 1.0.** `compiler: syside` works with SysIDE 1.0.0 as well as 0.10.x. Stage 1 reads both Python APIs (1.0 renamed `user_docs` and `stdlib_docs` and dropped `Diagnostic.full_message`), and the validator's default `diagnose` scope is `project` on 1.0, because 1.0's `all` also fails SysIDE's own bundled standard library. An explicit `toolchain.syside.diagnose` still wins. With 1.0, a diagnostic from stage 1 has no source snippet.
- **Finding SysIDE's Python.** The interpreter that `uv tool install syside` creates is now one of the places MEMO looks.
- **Docs.** New pages: Install and Configure SysIDE, Install and Configure OpenSysML.

## 0.15.3

- **Ids.** A usage's id is its definition's id plus a number of its own, and every element carries `displayId` and `idFamily`; ids rebase renumbers usages, and opening a project under a new version migrates its ids.
- **Matrix views.** Derive, declare, update and size traceability and DSM matrices, scoped to a system, with named groups in DSM views.
- **User preferences.** The experimental features a person switched on, and `packageFolders`, are kept per person (the latter only when off).

## 0.15.2

- **A display id's family belongs to the ontology.** A project definition is registered as a kind, so an element typed by one used to mint a family from the first word of the definition's own name (`HospitalEpRecordingSystemExternal` gave HSP). The family is now the ontology kind the element descends from. A definition that declares `@MemoKind { :>> idPrefix = "…"; }` (ontology 0.15.1) extends the ontology with a family of its own, and so does what is typed by it. Elements that were in the old families get new ids in the new ones, so review the `memo.identity.yaml` diff after `memo validate`.

## 0.15.0 (experimental release)

This release adds support for the OpenSysML compiler alongside SysIDE. The OpenSysML path is new and has had less use. The next version will be more stable.

### Breaking

- **`memo` and `memo-architect` are split.** `memo` compiles, validates, packs and checks the toolchain; everything else, including `init`, is `memo-architect`. A retired command exits with an error naming its replacement. `memo package` is replaced by `memo pack` (a SysAnd KPAR) and `memo-architect import kpar`.
- **One verb to create a thing.** `memo-architect new package|requirement|rule|kind|plugin` replaces `create-package`, `req new`, `rules new`, `ontology add-kind` and `plugin create`; the flags are unchanged except `req new --template`, which is `new requirement --pattern`. `memo-architect sysand publish` (a dry run) is `memo publish`. Each old name fails naming its replacement for one release.
- **The project names its compiler** with `toolchain.compiler`. A person overrides it for themselves in their user settings; tool paths are found automatically and are rejected in a checked-in project file.
- **One project skeleton; no `--template`.** `memo-architect init` copies the one skeleton the ontology's manifest names (`init.template`), and `--example <id>` starts from a copy of an example. `--template` and the template list in `init --list` are gone.
- **A methodology's selection is its package's public imports.** The resolver reads which imports are public from the stage 1 handoff and selects the public-import closure of the packages declaring the methodology chain, plus what the binding's package publicly imports; the ontology's `includedLayer`, `includedModule` and `includedExtension` are no longer read. The `unavailable-module`, `unavailable-layer` and `missing-extension` diagnostics are gone (a misspelled import fails stage 1 instead), and `shared-methodology-package` is new. For library callers: `resolveEffectiveMethodology` takes the package → public-imports map (`NativeProjectResolution.publicImports`) in place of the available-package set; `EffectiveMethodology.selectedPackages` and `EffectiveScope.packages` replace the layer and module lists; `isKindInScope` and `filterKindsInScope` are removed.
- **Rules read the new trace.** The loader reads `#EnforcesClause` dependencies. Ontology 0.13.x and earlier, which use `ref enforces`, no longer show clause traces.

### Added

- `memo validate --rules --rules-obligation <required|recommended|bestPractice>`; `new rule --obligation` and `--enforces` write the new forms. A new-rule request from Architect may carry an `obligation`.
- Stage 1 converts only the documents an edit reached and stores them compressed. With OpenSysML 0.10.0 or later the compact API JSON format is used where the service offers it.
- `memo-architect convert` also writes the `memo.package.yaml` a converted project needs to load, and its warning names the methodology the old `memo.config.yaml` pinned. A new guide, [Convert an Old Project](tasks/convert.md), documents what it changes and what it leaves to you.
- `memo pack` builds a SysAnd KPAR from the declared sources only, not from examples or the ontology. A package's `.project.json` lists the packages its sources import as `urn:kpar:<package>` usages with a `^version` constraint (an extension lists the ontology, and any other extension it imports). `memo-architect sysand publish` (a dry run) stages exactly what `memo pack` stages, so it reports the real version and the same file set; before, it reported every version as 0.0.0.

- `memo prune` removes the cached pinned worktrees (`.memo/pinned/`) and assemblies (`.memo/assembled/`) not used lately: `--keep <n>` (default 5 of each) and `--dry-run`.
- `memo.lock.yaml` records the dependencies a build used: the range, the version found and a checksum of the package. `memo lock` writes the section; `memo validate`, `memo dev` and `memo compile` (including `--at`, against that commit's own lock) refuse a build that resolves another version, a changed package or a dependency the lock never saw. A lock without the section is not checked for dependencies.
- `memo-architect ids rebase` renumbers two sibling branches' duplicate short ids, tells an authored `providedId` the branch added from the target's by a diff, and follows a mention of a renumbered id in a new file that declares the element.

### Fixed

- `memo --version` reports the installed version (it printed 0.6.7).
- A view's display statements are written beside its other `attribute :>>` statements, not at the top of the body.
- `allocate`, `satisfy` and `verify` through a usage typed by a definition (`allocate fn to pump.motor`) end on the nested part the definition owns, not on `pump`. Connector ends are unchanged.
- Each dev server takes its own HMR port. A second server found 24678 taken, logged a port error, and its page kept failing to connect.
