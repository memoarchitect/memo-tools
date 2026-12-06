// ─── One colour per kind, from the ontology ───────────────────────────────────
//
// Every view and every application draws a kind in the colour the ontology's
// `KindRendering` gives it, inherited along the specialization chain. A
// `KindRendering` that names no declared kind colours nothing and says nothing,
// so every name is checked here against the resolved registry.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compiledExample, compilerConfigured } from './helpers/compile-source.js';
import { resolveContentPackageRoot } from '../model/paths.js';

const RENDERING = resolve(resolveContentPackageRoot(), 'src/viewpoints/rendering/memo_rendering.sysml');
const declared = existsSync(RENDERING)
    ? [...readFileSync(RENDERING, 'utf8').matchAll(/kindName = "([^"]+)"; :>> kindColor = "([^"]+)"/g)].map(([, name, color]) => ({ name, color }))
    : [];

describe.runIf(compilerConfigured && declared.length > 0)('kind colours', () => {
    it('name declared kinds, and each kind takes its nearest coloured supertype', async () => {
        const { registries = {} } = await compiledExample('ros-mobile-robot');
        const kinds = registries.kindRegistry!;
        expect(declared.filter(({ name }) => !kinds.getKind(name)).map(({ name }) => name)).toEqual([]);
        for (const { name, color } of declared) expect(kinds.colorOf(name)).toBe(color);
        // Inherited: a subsystem is a logical component, a ROS node a software element, a hazard a risk item.
        expect(kinds.colorOf('Subsystem')).toBe(kinds.colorOf('LogicalComponent'));
        expect(kinds.colorOf('RosNode')).toBe(kinds.colorOf('SoftwareElement'));
        expect(kinds.colorOf('Hazard')).toBe(kinds.colorOf('RiskItem'));
        // A component function has its own colour; a system function keeps the functional one.
        expect(kinds.colorOf('SystemFunction')).toBe(kinds.colorOf('MemoFunction'));
        expect(kinds.colorOf('ComponentFunction')).not.toBe(kinds.colorOf('SystemFunction'));
        // The client receives the resolved colour on every kind that has one.
        const dto = kinds.toDefinitionDTOs().find(kind => kind.name === 'Subsystem');
        expect(dto?.color).toBe(kinds.colorOf('LogicalComponent'));
    }, 240_000);
});
