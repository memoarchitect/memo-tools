import { describe, expect, it } from 'vitest';
import { humanizeIdentifier } from '../model/humanize.js';
import { KindRegistry } from '../model/kind-registry.js';
import { endAllowedByRules, kindConformsTo, type KindDefinitionDTO } from '../model/relationship-legality.js';
import type { MemoElement, MemoModel, MemoRelationship } from '../model/semantic.js';
import { evaluateConstraintNode, parseConstraintExpression, type CompiledConstraint } from '../validator/constraint-eval.js';
import { relationshipEndScopes } from '../validator/relationship-end-scope.js';

function aadlKindRegistry(): KindRegistry {
    const registry = new KindRegistry();
    const add = (name: string, superType?: string, additionalSuperTypes?: string[], layer = 'implementation') =>
        registry.register({
            name, label: name, layer, sysmlConstruct: 'part def',
            ...(superType ? { superType } : {}),
            ...(additionalSuperTypes ? { additionalSuperTypes } : {}),
        });
    add('MemoPart', undefined, undefined, 'core');
    add('SoftwareElement', 'MemoPart');
    add('SoftwareSystem', 'SoftwareElement');
    add('SoftwareModule', 'SoftwareElement');
    add('SoftwareSubprogram', 'SoftwareElement', ['Subprogram', 'Component']);
    add('Algorithm', 'MemoPart');
    add('DataModel', 'MemoPart');
    add('ConfigurationArtifact', 'MemoPart');
    add('SoftwareComponent', 'SoftwareElement', ['Component']);
    add('SoftwareProcess', 'SoftwareComponent', ['Process', 'Component']);
    add('SoftwareThread', 'SoftwareComponent', ['Thread', 'Component']);
    add('FirmwareComponent', 'SoftwareComponent');
    add('PhysicalElement', 'MemoPart');
    add('PhysicalComponent', 'PhysicalElement');
    add('NetworkMedium', 'PhysicalComponent', ['Bus', 'Component']);
    add('ProcessingNode', 'PhysicalElement', ['Processor', 'Component'], 'realization');
    add('MemoryDevice', 'PhysicalElement', ['Memory', 'Component'], 'realization');
    add('RuntimeEnvironment', 'MemoPart', ['VirtualProcessor', 'Component'], 'realization');
    add('LogicalComponent', 'MemoPart', undefined, 'logical');
    add('Layer', 'MemoPart', undefined, 'logical');
    registry.computeDerivedBy();
    return registry;
}

function buildModel(elements: MemoElement[], relationships: MemoRelationship[], registry: KindRegistry): MemoModel {
    const byId = new Map(elements.map(e => [e.id, e]));
    const byKind = new Map<string, MemoElement[]>();
    const addKind = (k: string, el: MemoElement) => {
        const list = byKind.get(k) ?? [];
        if (!list.includes(el)) list.push(el);
        byKind.set(k, list);
    };
    for (const el of elements) {
        const seen = new Set<string>();
        const queue = [el.kind];
        while (queue.length > 0) {
            const k = queue.shift()!;
            if (seen.has(k)) continue;
            seen.add(k);
            addKind(k, el);
            const entry = registry.getKind(k);
            if (entry?.superType) queue.push(entry.superType);
            for (const extra of entry?.additionalSuperTypes ?? []) queue.push(extra);
        }
    }
    const relsByType = new Map<string, MemoRelationship[]>();
    const outgoing = new Map<string, MemoRelationship[]>();
    const incoming = new Map<string, MemoRelationship[]>();
    for (const r of relationships) {
        (relsByType.get(r.type) ?? (relsByType.set(r.type, []), relsByType.get(r.type)!)).push(r);
        (outgoing.get(r.sourceId) ?? (outgoing.set(r.sourceId, []), outgoing.get(r.sourceId)!)).push(r);
        (incoming.get(r.targetId) ?? (incoming.set(r.targetId, []), incoming.get(r.targetId)!)).push(r);
    }
    return {
        elements: byId,
        elementsByKind: byKind,
        relationships,
        relationshipsByType: relsByType,
        outgoing,
        incoming,
        declaredRelationTypes: new Set(['composes', 'deployedOn', 'hostedBy', 'deploysTo', 'buildsInto', 'inLayer', 'allowedToUse']),
        errors: [],
    } as unknown as MemoModel;
}

function part(id: string, kind: string, attributes: Record<string, string> = {}): MemoElement {
    return {
        id, name: id.split('::').pop() ?? id, kind, construct: 'part', layer: 'implementation',
        file: 'test.sysml', attributes,
    } as MemoElement;
}

