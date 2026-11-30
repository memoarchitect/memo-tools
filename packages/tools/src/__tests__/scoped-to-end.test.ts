import { describe, expect, it } from 'vitest';
import { computeWorkspaceMembership, workspaceMembershipToDTO } from '../model/workspace-membership.js';
import { compilerConfigured, examplesPresent, withExample } from './helpers/compile-source.js';

// A relation that names elements (it is not a connector) reaches the feature its end names, through the definition
// that types the usage: `plant.unit` is `Plant::unit`, so an item scoped to it joins Unit's scope, not only Plant's.

const file = 'model/catalog/scope_probe.sysml';
const source = `package scope_probe {
    private import memo::*;
    part def Plant specializes SystemOfSystems {
        part unit : Unit;
    }
    part def Unit specializes System;
    part plant : Plant;
    item strike : Hazard;
    connection : ScopedTo connect strike to plant.unit;
}
`;

describe.runIf(compilerConfigured && examplesPresent)('an end that reaches an inherited feature', () => {
    it('is the feature it names, so ScopedTo places the item in that system', async () => {
        await withExample({ [file]: source }, project => {
            const scoped = project.model.relationships.find(relationship => relationship.type === 'scopedTo' && relationship.sourceId === 'scope_probe::strike');
            expect(scoped?.targetId).toBe('scope_probe::Plant::unit');
            const membership = workspaceMembershipToDTO(computeWorkspaceMembership(project.model, project.registries!), project.model);
            expect(membership.membership['scope_probe::strike']).toEqual(expect.arrayContaining(['scope_probe::Unit']));
        });
    }, 180_000);
});
