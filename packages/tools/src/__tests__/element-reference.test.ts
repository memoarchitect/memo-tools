import { describe, expect, it } from 'vitest';
import { elementPath } from '../serializer/element-reference.js';
import type { MemoModelDTO } from '../model/semantic.js';

it('uses definition namespaces and action/part feature chains rather than internal nested IDs', () => {
    const model = { elements: {
        'P::Pump': { id: 'P::Pump', isDefinition: true, construct: 'part' },
        'P::Pump::controller': { id: 'P::Pump::controller', owner: 'P::Pump' },
        'P::Pump::controller::port': { id: 'P::Pump::controller::port', owner: 'P::Pump::controller' },
        'P::root': { id: 'P::root', construct: 'action' },
        'P::root::compute': { id: 'P::root::compute', parentAction: 'P::root' },
    } } as unknown as MemoModelDTO;
    expect(elementPath('P::Pump::controller::port', model)).toBe('P::Pump::controller.port');
    expect(elementPath('P::root::compute', model)).toBe('P::root.compute');
});

describe('rewriteReferences', () => {
    it('replaces the name and any qualifier of it, keeps a feature chain, and leaves everything else', async () => {
        const { rewriteReferences } = await import('../serializer/element-reference.js');
        const text = 'connection c : T connect pkg::sensor.portIn to other.sensor { doc /* sensor */ } // sensor\nsatisfy r by sensor; attribute :>> x = "sensor"; part sensor : S;';
        const result = rewriteReferences(text, 'pkg::sensor', 'pkg::device.sensor');
        expect(result.text).toBe('connection c : T connect pkg::device.sensor.portIn to other.sensor { doc /* sensor */ } // sensor\nsatisfy r by pkg::device.sensor; attribute :>> x = "sensor"; part sensor : S;');
        expect(result).toMatchObject({ count: 2, unwritable: 0 });
    });

    it('leaves a name qualified by another namespace, and counts a reference it cannot write', async () => {
        const { rewriteReferences } = await import('../serializer/element-reference.js');
        expect(rewriteReferences('allocate x to elsewhere::sensor;', 'pkg::sensor', 'p.sensor').count).toBe(0);
        expect(rewriteReferences('allocate x to sensor::portIn;', 'pkg::sensor', 'p.sensor')).toMatchObject({ count: 0, unwritable: 1 });
    });
});