function rel(type: string, sourceId: string, targetId: string): MemoRelationship {
    return { id: `${type}:${sourceId}->${targetId}`, type, sourceId, targetId, sourceEnd: 'source', targetEnd: 'target', file: 'test.sysml' };
}

function makeRule(id: string, appliesToKind: string, expression: string, subjectCondition?: string): CompiledConstraint {
    return {
        id,
        description: id,
        appliesToKind,
        severity: 'error',
        ast: parseConstraintExpression(expression),
        ...(subjectCondition ? { subjectCondition } : {}),
    };
}

describe('humanizeIdentifier', () => {
    it('splits camelCase, PascalCase, and snake_case while preserving acronyms', () => {
        expect(humanizeIdentifier('SoftwareThread', { sentenceCase: true })).toBe('Software thread');
        expect(humanizeIdentifier('OTSSoftwareModule', { sentenceCase: true })).toBe('OTS software module');
        expect(humanizeIdentifier('SOUPSoftwareModule', { sentenceCase: true })).toBe('SOUP software module');
        expect(humanizeIdentifier('UIElement', { sentenceCase: true })).toBe('UI element');
        expect(humanizeIdentifier('CANBusInterface', { sentenceCase: true })).toBe('CAN bus interface');
        expect(humanizeIdentifier('DeployedOn', { sentenceCase: true })).toBe('Deployed on');
        expect(humanizeIdentifier('stepSysRisk', { stripPrefix: /^step/ })).toBe('Sys Risk');
    });
});

describe('DeployedOn AADL::Component end conformance and scoping', () => {
    const registry = aadlKindRegistry();
    const dtos: KindDefinitionDTO[] = registry.entries().map(e => ({
        name: e.name, label: e.label, layer: e.layer, construct: 'part',
        superType: e.superType, additionalSuperTypes: e.additionalSuperTypes,
    }));

    it('accepts MEMO AADL specializations as conforming to external AADL::Component', () => {
        expect(kindConformsTo('SoftwareProcess', 'Component', dtos)).toBe(true);
        expect(kindConformsTo('SoftwareThread', 'Component', dtos)).toBe(true);
        expect(kindConformsTo('RuntimeEnvironment', 'Component', dtos)).toBe(true);
        expect(kindConformsTo('ProcessingNode', 'Component', dtos)).toBe(true);
        expect(kindConformsTo('MemoryDevice', 'Component', dtos)).toBe(true);
        expect(kindConformsTo('LogicalComponent', 'Component', dtos)).toBe(false);
    });

    it('scopes deployedOn source and target ends via CR-ONT-127 and CR-ONT-128', () => {
        const sourceRule = makeRule(
            'CR-ONT-127', 'Model',
            'sourcesOf(deployedOn)->forAll(conformsTo(SoftwareComponent) or conformsTo(RuntimeEnvironment))',
        );
        const targetRule = makeRule(
            'CR-ONT-128', 'Model',
            'targetsOf(deployedOn)->forAll(conformsTo(RuntimeEnvironment) or conformsTo(ProcessingNode))',
        );
        const scopes = relationshipEndScopes([sourceRule, targetRule], registry);

        expect(endAllowedByRules(scopes, 'deployedOn', 'source', 'SoftwareProcess')).toBe(true);
        expect(endAllowedByRules(scopes, 'deployedOn', 'source', 'SoftwareThread')).toBe(true);
        expect(endAllowedByRules(scopes, 'deployedOn', 'source', 'RuntimeEnvironment')).toBe(true);
        expect(endAllowedByRules(scopes, 'deployedOn', 'source', 'ProcessingNode')).toBe(false);
        expect(endAllowedByRules(scopes, 'deployedOn', 'source', 'MemoryDevice')).toBe(false);

        expect(endAllowedByRules(scopes, 'deployedOn', 'target', 'RuntimeEnvironment')).toBe(true);
        expect(endAllowedByRules(scopes, 'deployedOn', 'target', 'ProcessingNode')).toBe(true);
        expect(endAllowedByRules(scopes, 'deployedOn', 'target', 'SoftwareProcess')).toBe(false);
        expect(endAllowedByRules(scopes, 'deployedOn', 'target', 'MemoryDevice')).toBe(false);
    });
});

