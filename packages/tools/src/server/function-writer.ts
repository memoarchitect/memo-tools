import { canonicalFunctionId, type FunctionalWriteContext } from '../model/functional-work.js';
import { ontologyNamesShortened, projectDefinitionNames } from './package-source.js';
import { usageNameFor } from '../model/naming.js';
import { layoutBlindRevision } from '../model/view-layout-block.js';
import type { SourceOutline } from '../authoring/source-outline.js';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import type { MemoModelDTO } from '../model/semantic.js';
import { indexKinds, kindConformsTo } from '../model/relationship-legality.js';
import type { OutlineSource } from '../authoring/outline-source.js';
import { appendMembers } from './source-members.js';
import { functionalStructure, functionTrees } from '../model/functional-structure.js';
import { commitSource } from './persistor.js';
import { linkPlacement } from './relationship-writer.js';
import { referenceName } from './reference-names.js';

export type FunctionContext = FunctionalWriteContext;
/** Create/associate the distinguished system function, optionally adding an allocated child, in one checked edit. */
export async function createFunction(
    projectRoot: string, model: MemoModelDTO, context: FunctionContext, name: string,
    outlines: OutlineSource, expectedFile: string,
): Promise<{ success: boolean; elementId?: string; filePath: string; sourceFiles?: string[]; error?: string }> {
    try { return await createFunctionSource(projectRoot, model, context, name, outlines, expectedFile); }
    catch (error) { return { success: false, filePath: expectedFile, error: error instanceof Error ? error.message : String(error) }; }
}

