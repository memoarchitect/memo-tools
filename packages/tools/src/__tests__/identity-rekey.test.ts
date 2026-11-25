// A writer that moves or renames an element knows its old id and its new one, so the element's persisted identity
// follows it: the next build finds its short id under the new key instead of minting another.

import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IDENTITY_FILENAME, parseIdentityRegistry, persistRekeyedIdentities, priorShortIds, rekeyIdentities, type IdentityRegistry } from '../model/identity-registry.js';

const registry = (): IdentityRegistry => ({
    'p::Sys::drive': { shortId: 'LGC-6', uuid: 'u-drive' },
    'p::Sys::drive::linkOut': { shortId: 'LGC-6:1', uuid: 'u-port' },
    'p::Sys::endEffector': { shortId: 'LGC-7', uuid: 'u-end' },
    'p::Sys::driver': { shortId: 'LGC-9' },
});

describe('a moved or renamed element', () => {
    it('keeps its short id and uuid, and its members theirs, under the new id', () => {
        const moved = rekeyIdentities(registry(), [{ from: 'p::Sys::drive', to: 'p::Sys::endEffector::drive' }]);
        expect(moved['p::Sys::endEffector::drive']).toEqual({ shortId: 'LGC-6', uuid: 'u-drive' });
        expect(moved['p::Sys::endEffector::drive::linkOut']).toEqual({ shortId: 'LGC-6:1', uuid: 'u-port' });
        expect(moved['p::Sys::drive']).toBeUndefined();
        // A key that only starts with the same letters is another element.
        expect(moved['p::Sys::driver']).toEqual({ shortId: 'LGC-9' });
        expect(priorShortIds(moved).get('p::Sys::endEffector::drive')).toBe('LGC-6');
    });

    it('never takes over a key another element holds', () => {
        const kept = rekeyIdentities(registry(), [{ from: 'p::Sys::drive', to: 'p::Sys::endEffector' }]);
        expect(kept['p::Sys::endEffector']).toEqual({ shortId: 'LGC-7', uuid: 'u-end' });
        expect(kept['p::Sys::drive']).toEqual({ shortId: 'LGC-6', uuid: 'u-drive' });
    });

    it('is written to the project\'s identity file', () => {
        const root = mkdtempSync(join(tmpdir(), 'identity-rekey-'));
        const next = persistRekeyedIdentities(root, registry(), [{ from: 'p::Sys::endEffector', to: 'p::Sys::toolEnd' }]);
        expect(parseIdentityRegistry(readFileSync(join(root, IDENTITY_FILENAME), 'utf-8'))).toEqual(next);
        expect(next['p::Sys::toolEnd']?.shortId).toBe('LGC-7');
    });
});
