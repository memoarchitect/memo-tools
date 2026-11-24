import { describe, expect, it } from 'vitest';
import { ontologyNamesShortened, projectDefinitionNames } from '../server/package-source.js';

const importing = 'package p {\n    private import memo::*;\n}\n';

describe('ontology names written short', () => {
    it('drops the ontology package where the file imports memo::*', () => {
        expect(ontologyNamesShortened(importing, 'use case x : memo_architecture_operational_use_cases::OperationalUseCase { attribute :>> k = memo_architecture_operational_use_cases::UseCaseKind::care; }'))
            .toBe('use case x : OperationalUseCase { attribute :>> k = UseCaseKind::care; }');
    });

    it('keeps them qualified where the file does not import the ontology', () => {
        const text = 'part x : memo_architecture_logical_structure::Subsystem;';
        expect(ontologyNamesShortened('package p { }', text)).toBe(text);
    });

    it('keeps one qualified when the project defines a definition of the same name', () => {
        const declares = projectDefinitionNames({ elements: {
            'p::Sensor': { id: 'p::Sensor', name: 'Sensor', shortName: 'Sensor', isDefinition: true },
            'memo_architecture_implementation_hardware_common::Actuator': { id: 'memo_architecture_implementation_hardware_common::Actuator', name: 'Actuator', isDefinition: true },
        } });
        expect(ontologyNamesShortened(importing,
            'part a : memo_architecture_implementation_hardware_common::Sensor; part b : memo_architecture_implementation_hardware_common::Actuator;', declares))
            .toBe('part a : memo_architecture_implementation_hardware_common::Sensor; part b : Actuator;');
    });
});