async function createFunctionSource(
    projectRoot: string, model: MemoModelDTO, context: FunctionContext, name: string,
    outlines: OutlineSource, expectedFile: string,
): Promise<{ success: boolean; elementId?: string; filePath: string; sourceFiles?: string[]; error?: string }> {
    const fail = (error: string) => ({ success: false, filePath: expectedFile, error });
    const system = model.elements[context.workspace];
    const registry = indexKinds(model.registries?.kinds ?? []);
    const conforms = (id: string, kind: string) => !!model.elements[id] && kindConformsTo(model.elements[id].kind, kind, registry);
    if (!system || !model.workspaceMembership?.workspaces.some(workspace => workspace.root === system.id)) return fail('Choose a current system or system of systems.');
    const roots = model.relationships.filter(edge => edge.type === 'functionalRoot' && edge.sourceId === system.id);
    if (roots.length > 1) return fail('This system has more than one functional root; resolve the duplicate associations first.');
    let root = roots[0] ? model.elements[roots[0].targetId] : functionalStructure(model, system.id).root;
    if (root && (root.isDefinition === true || !conforms(root.id, 'SystemFunction'))) return fail('The functional root must be a system function.');
    const systemMembers = functionalStructure(model, system.id).members;
    const operation = context.operation ?? (context.componentId ? 'component-function' : 'root');
    const systemFunction = context.systemFunctionId ? model.elements[canonicalFunctionId(model, context.systemFunctionId)] : undefined;
    if (context.systemFunctionId && (!systemFunction || systemFunction.isDefinition || !conforms(systemFunction.id, 'SystemFunction') || !systemMembers.has(systemFunction.id))) return fail('Choose a system function in this system.');
    const existingImplementation = context.componentFunctionId ? model.elements[context.componentFunctionId] : undefined;
    if (context.componentFunctionId && (!existingImplementation || existingImplementation.isDefinition || !conforms(existingImplementation.id, 'ComponentFunction') || !systemMembers.has(existingImplementation.id))) return fail('Choose a component function in this system.');
    const component = context.componentId ? model.elements[context.componentId] : undefined;
    if (context.componentId && (!component || component.isDefinition || !(context.componentKinds ?? []).some(kind => conforms(component.id, kind)) || !model.workspaceMembership.membership[component.id]?.includes(system.id))) return fail('Choose a software or hardware component inside the selected system.');
    if ((component || operation === 'system-function') && !existingImplementation && !name.trim()) return fail('Name the component function.');
    if (operation === 'root' && root) return { success: true, elementId: root.id, filePath: root.file, sourceFiles: [] };
    if (operation === 'root' && context.rootFunctionId) return adoptFunctionTree(projectRoot, model, system, context.rootFunctionId, outlines, expectedFile, roots.length > 0);
    const { candidates, adoptable } = functionalStructure(model, system.id);
    if (!root && adoptable) root = adoptable;
    const parent = operation === 'system-function' && root ? model.elements[canonicalFunctionId(model, context.parentFunctionId ?? root.id)] : root;
    if (operation === 'system-function' && (!root || !parent || parent.isDefinition || !conforms(parent.id, 'SystemFunction') || !systemMembers.has(parent.id))) return fail('Set up the parent function, then choose a function in this system.');
    const home = existingImplementation ?? (operation === 'system-function' ? parent! : root ?? system);
    if (home.file !== expectedFile) return fail('The functional root changed; reload before creating the function.');
    if (home.provenance && !home.provenance.declaration.writable) return fail('The functional root source is read-only.');
    const absolute = resolve(projectRoot, home.file);
    const rel = relative(realpathSync(projectRoot), realpathSync(absolute));
    if (rel === '..' || rel.startsWith(`..${sep}`)) return fail('Function source is outside the project.');
    if (!home.package) return fail('The function needs a named source package.');
    const source = readFileSync(absolute, 'utf8');
    const outline = await outlines.outline(home.file, source);
    const unique = (parent: string, requested: string) =>
        usageNameFor(requested, candidate => Boolean(model.elements[`${parent}::${candidate}`])) ?? 'function';
    let newRootBody: string | undefined;
    let rootId = root?.id;
    let childId: string | undefined;
    const childParent = operation === 'system-function' ? parent! : root;
    const childName = unique(childParent?.id ?? `${home.package}::rootFunction`, name.trim() || 'componentFunction');
    const child = !existingImplementation && (component || operation === 'system-function') ? `action ${childName} : memo_architecture_functional_functions::${operation === 'system-function' ? 'SystemFunction' : 'ComponentFunction'} {\n    @memo_core_common::MemoIdentity { :>> label = ${JSON.stringify(name.trim())}; }\n}` : '';
    if (!root) {
        // "Start the function tree" names the top function; otherwise it is the system's function.
        const rootLabel = operation === 'root' && name.trim() ? name.trim() : `${system.name} function`;
        const rootName = unique(home.package, operation === 'root' && name.trim() ? rootLabel : 'rootFunction'); rootId = `${home.package}::${rootName}`;
        // Perform references keep existing declarations and qualified identities intact.
        const performances = candidates.map((element, index) => `perform action responsibility${index + 1} : memo_architecture_functional_functions::SystemFunction :> ${referenceName(model, element.id, { at: home.package!, source })} { @memo_core_common::MemoIdentity { :>> label = ${JSON.stringify(element.name)}; } }`).join('\n');
        const members = [`@memo_core_common::MemoIdentity { :>> label = ${JSON.stringify(rootLabel)}; }`, performances, child]
            .filter(Boolean).flatMap(text => text.split('\n')).map(line => `    ${line}`).join('\n');
        const body = `action ${rootName} : memo_architecture_functional_functions::SystemFunction {\n${members}\n}`;
        newRootBody = body;
    }
    if (existingImplementation) childId = existingImplementation.id;
    else if (component || operation === 'system-function') childId = `${operation === 'system-function' ? parent!.id : rootId}::${childName}`;
    // A dependency names its ends by qualified name, the shortest that resolves in this package; one written by this
    // same edit is not in the model yet, and is in this package.
    const named = (id: string) => model.elements[id]
        ? referenceName(model, id, { at: home.package!, source }, 'qualified') : id.slice(home.package!.length + 2);
    const additions = [!roots.length ? `#memo_architecture_functional_functions::FunctionalRoot dependency from ${named(system.id)} to ${named(rootId!)};` : '',
        systemFunction && childId && !model.relationships.some(edge => edge.type === 'realizes' && edge.sourceId === childId && edge.targetId === systemFunction.id) ? `#ModelingMetadata::Refinement dependency from ${named(childId)} to ${named(systemFunction.id)};` : '',
    ].filter(Boolean).join('\n');
    const edits = new Map<string, { source: string; outline: SourceOutline; members: Map<string, string> }>();
    edits.set(home.file, { source, outline, members: new Map([[home.package, [newRootBody, additions].filter(Boolean).join('\n')]]) });
    if (child && (root || operation === 'system-function')) edits.get(home.file)!.members.set(operation === 'system-function' ? parent!.id : root!.id, child);
    const allocated = existingImplementation ? model.relationships.filter(edge => edge.type === 'allocatedTo' && edge.sourceId === existingImplementation.id) : [];
    if (component && allocated.some(edge => edge.targetId !== component.id)) return fail('This component function is already allocated elsewhere. Review its existing allocation first.');
    if (component && !allocated.some(edge => edge.targetId === component.id)) {
        // Placed and named like every other link (`linkPlacement`): inside the definition that features the component.
        const implementationId = existingImplementation?.id ?? childId!;
        const withChild: Pick<MemoModelDTO, 'elements'> = existingImplementation ? model : { elements: { ...model.elements, [implementationId]: {
            id: implementationId, name: name.trim(), shortName: childName, kind: 'ComponentFunction', construct: 'action', layer: '', file: home.file,
            package: home.package, attributes: {}, parentAction: operation === 'system-function' ? parent!.id : rootId } } };
        const placed = linkPlacement({ sourceId: implementationId, targetId: component.id }, 'allocate', withChild);
        if (placed.error) return fail(placed.error);
        const featuring = placed.owner ? model.elements[placed.owner.id] : undefined;
        const targetFile = featuring?.file ?? home.file;
        const container = featuring?.id ?? home.package;
        if (featuring?.provenance && !featuring.provenance.declaration.writable) return fail('The component definition is read-only.');
        if (targetFile === home.file && context.componentSourceHash && layoutBlindRevision(source) !== context.componentSourceHash) return fail('The component source changed; reload before creating its function.');
        if (!edits.has(targetFile)) {
            const targetAbsolute = realpathSync(resolve(projectRoot, targetFile));
            const targetRelative = relative(realpathSync(projectRoot), targetAbsolute);
            if (targetRelative === '..' || targetRelative.startsWith(`..${sep}`)) return fail('Component source is outside the project.');
            const targetSource = readFileSync(targetAbsolute, 'utf8');
            if (!context.componentSourceHash || layoutBlindRevision(targetSource) !== context.componentSourceHash) return fail('The component source changed; reload before creating its function.');
            edits.set(targetFile, { source: targetSource, outline: await outlines.outline(targetFile, targetSource), members: new Map() });
        }
        const file = edits.get(targetFile)!;
        const site = { at: container, source: file.source };
        const allocation = `allocate ${referenceName(withChild, implementationId, site)} to ${referenceName(withChild, component.id, site)};`;
        file.members.set(container, [file.members.get(container), allocation].filter(Boolean).join('\n'));
    }
    const proposed = new Map<string, string>();
    for (const [file, edit] of edits) {
        const members = new Map([...edit.members].map(([container, text]) => [container, ontologyNamesShortened(edit.source, text, projectDefinitionNames(model))]));
        const updated = appendMembers(edit.source, edit.outline, members);
        if (updated === undefined) return fail(`A source container could not be located in ${file}.`);
        proposed.set(file, updated);
    }
    const others = new Map([...proposed].filter(([file]) => file !== home.file).map(([file, text]) => [resolve(projectRoot, file), text]));
    const committed = await commitSource(absolute, home.file, proposed.get(home.file)!, outlines, others, projectRoot, new Map([...edits].map(([file, edit]) => [resolve(projectRoot, file), edit.source])));
    return committed.success ? { success: true, elementId: childId ?? rootId, filePath: home.file, sourceFiles: [...proposed.keys()] }
        : fail(committed.error ?? 'The compiler refused the function.');
}

