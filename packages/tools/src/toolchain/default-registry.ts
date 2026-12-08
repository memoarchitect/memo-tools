// ─── The registration surface ────────────────────────────────────────────────
//
// This is the whole of it. Adding a provider is one new adapter file plus one
// `register(...)` line here — a modularity test asserts exactly that, by
// registering a stub provider and checking nothing else had to change.
// ─────────────────────────────────────────────────────────────────────────────

import { ProviderRegistry } from './registry.js';
import { internalPackageDescriptor } from './providers/internal-package.js';
import { openSysMLValidatorDescriptor } from './providers/opensysml.js';
import { openSysMLLoweringDescriptor } from './providers/opensysml-lowering.js';
import { sysideValidatorDescriptor } from './providers/syside.js';
import { sysideLoweringDescriptor } from './providers/syside-lowering.js';
import { sysmlToolkitValidatorDescriptor } from './providers/sysml-toolkit.js';
import { sysmlToolkitLoweringDescriptor } from './providers/sysml-toolkit-lowering.js';
import { sysandPackageDescriptor } from './providers/sysand.js';

/**
 * Build a registry with the providers that ship with MEMO.
 *
 * Order is registration order, which is the order roles are listed in. It
 * carries no precedence, and no provider is a default: the project's settings
 * choose.
 */
export function createDefaultRegistry(): ProviderRegistry {
    return new ProviderRegistry()
        .register(internalPackageDescriptor)
        .register(sysideValidatorDescriptor)
        .register(sysideLoweringDescriptor)
        .register(openSysMLLoweringDescriptor)
        .register(openSysMLValidatorDescriptor)
        .register(sysmlToolkitLoweringDescriptor)
        .register(sysmlToolkitValidatorDescriptor)
        .register(sysandPackageDescriptor);
}

/** The registry commands use when they are not given one. */
export const defaultRegistry: ProviderRegistry = createDefaultRegistry();
