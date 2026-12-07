import { readFileSync, realpathSync } from 'node:fs';
import { definitionNameFor, usageNameFor } from '../model/naming.js';
import { resolve, relative, sep } from 'node:path';
import type { MemoModelDTO } from '../model/semantic.js';
import { functionalFlowFunctions, functionalFlowsInScope, functionalFlowSteps, type FunctionalWriteContext } from '../model/functional-work.js';
import { ontologyNamesShortened, projectDefinitionNames, projectDefinitionVisible } from './package-source.js';
import type { SourceOutline } from '../authoring/source-outline.js';
import { functionalStructure } from '../model/functional-structure.js';
import { indexKinds, kindConformsTo } from '../model/relationship-legality.js';
import { outlineNodes, bodyMembers } from '../authoring/source-outline.js';
import type { OutlineSource } from '../authoring/outline-source.js';
import { elementPath } from '../serializer/element-reference.js';
import { appendMembers } from './source-members.js';
import { commitSource } from './persistor.js';

/** Marks a declaration kept from the source, written back as it was. */
const RETAINED = '\u0000retained:';

/**
 * A flow owns performances of catalog functions; it never copies their declarations. Each arrow between two steps
 * is a succession, and an arrow that says what passes is also a functional exchange: a named `flow` typed
 * `FunctionalExchange` from the first step's `out` parameter to the second's `in` parameter, which say what it
 * carries by their item type. A missing parameter is added to the function, and a new item is defined beside the
 * flow's tree. Every file the change touches is checked and written together, or none is.
 */