describe('AADL ontology invariants fire on deliberate violations and pass on valid models', () => {
    const registry = aadlKindRegistry();

    const evalRule = (id: string, appliesToKind: string, expression: string, model: MemoModel, subjectCondition?: string) => {
        const compiled = makeRule(id, appliesToKind, expression, subjectCondition);
        return evaluateConstraintNode(compiled, compiled.ast, model, registry);
    };

    it('CR-ONT-077 keeps SEI Module and C&C trees separate', () => {
        const expr = "(not(conformsTo(SoftwareModule)) or downstream(composes)->forAll(construct == 'port' or construct == 'package' or conformsTo(SoftwareModule) or conformsTo(SoftwareSubprogram) or conformsTo(Algorithm) or conformsTo(DataModel) or conformsTo(ConfigurationArtifact))) and (not(conformsTo(SoftwareSubprogram)) or downstream(composes)->forAll(construct == 'port' or construct == 'package' or conformsTo(SoftwareSubprogram))) and (not(conformsTo(SoftwareComponent)) or downstream(composes)->forAll(construct == 'port' or construct == 'package' or conformsTo(SoftwareComponent))) and (not(conformsTo(SoftwareThread)) or downstream(composes)->forAll(construct == 'port' or construct == 'package' or not(conformsTo(SoftwareProcess)))) and downstream(composes)->forAll(construct == 'port' or construct == 'package' or conformsTo(SoftwareElement) or conformsTo(Algorithm) or conformsTo(DataModel) or conformsTo(ConfigurationArtifact))";
        const mod = part('p::mod', 'SoftwareModule');
        const sub = part('p::sub', 'SoftwareSubprogram');
        const proc = part('p::proc', 'SoftwareProcess');
        const thr = part('p::thr', 'SoftwareThread');

        const valid = buildModel([mod, sub, proc, thr], [rel('composes', mod.id, sub.id), rel('composes', proc.id, thr.id)], registry);
        expect(evalRule('CR-ONT-077', 'SoftwareElement', expr, valid)).toHaveLength(0);

        const badMix = buildModel([mod, sub, proc, thr], [rel('composes', mod.id, thr.id), rel('composes', proc.id, mod.id)], registry);
        const flagged = evalRule('CR-ONT-077', 'SoftwareElement', expr, badMix).map(v => v.elementId).sort();
        expect(flagged).toEqual(['p::mod', 'p::proc']);
    });

    it('CR-ONT-124 fires when a safety-critical SoftwareThread has no DeployedOn path to a ProcessingNode', () => {
        const cond = "isDefinition != 'true' and construct == 'part' and (attributes.safetyClass == 'SafetyClassKind::B' or attributes.safetyClass == 'SafetyClassKind::C')";
        const expr = 'downstream(deployedOn)->exists(conformsTo(ProcessingNode)) or upstream(composes)->exists(conformsTo(SoftwareProcess) and downstream(deployedOn)->exists(conformsTo(ProcessingNode)))';
        const proc = part('p::ctrlProc', 'SoftwareProcess');
        const thrBound = part('p::thrBound', 'SoftwareThread', { safetyClass: 'SafetyClassKind::C' });
        const thrUnbound = part('p::thrUnbound', 'SoftwareThread', { safetyClass: 'SafetyClassKind::B' });
        const container = part('p::container', 'RuntimeEnvironment');
        const linux = part('p::linux', 'RuntimeEnvironment');
        const cpu = part('p::cpu', 'ProcessingNode');

        const m = buildModel(
            [proc, thrBound, thrUnbound, container, linux, cpu],
            [
                rel('composes', proc.id, thrBound.id),
                rel('deployedOn', proc.id, container.id),
                rel('deployedOn', container.id, linux.id),
                rel('deployedOn', linux.id, cpu.id),
            ],
            registry,
        );
        const violations = evalRule('CR-ONT-124', 'SoftwareThread', expr, m, cond);
        expect(violations.map(v => v.elementId)).toEqual(['p::thrUnbound']);
    });

    it('CR-ONT-125 fires when a Periodic SoftwareThread omits Period or Deadline', () => {
        const cond = "isDefinition != 'true' and construct == 'part' and (attributes.Dispatch_Protocol == 'Periodic' or attributes.Dispatch_Protocol == 'Supported_Dispatch_Protocols::Periodic' or attributes.Dispatch_Protocol == 'AADL_Project::Periodic' or attributes.Dispatch_Protocol == 'AADL_Project::Supported_Dispatch_Protocols::Periodic')";
        const expr = "attributes.Period != '' and attributes.Deadline != ''";
        const ok = part('p::okThread', 'SoftwareThread', { Dispatch_Protocol: 'Supported_Dispatch_Protocols::Periodic', Period: '20 [milli*s]', Deadline: '10 [milli*s]' });
        const missing = part('p::missingDeadline', 'SoftwareThread', { Dispatch_Protocol: 'Supported_Dispatch_Protocols::Periodic', Period: '20 [milli*s]' });
        const m = buildModel([ok, missing], [], registry);
        expect(evalRule('CR-ONT-125', 'SoftwareThread', expr, m, cond).map(v => v.elementId)).toEqual(['p::missingDeadline']);
    });

    it('CR-ONT-126 fires when a SoftwareComponent sets a hardware AADL category', () => {
        const expr = "attributes.category == '' or attributes.category == 'Process' or attributes.category == 'Thread' or attributes.category == 'ThreadGroup' or attributes.category == 'Subprogram' or attributes.category == 'SubprogramGroup' or attributes.category == 'Data' or attributes.category == 'Abstract' or attributes.category == 'ComponentCategory::Process' or attributes.category == 'ComponentCategory::Thread' or attributes.category == 'ComponentCategory::ThreadGroup' or attributes.category == 'ComponentCategory::Subprogram' or attributes.category == 'ComponentCategory::SubprogramGroup' or attributes.category == 'ComponentCategory::Data' or attributes.category == 'ComponentCategory::Abstract' or attributes.category == 'AADL::ComponentCategory::Process' or attributes.category == 'AADL::ComponentCategory::Thread' or attributes.category == 'AADL::ComponentCategory::ThreadGroup' or attributes.category == 'AADL::ComponentCategory::Subprogram' or attributes.category == 'AADL::ComponentCategory::SubprogramGroup' or attributes.category == 'AADL::ComponentCategory::Data' or attributes.category == 'AADL::ComponentCategory::Abstract'";
        const ok = part('p::okProc', 'SoftwareProcess', { category: 'ComponentCategory::Process' });
        const bad = part('p::badComp', 'SoftwareComponent', { category: 'ComponentCategory::Processor' });
        const m = buildModel([ok, bad], [], registry);
        expect(evalRule('CR-ONT-126', 'SoftwareComponent', expr, m).map(v => v.elementId)).toEqual(['p::badComp']);
    });

    it('CR-ONT-127 and CR-ONT-128 fire on invalid DeployedOn ends', () => {
        const srcExpr = 'sourcesOf(deployedOn)->forAll(conformsTo(SoftwareComponent) or conformsTo(RuntimeEnvironment))';
        const tgtExpr = 'targetsOf(deployedOn)->forAll(conformsTo(RuntimeEnvironment) or conformsTo(ProcessingNode))';
        const proc = part('p::proc', 'SoftwareProcess');
        const node = part('p::node', 'ProcessingNode');
        const mem = part('p::mem', 'MemoryDevice');

        const valid = buildModel([proc, node], [rel('deployedOn', proc.id, node.id)], registry);
        expect(evalRule('CR-ONT-127', 'Model', srcExpr, valid)).toHaveLength(0);
        expect(evalRule('CR-ONT-128', 'Model', tgtExpr, valid)).toHaveLength(0);

        const bad = buildModel([node, mem], [rel('deployedOn', node.id, mem.id)], registry);
        expect(evalRule('CR-ONT-127', 'Model', srcExpr, bad)).toHaveLength(1);
        expect(evalRule('CR-ONT-128', 'Model', tgtExpr, bad)).toHaveLength(1);
    });

    it('CR-ONT-129 allows LogicalComponent, SoftwareElement, and PhysicalElement in a Layer and rejects other kinds', () => {
        const expr = 'sourcesOf(inLayer)->forAll(conformsTo(LogicalComponent) or conformsTo(SoftwareElement) or conformsTo(PhysicalElement))';
        const layer = part('p::appLayer', 'Layer');
        const sw = part('p::mod', 'SoftwareModule');
        const hw = part('p::nic', 'PhysicalElement');
        const rte = part('p::os', 'RuntimeEnvironment');

        const valid = buildModel(
            [layer, sw, hw],
            [rel('inLayer', sw.id, layer.id), rel('inLayer', hw.id, layer.id)],
            registry,
        );
        expect(evalRule('CR-ONT-129', 'Model', expr, valid)).toHaveLength(0);

        const invalid = buildModel([layer, rte], [rel('inLayer', rte.id, layer.id)], registry);
        expect(evalRule('CR-ONT-129', 'Model', expr, invalid)).toHaveLength(1);
    });
});
