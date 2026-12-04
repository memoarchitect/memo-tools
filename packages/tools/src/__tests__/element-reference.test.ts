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

    it('follows a feature path through the element\'s own owners, so a part moved twice is re-pointed again', async () => {
        const { rewriteReferences } = await import('../serializer/element-reference.js');
        const id = 'pkg::Arm::effector::sensor::drive';
        const text = 'connection : C connect controller to effector.sensor.drive; connect x to pkg::Arm::effector.sensor.drive.portIn;';
        const result = rewriteReferences(text, id, 'effector.drive');
        expect(result.text).toBe('connection : C connect controller to effector.drive; connect x to effector.drive.portIn;');
        expect(result).toMatchObject({ count: 2, unwritable: 0 });
        // A path through anything else reaches another feature of that name.
        expect(rewriteReferences('connect a to other.sensor.drive;', id, 'effector.drive').count).toBe(0);
    });

    it('leaves a name qualified by another namespace, and counts a reference it cannot write', async () => {
        const { rewriteReferences } = await import('../serializer/element-reference.js');
        expect(rewriteReferences('allocate x to elsewhere::sensor;', 'pkg::sensor', 'p.sensor').count).toBe(0);
        expect(rewriteReferences('allocate x to sensor::portIn;', 'pkg::sensor', 'p.sensor')).toMatchObject({ count: 0, unwritable: 1 });
    });
});
