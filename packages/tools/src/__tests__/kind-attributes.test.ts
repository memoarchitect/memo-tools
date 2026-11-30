import { describe, expect, it } from 'vitest';
import { kindAttributes, enumLiteralOf, enumLiteralValue } from '../model/kind-attributes.js';
import { generateUsage } from '../serializer/sysml-generator.js';
import { attributesRead, parseConstraintExpression, relationsRead } from '../validator/constraint-eval.js';
import { compilerConfigured, examplesPresent, withExample } from './helpers/compile-source.js';

// P3.3: a kind's attributes reach the client from the ontology, typed and bounded, so a form can be generated.

describe('an attribute value as SysML writes it', () => {
    it('quotes a keyword literal and keeps a quantity as a number and a unit', () => {
        expect(enumLiteralValue('memo_assurance_requirements_needs::NeedKind', 'stakeholder')).toBe("NeedKind::'stakeholder'");
        expect(enumLiteralValue('SeverityKind', 'critical')).toBe('SeverityKind::critical');
        expect(enumLiteralOf("NeedKind::'stakeholder'")).toBe('stakeholder');
        expect(enumLiteralOf('SeverityKind::critical')).toBe('critical');
        const text = generateUsage({ id: 'n', name: '', kind: 'Need', construct: 'requirement', layer: '', doc: '',
            attributes: { needKind: "NeedKind::'stakeholder'", minMs: '100 [milli*s]', note: 'true story' } } as never);
        expect(text).toContain("needKind = NeedKind::'stakeholder';");
        expect(text).toContain('minMs = 100 [milli*s];');
        expect(text).toContain('note = "true story";');
    });
});

describe('the attributes a rule reads', () => {
    it('are the subject\'s attributes the predicate names, so a finding can sit on its field', () => {
        expect(attributesRead(parseConstraintExpression("attributes.acceptability != ''"))).toEqual(['acceptability']);
        expect(attributesRead(parseConstraintExpression('verifiedBy->size() >= 1'))).toEqual([]);
        expect(relationsRead(parseConstraintExpression('verifiedBy->size() >= 1'))).toEqual(['verifiedBy']);
        expect(relationsRead(parseConstraintExpression("attributes.acceptability != ''"))).toEqual([]);
    });
});

describe.runIf(compilerConfigured && examplesPresent)('a kind\'s attributes', () => {
    it('are typed, bounded and inherited, read from the ontology', async () => {
        await withExample({}, project => {
            const kinds = project.registries!.kindRegistry!.toDefinitionDTOs();
            const risk = kindAttributes(kinds, 'Risk');
            const probability = risk.find(item => item.attribute.name === 'probabilityEstimate')!;
            expect(probability).toMatchObject({ declaredBy: 'Risk', required: true,
                attribute: { valueKind: 'enum', type: 'memo_core_enumerations::ProbabilityKind', multiplicity: { lower: 1, upper: 1 } } });
            expect(risk.find(item => item.attribute.name === 'residualProbabilityEstimate')?.required).toBe(false);
            expect(risk.find(item => item.attribute.name === 'estimationBasis')?.attribute.valueKind).toBe('string');
            expect(risk.find(item => item.attribute.name === 'foreseeableMisuseIncluded')?.attribute.valueKind).toBe('boolean');
            // An inherited attribute is offered once, from the supertype that declares it.
            expect(risk.some(item => item.declaredBy !== 'Risk')).toBe(true);
            expect(new Set(risk.map(item => item.attribute.name)).size).toBe(risk.length);
            const timing = kindAttributes(kinds, 'TimingConstraint').find(item => item.attribute.name === 'minMs')!;
            expect(timing.attribute).toMatchObject({ valueKind: 'quantity', quantity: { unit: 's', powers: { s: 1 } } });
            // A redefinition fixes an inherited value; it is not offered as an attribute of its own.
            expect(kinds.every(kind => (kind.attributes ?? []).every(attribute => attribute.name))).toBe(true);
        });
    }, 180_000);
});
