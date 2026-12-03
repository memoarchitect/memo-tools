import { narrowModel } from '../model/narrow-model.js';
import { describe, it, expect } from 'vitest';
import { evaluateNativeConstraint, type NativeConstraint } from '../validator/constraint-eval.js';
import type { MemoModel, MemoElement, MemoRelationship } from '../model/semantic.js';
import { KindRegistry } from '../model/kind-registry.js';
import { toElementIndex } from '../model/element-index.js';

// ─── Fixture helpers ──────────────────────────────────────────────────────────

function el(id: string, kind: string, attrs: Record<string, string> = {}): MemoElement {
    return { id, name: id, kind, construct: 'action', layer: 'behavior', file: 'test.sysml', attributes: attrs };
}

function rel(id: string, type: string, sourceId: string, targetId: string): MemoRelationship {
    return { id, type, sourceId, sourceEnd: 'a', targetId, targetEnd: 'b', file: 'test.sysml' };
}

function makeModel(elements: MemoElement[], relationships: MemoRelationship[]): MemoModel {
    const byId = new Map(elements.map(e => [e.id, e]));
    const byKind = new Map<string, MemoElement[]>();
    const byLayer = new Map<string, MemoElement[]>();
    const outgoing = new Map<string, MemoRelationship[]>();
    const incoming = new Map<string, MemoRelationship[]>();
    const relByType = new Map<string, MemoRelationship[]>();
    for (const e of elements) {
        (byKind.get(e.kind) ?? byKind.set(e.kind, []).get(e.kind)!).push(e);
        (byLayer.get(e.layer) ?? byLayer.set(e.layer, []).get(e.layer)!).push(e);
    }
    for (const r of relationships) {
        (outgoing.get(r.sourceId) ?? outgoing.set(r.sourceId, []).get(r.sourceId)!).push(r);
        (incoming.get(r.targetId) ?? incoming.set(r.targetId, []).get(r.targetId)!).push(r);
        (relByType.get(r.type) ?? relByType.set(r.type, []).get(r.type)!).push(r);
    }
    return {
        elements: toElementIndex(byId), relationships, errors: [], packages: [],
        elementsByKind: byKind, elementsByLayer: byLayer,
        relationshipsByType: relByType, outgoing, incoming,
    };
}

// Reference fixture: one allocated function, one un-allocated function, one block.
function allocationModel(): MemoModel {
    return makeModel(
        [el('pumpControl', 'Function'), el('idleMonitor', 'Function'), el('controllerBlock', 'LogicalBlock')],
        [rel('r1', 'allocate', 'pumpControl', 'controllerBlock')],
    );
}