/** Make an existing top function this system's function tree: one FunctionalRoot dependency, written beside the function. */
async function adoptFunctionTree(
    projectRoot: string, model: MemoModelDTO, system: MemoModelDTO['elements'][string], rootFunctionId: string,
    outlines: OutlineSource, expectedFile: string, hasRoot: boolean,
): Promise<{ success: boolean; elementId?: string; filePath: string; sourceFiles?: string[]; error?: string }> {
    const fail = (error: string) => ({ success: false, filePath: expectedFile, error });
    if (hasRoot) return fail('This system already has a function tree.');
    const tree = functionTrees(model).find(candidate => candidate.root.id === rootFunctionId);
    if (!tree) return fail('Choose a top function: one that no other function contains.');
    if (model.relationships.some(edge => edge.type === 'functionalRoot' && edge.targetId === rootFunctionId)) return fail('Another system already has this function tree.');
    const root = tree.root;
    if (root.file !== expectedFile) return fail('The function changed; reload before choosing it.');
    if (root.provenance && !root.provenance.declaration.writable) return fail('The function source is read-only.');
    if (!root.package) return fail('The function needs a named source package.');
    const absolute = resolve(projectRoot, root.file);
    const rel = relative(realpathSync(projectRoot), realpathSync(absolute));
    if (rel === '..' || rel.startsWith(`..${sep}`)) return fail('Function source is outside the project.');
    const source = readFileSync(absolute, 'utf8');
    const outline = await outlines.outline(root.file, source);
    const site = { at: root.package, source };
    const dependency = ontologyNamesShortened(source, `#memo_architecture_functional_functions::FunctionalRoot dependency from ${
        referenceName(model, system.id, site, 'qualified')} to ${referenceName(model, root.id, site, 'qualified')};`, projectDefinitionNames(model));
    const updated = appendMembers(source, outline, new Map([[root.package, dependency]]));
    if (updated === undefined) return fail(`A source container could not be located in ${root.file}.`);
    const committed = await commitSource(absolute, root.file, updated, outlines, new Map(), projectRoot, new Map([[absolute, source]]));
    return committed.success ? { success: true, elementId: root.id, filePath: root.file, sourceFiles: [root.file] }
        : fail(committed.error ?? 'The compiler refused the change.');
}