export async function writeFunctionalFlow(projectRoot: string, model: MemoModelDTO, context: FunctionalWriteContext, name: string, outlines: OutlineSource, expectedFile: string): Promise<{ success: boolean; elementId?: string; filePath: string; sourceFiles?: string[]; error?: string }> {
    const fail = (error: string) => ({ success: false, filePath: expectedFile, error });
    try {
        const root = functionalStructure(model, context.workspace).root;
        if (!model.workspaceMembership?.workspaces.some(scope => scope.root === context.workspace)) return fail('Choose a system workspace.');
        if (!root && context.operation !== 'update-flow') return fail('Set up the system parent function first.');
        const flow = context.flowId ? model.elements[context.flowId] : undefined;
        if (context.operation === 'update-flow' && !flow) return fail('Choose an existing functional flow.');
        if (flow && (flow.isDefinition || !kindConformsTo(flow.kind, 'FunctionalFlow', indexKinds(model.registries?.kinds ?? [])))) return fail('Choose a functional flow.');
        if (flow && !functionalFlowsInScope(model, context.workspace).some(candidate => candidate.id === flow.id)) return fail('Choose a flow that belongs to or uses functions from this system.');
        const home = flow ?? root!;
        if (home.file !== expectedFile || (home.provenance && !home.provenance.declaration.writable)) return fail('Reload the writable flow source before editing.');
        if (!flow && !name.trim()) return fail('Name the functional flow.');
        const requested = context.steps ?? [];
        if (!requested.length) return fail('Choose at least one system function.');
        const catalog = new Map(functionalFlowFunctions(model).map(fn => [fn.id, fn]));
        if (requested.some(step => !step.stepId && !catalog.has(step.functionId))) return fail('Every new step must reference a project system function.');
        const absolute = realpathSync(resolve(projectRoot, home.file));
        const rel = relative(realpathSync(projectRoot), absolute);
        if (rel === '..' || rel.startsWith(`..${sep}`)) return fail('Flow source is outside the project.');
        const source = readFileSync(absolute, 'utf8');
        const outline = await outlines.outline(home.file, source);
        const flowName = usageNameFor(name, candidate => !flow && Boolean(model.elements[`${root!.id}::${candidate}`])) ?? 'functionalFlow';
        const flowId = flow?.id ?? `${root!.id}::${flowName}`;
        const current = flow ? functionalFlowSteps(model, flow.id) : undefined;
        if (current?.branching) return fail('This flow has branching or cyclic behavior. Use its full diagram editor to preserve that behavior.');
        const node = flow ? [...outlineNodes(outline)].find(node => node.key === flow.id) : undefined;
        if (flow && !node?.body) return fail('The flow body could not be located.');
        const members = node ? bodyMembers(node) : [];
        const stepNodes = new Map((current?.steps ?? []).map(({ step }) => [step.id, members.find(member => member.key === step.id)]));
        if (current?.steps.some(({ step }) => !stepNodes.get(step.id))) return fail('A flow step could not be located.');
        // Preserve richer behavior. Only plain, anonymous successions are safe to reorder here.
        const successions = members.filter(member => member.metaclass === 'SuccessionAsUsage');
        if (members.some(member => /Transition|Fork|Join|Decision|Merge/.test(member.metaclass)) || successions.some(member => !/^\s*(?:succession\s+)?first\s+[\w:.']+\s+then\s+[\w:.']+\s*;\s*$/.test(source.slice(member.start, member.end)))) return fail('This flow has guarded or named transitions. Use its full diagram editor.');
        const flows = members.filter(member => member.metaclass === 'FlowUsage');
        const flowEnds = (text: string) => /\bfrom\s+(\w+)\.[\w.]+\s+to\s+(\w+)\.[\w.]+\s*;\s*$/.exec(text);
        // The page rebuilds one exchange per arrow, so it refuses a flow whose exchanges it could not write back:
        // one that skips a step or runs backwards, or a second one along the same arrow.
        const order = (current?.steps ?? []).map(({ step }) => stepNodes.get(step.id)?.name);
        const arrows = flows.map(member => flowEnds(source.slice(member.start, member.end)));
        if (arrows.some(ends => !ends || order.indexOf(ends[2]) !== order.indexOf(ends[1]) + 1 || order.indexOf(ends[1]) < 0)
            || new Set(arrows.map(ends => `${ends?.[1]}|${ends?.[2]}`)).size !== arrows.length) return fail('This flow has exchanges that are not one per arrow between consecutive steps. Use its full diagram editor.');
        const retained = new Set<string>();
        const usedNames = new Set(members.map(member => member.name).filter(Boolean));
        const declarations: string[] = [];
        const sequence: string[] = [];
        for (const input of requested) {
            if (input.stepId) {
                const existing = current?.steps.find(({ step }) => step.id === input.stepId);
                const oldNode = stepNodes.get(input.stepId);
                if (!existing || existing.functionId !== input.functionId || !oldNode?.name || retained.has(input.stepId)) return fail('A retained flow step changed. Reload the flow.');
                retained.add(input.stepId); sequence.push(oldNode.name);
                // Kept as written: its later lines already carry their indentation in the file.
                declarations.push(RETAINED + source.slice(oldNode.start, oldNode.end));
            } else {
                let next = 1; while (usedNames.has(`step${next}`)) next++;
                const stepName = `step${next}`; usedNames.add(stepName); sequence.push(stepName);
                const fn = catalog.get(input.functionId)!;
                // A function in the flow's own package is named from the package, as a person would write it.
                const ownPackage = (flow ?? root!).package;
                const path = elementPath(fn.id, model);
                const performed = ownPackage && path.startsWith(`${ownPackage}::`) ? path.slice(ownPackage.length + 2) : path;
                declarations.push(`perform action ${stepName} : memo_architecture_functional_functions::SystemFunction :> ${performed} {\n    @memo_core_common::MemoIdentity { :>> label = ${JSON.stringify(fn.name)}; }\n}`);
            }
        }
        // What passes along each arrow. An exchange that already joins the same two steps with the same item is kept as written.
        const kept = new Map<string, { text: string; itemId?: string }>();
        for (const [index, item] of (current?.steps ?? []).entries()) {
            const next = current!.steps[index + 1];
            const from = stepNodes.get(item.step.id)?.name, to = next && stepNodes.get(next.step.id)?.name;
            const member = item.passes && flows.find(candidate => { const ends = flowEnds(source.slice(candidate.start, candidate.end)); return ends?.[1] === from && ends?.[2] === to; });
            if (member && from && to) kept.set(`${from}|${to}`, { text: source.slice(member.start, member.end), itemId: item.passes!.itemId });
        }
        const homePackage = (flow ?? root!).package;
        const itemNames = new Map<string, string>();
        const newItems: string[] = [];
        const parameterAdds = new Map<string, Map<string, string>>(); // function id → parameter name → declaration
        const exchanges: string[] = [];
        const visibleType = (id: string, ownerId: string, text: string) => projectDefinitionVisible(id, ownerId, text) ? (model.elements[id]?.shortName ?? id.split('::').pop()!) : id;
        const fileSource = (file: string) => file === home.file ? source : readFileSync(resolve(projectRoot, file), 'utf8');
        for (let index = 0; index < requested.length - 1; index++) {
            const passes = requested[index].passes;
            if (!passes?.itemId && !passes?.newItem?.trim()) continue;
            const from = sequence[index], to = sequence[index + 1];
            const unchanged = kept.get(`${from}|${to}`);
            if (unchanged && passes.itemId && unchanged.itemId === passes.itemId) { exchanges.push(unchanged.text); continue; }
            let itemId = passes.itemId;
            if (itemId && (!model.elements[itemId]?.isDefinition || model.elements[itemId].construct !== 'item')) return fail('Choose an item definition for what passes.');
            if (!itemId) {
                const label = passes.newItem!.trim();
                if (!homePackage) return fail('The flow needs a named source package to define a new item in.');
                const existing = itemNames.get(label.toLowerCase());
                if (existing) itemId = existing;
                else {
                    const name = definitionNameFor(label, candidate => Boolean(model.elements[`${homePackage}::${candidate}`]) || [...itemNames.values()].includes(`${homePackage}::${candidate}`))!;
                    itemId = `${homePackage}::${name}`; itemNames.set(label.toLowerCase(), itemId);
                    newItems.push(`item def ${name} specializes memo_architecture_implementation_software_interfaces::InterfaceItem {\n    @memo_core_common::MemoIdentity { :>> label = ${JSON.stringify(label)}; }\n}`);
                }
            }
            const itemName = model.elements[itemId]?.shortName ?? itemId.split('::').pop()!;
            const functionOf = (at: number) => model.elements[requested[at].functionId];
            const parameter = (fn: MemoModelDTO['elements'][string], direction: 'in' | 'out') => {
                const wanted = (type: string) => type === itemId || type.split('::').pop() === itemName;
                const found = (fn.parameters ?? []).find(candidate => (candidate.direction === direction || candidate.direction === 'inout') && wanted(candidate.type));
                if (found) return found.name;
                const added = parameterAdds.get(fn.id) ?? new Map<string, string>();
                for (const [name, text] of added) if (text.startsWith(`${direction} `) && text.endsWith(` : ${itemId};`)) return name;
                const taken = new Set([...(fn.parameters ?? []).map(candidate => candidate.name), ...added.keys()]);
                const name = usageNameFor(`${itemName} ${direction}`, candidate => taken.has(candidate) || Boolean(model.elements[`${fn.id}::${candidate}`]))!;
                added.set(name, `${direction} ${name} : ${itemId};`); parameterAdds.set(fn.id, added);
                return name;
            };
            const source1 = functionOf(index), target1 = functionOf(index + 1);
            if (!source1 || !target1) return fail('A step\'s function could not be found.');
            for (const fn of [source1, target1]) if (fn.provenance && !fn.provenance.declaration.writable) return fail(`${fn.name} is read-only; its parameter cannot be added.`);
            const out = parameter(source1, 'out'), into = parameter(target1, 'in');
            const flowName = usageNameFor(`${source1.name} to ${target1.name}`, candidate => usedNames.has(candidate))!;
            usedNames.add(flowName);
            exchanges.push(`flow ${flowName} : memo_architecture_functional_functions::FunctionalExchange from ${from}.${out} to ${to}.${into};`);
        }
        const ordering = ['start', ...sequence, 'done'].slice(0, -1).map((from, index) => `first ${from} then ${[...sequence, 'done'][index]};`).join('\n');
        const definitions = projectDefinitionNames(model);
        const block = ontologyNamesShortened(source, [...declarations, ordering, ...exchanges].join('\n'), definitions);
        // Every change to a file is placed against that file's one outline: the flow's body is replaced, the
        // parameters and a new item are inserted into their own containers, outside it.
        const additions = new Map<string, Map<string, string>>();
        const add = (file: string, container: string, text: string) => {
            const members = additions.get(file) ?? additions.set(file, new Map()).get(file)!;
            members.set(container, [members.get(container), text].filter(Boolean).join('\n'));
        };
        const bodyEdits: { start: number; end: number; text: string }[] = [];
        if (node?.body) {
            let body = source.slice(node.body.open, node.body.close);
            const cuts = [...stepNodes.values()].filter(member => !!member).concat(successions, flows).sort((a, b) => b!.start - a!.start);
            for (const cut of cuts) body = body.slice(0, cut!.start - node.body.open) + body.slice(cut!.end - node.body.open);
            // Members sit one level inside the flow; a retained declaration keeps the indentation of its later lines.
            const indentAt = (offset: number) => /^[ \t]*/.exec(source.slice(source.lastIndexOf('\n', offset - 1) + 1, offset))![0];
            const flowIndent = indentAt(node.start), memberIndent = `${flowIndent}    `;
            const members = [...declarations, ordering, ...exchanges].map(text => text.startsWith(RETAINED)
                ? memberIndent + ontologyNamesShortened(source, text.slice(RETAINED.length), definitions)
                : ontologyNamesShortened(source, text, definitions).split('\n').map(line => memberIndent + line).join('\n'));
            bodyEdits.push({ start: node.body.open, end: node.body.close, text: body.trimEnd() + '\n' + members.join('\n') + '\n' + flowIndent });
        } else {
            add(home.file, root!.id, ontologyNamesShortened(source, `action ${flowName} : memo_architecture_functional_functions::FunctionalFlow {\n    @memo_core_common::MemoIdentity { :>> label = ${JSON.stringify(name.trim())}; }\n${block.split('\n').map(line => `    ${line}`).join('\n')}\n}`, definitions));
        }
        for (const text of newItems) add(home.file, homePackage!, text);
        for (const [id, parameters] of parameterAdds) {
            const fn = model.elements[id];
            const text = fileSource(fn.file);
            for (const declaration of parameters.values()) {
                const type = declaration.slice(declaration.lastIndexOf(' : ') + 3, -1);
                add(fn.file, id, declaration.replace(` : ${type};`, ` : ${visibleType(type, fn.id, text)};`));
            }
        }
        const originals = new Map<string, string>([[home.file, source]]);
        const proposals = new Map<string, string>();
        for (const file of new Set([home.file, ...additions.keys()])) {
            const before = fileSource(file);
            if (file !== home.file) {
                const rel = relative(realpathSync(projectRoot), realpathSync(resolve(projectRoot, file)));
                if (rel === '..' || rel.startsWith(`..${sep}`)) return fail('A function\'s source is outside the project.');
                originals.set(file, before);
            }
            const outlined: SourceOutline = file === home.file ? outline : await outlines.outline(file, before);
            const members = new Map([...(additions.get(file) ?? [])].map(([container, text]) => [container, ontologyNamesShortened(before, text, definitions)]));
            const after = appendMembers(before, outlined, members, file === home.file ? bodyEdits : []);
            if (after === undefined) return fail(file === home.file ? 'The parent function could not be located.' : `A function could not be located in ${file}.`);
            proposals.set(file, after);
        }
        const real = (file: string) => file === home.file ? absolute : realpathSync(resolve(projectRoot, file));
        const others = new Map([...proposals].filter(([file]) => file !== home.file).map(([file, text]) => [real(file), text]));
        const result = await commitSource(absolute, home.file, proposals.get(home.file)!, outlines, others, projectRoot, new Map([...originals].map(([file, text]) => [real(file), text])));
        return result.success ? { success: true, elementId: flowId, filePath: home.file, sourceFiles: [...proposals.keys()] } : fail(result.error ?? 'The compiler refused the flow.');
    } catch (error) { return fail(error instanceof Error ? error.message : String(error)); }
}