// CR-MED-023, the rule that replaced the TypeScript BV-002. Declared in the
// ontology, so its subject set is `appliesTo` rather than "every action usage
// in the model" — which is what made the built-in version report a scenario
// and a flow step as defects for not being wired like a function.
describe('a function participates in the functional chain', () => {
    const rule: NativeConstraint = {
        id: 'CR-MED-023', appliesToKind: 'SystemFunction', severity: 'warning',
        description: 'A function participates in a flow, a succession, or its own parts.',
        expression: 'flow->size() >= 1 or succession->size() >= 1 or downstream(composes)->size() >= 1',
    };

    it('passes a function a flow reaches, from either end', () => {
        const model = makeModel(
            [el('sense', 'SystemFunction'), el('decide', 'SystemFunction')],
            [rel('f1', 'flow', 'sense', 'decide')],
        );
        expect(evaluateNativeConstraint(rule, model)).toHaveLength(0);
    });

    it('passes a function only a succession reaches', () => {
        const model = makeModel(
            [el('sense', 'SystemFunction'), el('decide', 'SystemFunction')],
            [rel('s1', 'succession', 'sense', 'decide')],
        );
        expect(evaluateNativeConstraint(rule, model)).toHaveLength(0);
    });

    it('reports a function nothing reaches', () => {
        const model = makeModel([el('orphan', 'SystemFunction')], []);
        expect(evaluateNativeConstraint(rule, model).map(v => v.elementId)).toEqual(['orphan']);
    });

    it('exempts a function that decomposes, and only in that direction', () => {
        // A decomposed function participates through its parts. `downstream`
        // and not a bare `composes`, which navigates both ways and would
        // exempt every child on the strength of having a parent.
        const model = makeModel(
            [el('parent', 'SystemFunction'), el('child', 'SystemFunction')],
            [rel('c1', 'composes', 'parent', 'child')],
        );
        expect(evaluateNativeConstraint(rule, model).map(v => v.elementId)).toEqual(['child']);
    });

    it('reads as false in a model carrying no flows at all', () => {
        // The name has to resolve to an empty collection rather than fail to
        // resolve: `relationshipsByType` is empty here, which is exactly the
        // model a project has before it draws its first flow.
        const model = makeModel([el('orphan', 'SystemFunction'), el('other', 'Hazard')], []);
        expect(evaluateNativeConstraint(rule, model)).toHaveLength(1);
    });
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('a relation with no links is an empty collection, not a scalar', () => {
    // `relationshipsByType` only holds types that have at least one link, so a
    // relation absent from THIS model fell through to attribute lookup and
    // produced a scalar. The first quantifier applied to it then threw
    // "Quantifier applied to non-collection value" — which took down `memo
    // validate` entirely on a minimal project, rather than failing one rule.
    it('evaluates forAll over an absent relation without throwing', () => {
        const element = {
            id: 'sys', name: 'Sys', kind: 'System', construct: 'part',
            layer: 'logical', file: 'x.sysml', attributes: {},
        } as never;
        const model = {
            elements: toElementIndex([element]),
            elementsByKind: new Map([['System', [element]]]),
            elementsByLayer: new Map(),
            relationships: [],
            relationshipsByType: new Map(),
            // What `completeModel` records from the relationship registry: the ontology declares `composes`.
            declaredRelationTypes: new Set(['composes']),
            outgoing: new Map(),
            incoming: new Map(),
        } as never;
        expect(() => evaluateNativeConstraint(
            { id: 'T', description: 'T', appliesToKind: 'System', severity: 'error',
              expression: "composes->forAll(conformsTo(LogicalComponent))" },
            model,
        )).not.toThrow();
    });
});

describe('the declared relations survive narrowing', () => {
    it('keeps declaredRelationTypes on a narrowed model, so a rule over a workspace still resolves them', () => {
        const element = {
            id: 'sys', name: 'Sys', kind: 'System', construct: 'part',
            layer: 'logical', file: 'x.sysml', attributes: {},
        } as never;
        const full = {
            elements: toElementIndex([element]),
            elementsByKind: new Map([['System', [element]]]),
            elementsByLayer: new Map(),
            relationships: [],
            relationshipsByType: new Map(),
            declaredRelationTypes: new Set(['composes']),
            outgoing: new Map(),
            incoming: new Map(),
        } as never;
        const narrowed = narrowModel(full, new Map([['sys', element]]) as never);
        expect(narrowed.declaredRelationTypes).toEqual(new Set(['composes']));
        expect(() => evaluateNativeConstraint(
            { id: 'T', description: 'T', appliesToKind: 'System', severity: 'error',
              expression: 'composes->forAll(conformsTo(LogicalComponent))' },
            narrowed,
        )).not.toThrow();
    });
});

describe('native constraint evaluator (Epic EE ⊕-0 spike)', () => {
    it('flags the function with no allocation — "allocate->notEmpty()"', () => {
        const c: NativeConstraint = {
            id: 'EE-ALLOC-001',
            description: 'Every function must be allocated to a structural block.',
            appliesToKind: 'Function',
            expression: 'allocate->notEmpty()',
            severity: 'error',
        };
        const violations = evaluateNativeConstraint(c, allocationModel());
        expect(violations).toHaveLength(1);
        expect(violations[0].elementId).toBe('idleMonitor');
        expect(violations[0].ruleId).toBe('EE-ALLOC-001');
        expect(violations[0].severity).toBe('error');
    });

    it('supports size comparison — "allocate->size() >= 1"', () => {
        const c: NativeConstraint = {
            id: 'EE-ALLOC-002', description: 'allocated at least once', appliesToKind: 'Function',
            expression: 'allocate->size() >= 1', severity: 'warning',
        };
        const v = evaluateNativeConstraint(c, allocationModel());
        expect(v.map(x => x.elementId)).toEqual(['idleMonitor']);
    });

    it('supports boolean conjunction across two relationship types', () => {
        // Requirement traceability: must satisfy a need AND mitigate a risk.
        const model = makeModel(
            [
                el('REQ-1', 'Requirement'), el('REQ-2', 'Requirement'),
                el('NEED-1', 'UserNeed'), el('RISK-1', 'Risk'),
            ],
            [
                rel('a', 'satisfy', 'REQ-1', 'NEED-1'), rel('b', 'mitigates', 'REQ-1', 'RISK-1'),
                rel('c', 'satisfy', 'REQ-2', 'NEED-1'), // REQ-2 satisfies need but mitigates no risk
            ],
        );
        const c: NativeConstraint = {
            id: 'EE-TRACE-001', description: 'requirement traces to need and risk', appliesToKind: 'Requirement',
            expression: 'satisfy->notEmpty() and mitigates->notEmpty()', severity: 'error',
        };
        const v = evaluateNativeConstraint(c, model);
        expect(v.map(x => x.elementId)).toEqual(['REQ-2']);
    });

    it('passes vacuously when no element of the subject kind exists', () => {
        const c: NativeConstraint = {
            id: 'EE-X', description: 'n/a', appliesToKind: 'Nonexistent',
            expression: 'allocate->notEmpty()', severity: 'error',
        };
        expect(evaluateNativeConstraint(c, allocationModel())).toHaveLength(0);
    });

    it('applies base-kind methodology constraints to user ontology specializations', () => {
        const registry = new KindRegistry();
        registry.register({ name: 'SoftwareComponent', label: 'Software Component', layer: 'software', sysmlConstruct: 'part def' });
        registry.register({ name: 'FirmwareComponent', label: 'Firmware Component', layer: 'software', sysmlConstruct: 'part def', superType: 'SoftwareComponent' });
        registry.computeDerivedBy();
        const model = makeModel([el('FW-1', 'FirmwareComponent')], []);
        const constraint: NativeConstraint = {
            id: 'SW-TRACE-001',
            description: 'Every software component must realize a function.',
            appliesToKind: 'SoftwareComponent',
            expression: 'realizes->notEmpty()',
            severity: 'error',
        };

        expect(evaluateNativeConstraint(constraint, model, registry).map(v => v.elementId)).toEqual(['FW-1']);
    });

    it('rejects an unsupported collection op with a clear error', () => {
        const c: NativeConstraint = {
            id: 'EE-BAD', description: 'bad', appliesToKind: 'Function',
            expression: 'allocate->isPrime()', severity: 'error',
        };
        expect(() => evaluateNativeConstraint(c, allocationModel())).toThrow(/Unsupported collection op/);
    });
});

// ─── EE-2: attributes, strings, quantifiers, arithmetic ───────────────────────

describe('native constraint evaluator (EE-2 breadth)', () => {
    it('normalizes qualified enum literals for comparisons', () => {
        const model = makeModel([el('H-1', 'Hazard', { severity: 'SeverityKind::critical' })], []);
        const c: NativeConstraint = {
            id: 'EE-ENUM-001', description: 'critical', appliesToKind: 'Hazard',
            expression: "severity == 'critical'", severity: 'error',
        };
        expect(evaluateNativeConstraint(c, model)).toHaveLength(0);
    });

    it('compares a keyword-named enum literal by its name, not its quoted spelling', () => {
        // `ModuleKind::'item'`: `item` is a SysML keyword, so the literal is written quoted.
        const model = makeModel([el('M-1', 'SoftwareModule', { moduleKind: "ModuleKind::'item'" })], []);
        const c: NativeConstraint = {
            id: 'EE-ENUM-002', description: 'not an item', appliesToKind: 'SoftwareModule',
            expression: "moduleKind != 'item'", severity: 'error',
        };
        expect(evaluateNativeConstraint(c, model)).toHaveLength(1);
    });

    it('filters a Kind[attribute=value] subject scope', () => {
        const model = makeModel([
            el('H-C', 'Hazard', { severity: 'SeverityKind::critical' }),
            el('H-M', 'Hazard', { severity: 'minor' }),
        ], []);
        const c: NativeConstraint = {
            id: 'EE-SCOPE-001', description: 'critical hazards need mitigation',
            appliesToKind: 'Hazard[severity=critical]', expression: 'mitigates->notEmpty()', severity: 'error',
        };
        expect(evaluateNativeConstraint(c, model).map(v => v.elementId)).toEqual(['H-C']);
    });

    it('evaluates a model-level acyclic relationship predicate', () => {
        const a = el('A', 'UIElement');
        const b = el('B', 'UIElement');
        const cyclic = makeModel([a, b], [rel('r1', 'Composes', a.id, b.id), rel('r2', 'Composes', b.id, a.id)]);
        const c: NativeConstraint = {
            id: 'EE-CYCLE-001', description: 'composition is acyclic', appliesToKind: 'Model',
            expression: 'acyclic(Composes)', severity: 'error',
        };
        expect(evaluateNativeConstraint(c, cyclic).map(v => v.elementId)).toEqual(['__model__']);
        expect(evaluateNativeConstraint(c, makeModel([a, b], [rel('r1', 'Composes', a.id, b.id)]))).toHaveLength(0);
    });

    it('resolves a typed field — "kind == \\"Function\\""', () => {
        // Subject kind is Function, so the comparison holds for both functions
        // and the rule fires for none of them.
        const c: NativeConstraint = {
            id: 'EE-ATTR-001', description: 'kind is Function', appliesToKind: 'Function',
            expression: 'kind == "Function"', severity: 'error',
        };
        expect(evaluateNativeConstraint(c, allocationModel())).toHaveLength(0);
    });

    it('resolves an attribute via attributes["key"] and via dotted access', () => {
        const model = makeModel(
            [el('REQ-A', 'Requirement', { safetyClass: 'C' }), el('REQ-B', 'Requirement', { safetyClass: 'B' })],
            [],
        );
        const bracket: NativeConstraint = {
            id: 'EE-ATTR-002', description: 'class C', appliesToKind: 'Requirement',
            expression: 'attributes["safetyClass"] == "C"', severity: 'error',
        };
        const dotted: NativeConstraint = { ...bracket, id: 'EE-ATTR-003', expression: 'attributes.safetyClass == "C"' };
        // Flags every requirement whose class is NOT "C" → REQ-B.
        expect(evaluateNativeConstraint(bracket, model).map(v => v.elementId)).toEqual(['REQ-B']);
        expect(evaluateNativeConstraint(dotted, model).map(v => v.elementId)).toEqual(['REQ-B']);
    });

    it('requireAttribute equivalent — "attributes[\\"x\\"]->notEmpty()"', () => {
        const model = makeModel(
            [el('H-1', 'Hazard', { severity: 'high' }), el('H-2', 'Hazard', {}), el('H-3', 'Hazard', { severity: '' })],
            [],
        );
        const c: NativeConstraint = {
            id: 'EE-ATTR-004', description: 'severity present', appliesToKind: 'Hazard',
            expression: 'attributes["severity"]->notEmpty()', severity: 'error',
        };
        // Missing and empty-string attributes both fail.
        expect(evaluateNativeConstraint(c, model).map(v => v.elementId)).toEqual(['H-2', 'H-3']);
    });

    it('evaluates arithmetic in a comparison', () => {
        const model = makeModel(
            [el('F-1', 'Function'), el('F-2', 'Function'), el('B', 'LogicalBlock'), el('X', 'UserNeed')],
            [rel('a', 'allocate', 'F-1', 'B'), rel('b', 'satisfy', 'F-1', 'X')],
        );
        // (allocate->size() + satisfy->size()) >= 2 : F-1 has 2, F-2 has 0.
        const c: NativeConstraint = {
            id: 'EE-ARITH-001', description: 'total links >= 2', appliesToKind: 'Function',
            expression: 'allocate->size() + satisfy->size() >= 2', severity: 'warning',
        };
        expect(evaluateNativeConstraint(c, model).map(v => v.elementId)).toEqual(['F-2']);
    });

    it('forAll: every navigated element must satisfy a sub-expression', () => {
        const model = makeModel(
            [
                el('REQ-OK', 'Requirement'), el('REQ-BAD', 'Requirement'),
                el('V-1', 'VerificationCase', { status: 'pass' }),
                el('V-2', 'VerificationCase', { status: 'pass' }),
                el('V-3', 'VerificationCase', { status: 'fail' }),
            ],
            [
                rel('a', 'verify', 'REQ-OK', 'V-1'), rel('b', 'verify', 'REQ-OK', 'V-2'),
                rel('c', 'verify', 'REQ-BAD', 'V-3'),
            ],
        );
        const c: NativeConstraint = {
            id: 'EE-QUANT-001', description: 'all verifications pass', appliesToKind: 'Requirement',
            expression: 'verify->forAll(attributes["status"] == "pass")', severity: 'error',
        };
        expect(evaluateNativeConstraint(c, model).map(v => v.elementId)).toEqual(['REQ-BAD']);
    });

    it('exists + select: at least one mitigation of a given kind', () => {
        const model = makeModel(
            [
                el('RISK-1', 'Risk'), el('RISK-2', 'Risk'),
                el('M-1', 'DesignControl'), el('M-2', 'LabelWarning'),
            ],
            [rel('a', 'mitigates', 'M-1', 'RISK-1'), rel('b', 'mitigates', 'M-2', 'RISK-2')],
        );
        const existsC: NativeConstraint = {
            id: 'EE-QUANT-002', description: 'mitigated by a design control', appliesToKind: 'Risk',
            expression: 'mitigates->exists(kind == "DesignControl")', severity: 'error',
        };
        // RISK-2 only mitigated by a LabelWarning → fails.
        expect(evaluateNativeConstraint(existsC, model).map(v => v.elementId)).toEqual(['RISK-2']);

        const selectC: NativeConstraint = {
            id: 'EE-QUANT-003', description: 'has a design-control mitigation', appliesToKind: 'Risk',
            expression: 'mitigates->select(kind == "DesignControl")->notEmpty()', severity: 'error',
        };
        expect(evaluateNativeConstraint(selectC, model).map(v => v.elementId)).toEqual(['RISK-2']);
    });

    it('uniqueAttribute equivalent — allOfKind + subject reference', () => {
        const model = makeModel(
            [
                el('R-1', 'Requirement', { docId: 'SRS-1' }),
                el('R-2', 'Requirement', { docId: 'SRS-2' }),
                el('R-3', 'Requirement', { docId: 'SRS-1' }), // duplicate docId with R-1
            ],
            [],
        );
        const c: NativeConstraint = {
            id: 'EE-UNIQ-001', description: 'docId unique across requirements', appliesToKind: 'Requirement',
            expression: 'allOfKind("Requirement")->select(attributes["docId"] == subject.attributes["docId"])->size() <= 1',
            severity: 'error',
        };
        // R-1 and R-3 share SRS-1 → both flagged; R-2 is unique.
        expect(evaluateNativeConstraint(c, model).map(v => v.elementId).sort()).toEqual(['R-1', 'R-3']);
    });

    it('conditional rule: class-C requirements must be verified', () => {
        // The conditionalRequireRelationship class of rule: if kind=="Requirement"
        // and safetyClass=="C" then verify->notEmpty(). Authored as: not(cond) or consequent.
        const model = makeModel(
            [
                el('C-OK', 'Requirement', { safetyClass: 'C' }),
                el('C-BAD', 'Requirement', { safetyClass: 'C' }),
                el('B-OK', 'Requirement', { safetyClass: 'B' }), // condition false → passes vacuously
                el('V-1', 'VerificationCase'), el('V-2', 'VerificationCase'),
            ],
            [rel('a', 'verify', 'C-OK', 'V-1'), rel('z', 'verify', 'B-OK', 'V-2')],
        );
        const c: NativeConstraint = {
            id: 'EE-COND-001', description: 'class C requires verification', appliesToKind: 'Requirement',
            expression: 'not (kind == "Requirement" and attributes["safetyClass"] == "C") or verify->notEmpty()',
            severity: 'error',
        };
        expect(evaluateNativeConstraint(c, model).map(v => v.elementId)).toEqual(['C-BAD']);
    });
});

// `sourcesOf` / `targetsOf` range over the things at a relation's ends. An end
// can be a named relationship — a boundary crossed by an interface — and that
// end has to be judged as what it is, not left out: a `->forAll` that never
// saw it passes without having tested anything.
describe('a relation end that is a named relationship', () => {
    const rule: NativeConstraint = {
        id: 'CR-ONT-071', appliesToKind: 'Model', severity: 'error',
        description: 'What crosses a boundary is an asset or an item.',
        expression: "targetsOf(crossesTrustBoundary)->forAll(construct == 'part' or construct == 'item')",
    };
    const model = (crossing: MemoRelationship) => makeModel(
        [el('edge', 'TrustBoundary'), el('a', 'Port'), el('b', 'Port')],
        [crossing, rel('cross', 'crossesTrustBoundary', 'edge', crossing.id)],
    );

    it('is evaluated as its projected subject', () => {
        const feed = { ...rel('P::feed', 'interface', 'a', 'b'), named: true, kind: 'Interface' };
        expect(evaluateNativeConstraint(rule, model(feed)).map(v => v.elementId)).toEqual(['__model__']);
    });

    it('is still passed over when it is an anonymous edge that names nothing', () => {
        expect(evaluateNativeConstraint(rule, model(rel('rel-1', 'interface', 'a', 'b')))).toHaveLength(0);
    });
});

// A finding names its subject by its label whether the subject is a part or a
// named edge, so `@MemoIdentity { label = … }` on an interface reads the same.
describe('a finding on a named relationship', () => {
    const rule: NativeConstraint = {
        id: 'EE-IF-DIR', appliesToKind: 'Interface', severity: 'warning',
        description: 'An interface states its direction.', expression: "direction != ''",
    };
    const feed = (attributes: Record<string, string>) => ({
        ...rel('P::ifFeed', 'interface', 'a', 'b'), shortName: 'ifFeed', named: true, kind: 'Interface', attributes,
    });

    it('names the subject by its label', () => {
        const model = makeModel([el('a', 'Port'), el('b', 'Port')], [feed({ label: 'GatewayToRepository' })]);
        expect(evaluateNativeConstraint(rule, model).map(v => v.elementName)).toEqual(['GatewayToRepository']);
    });

    it('falls back to the declared name', () => {
        const model = makeModel([el('a', 'Port'), el('b', 'Port')], [feed({})]);
        expect(evaluateNativeConstraint(rule, model).map(v => v.elementName)).toEqual(['ifFeed']);
    });
});

// ─── A rule scoped to a usage metaclass, and a subject condition ──────────────

describe('a usage metaclass and a subject condition', () => {
    const registry = new KindRegistry();
    registry.register({ name: 'SystemFunction', label: 'System function', layer: 'functional', sysmlConstruct: 'action def' });
    registry.computeDerivedBy();
    // Two typed steps of a function and the function itself; no untyped action usage at all.
    const fn = el('fn', 'SystemFunction', { criticality: 'high' });
    const steps = [el('step1', 'SystemFunction'), el('step2', 'SystemFunction')];
    const model = makeModel([fn, ...steps], [rel('s1', 'subsets', 'step1', 'fn'), rel('s2', 'subsets', 'step2', 'fn')]);

    it('reaches typed action usages through ActionUsage when no untyped one exists', () => {
        const rule: NativeConstraint = {
            id: 'STEP', description: 'n/a', appliesToKind: 'ActionUsage', severity: 'warning',
            expression: 'verifiedBy->size() >= 1',
        };
        expect(evaluateNativeConstraint(rule, model, registry).map(v => v.elementId).sort()).toEqual(['fn', 'step1', 'step2']);
    });

    it('judges and counts only the elements its subject condition holds for', () => {
        const rule: NativeConstraint = {
            id: 'STEP', description: 'n/a', appliesToKind: 'ActionUsage', severity: 'warning',
            subjectCondition: 'downstream(subsets)->exists(conformsTo(SystemFunction))',
            expression: 'verifiedBy->size() >= 1', fix: 'createAndLink',
        };
        const violations = evaluateNativeConstraint(rule, model, registry);
        expect(violations.map(v => v.elementId).sort()).toEqual(['step1', 'step2']);
        expect(violations.every(v => v.fix === 'createAndLink')).toBe(true);
    });
});
