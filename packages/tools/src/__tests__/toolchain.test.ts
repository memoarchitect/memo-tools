import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MEMOConfig } from '../model/config.js';
import {
    MissingToolError,
    ProviderRegistry,
    UnknownProviderError,
    type ProviderContext,
    type ProviderRunResult,
    type ValidatorDescriptor,
} from '../toolchain/registry.js';
import { createDefaultRegistry } from '../toolchain/default-registry.js';
import { resolveToolchain, ToolchainNotConfiguredError } from '../toolchain/effective.js';
import { DEFAULT_COMPILER } from '../toolchain/providers/default-compiler.js';
import { compileServesValidator, runPackager, runValidator } from '../toolchain/operations.js';
import { buildSysideInvocation, SYSIDE_FREE } from '../toolchain/providers/syside.js';
import { buildSysandInvocation } from '../toolchain/providers/sysand.js';

const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function config(toolchain?: MEMOConfig['toolchain']): MEMOConfig {
    return { modelName: 'test', toolchain };
}

function context(toolchain: MEMOConfig['toolchain'], extra: Partial<ProviderContext> = {}): ProviderContext {
    return { config: config(toolchain), projectDir: '/project', ...extra };
}

describe('role resolution', () => {
    it('fills the compiler roles with the default for settings that name nothing, and no packager', () => {
        const registry = createDefaultRegistry();
        const effective = resolveToolchain(config(), registry);
        expect(effective.selections).toEqual([
            { role: 'validator', provider: DEFAULT_COMPILER, source: 'default' },
            { role: 'lowering', provider: 'opensysml', source: 'default' },
        ]);
        expect(DEFAULT_COMPILER).toBe('syside-free');
        expect(effective.lowering).toBe('opensysml');
        expect(() => effective.packager).toThrow(/Set toolchain\.packager/);
    });

    it('reads toolchain.compiler as the stage 1 compiler: validator and lowering together', () => {
        const registry = createDefaultRegistry();
        const effective = resolveToolchain(config({ compiler: 'opensysml' }), registry);
        expect(effective.validator).toBe('opensysml');
        expect(effective.lowering).toBe('opensysml');
        // It never meant packaging, so packaging is still unset.
        expect(() => effective.packager).toThrow(ToolchainNotConfiguredError);
        expect(effective.deprecations).toEqual([]);
    });

    it('selects SysIDE for both roles, since it now lowers through stage 2', () => {
        const registry = createDefaultRegistry();
        const effective = resolveToolchain(config({ compiler: 'syside' }), registry);
        expect(effective.validator).toBe('syside');
        expect(effective.lowering).toBe('syside');
        expect(effective.selections.find(s => s.role === 'lowering')?.source).toBe('compiler');
        expect(effective.deprecations).toEqual([]);
    });

    it('pairs SysIDE Free, which cannot lower, with the lowering it names', () => {
        const registry = createDefaultRegistry();
        const effective = resolveToolchain(config({ compiler: 'syside-free' }), registry);
        expect(effective.validator).toBe('syside-free');
        expect(effective.lowering).toBe('opensysml');
        expect(effective.selections.find(s => s.role === 'lowering')?.source).toBe('compiler');
        expect(effective.deprecations).toEqual([]);
        // Two providers, so the compile's check does not stand in for the validator's.
        expect(compileServesValidator(config({ compiler: 'syside-free' }), registry)).toBe(false);
    });

    it('offers the three compilers, each with the name a panel shows', () => {
        const leaf = createDefaultRegistry().schema().find(l => l.path === 'compiler');
        expect(leaf?.values).toEqual(['syside', 'syside-free', 'opensysml']);
        expect(leaf?.valueLabels).toEqual({ 'syside': 'SysIDE Pro', 'syside-free': 'SysIDE Free', 'opensysml': 'OpenSysML' });
    });

    it('leaves a role unset when the compiler cannot fill it, and says so', () => {
        const registry = createDefaultRegistry();
        registry.register({
            id: 'checkonly', role: 'validator', capabilities: ['check'],
            probe: () => ({ available: true, transport: 'in-process' }),
            create: () => { throw new Error('not run'); },
        });
        const effective = resolveToolchain(config({ compiler: 'checkonly' }), registry);
        expect(effective.validator).toBe('checkonly');
        expect(() => effective.lowering).toThrow(ToolchainNotConfiguredError);
        expect(effective.deprecations.join(' ')).toContain('not registered for the lowering role');
    });

    it('lets an explicit role key win over toolchain.compiler', () => {
        const registry = createDefaultRegistry();
        const effective = resolveToolchain(
            config({ compiler: 'syside', lowering: 'opensysml' }), registry);
        expect(effective.validator).toBe('syside');
        expect(effective.lowering).toBe('opensysml');
        expect(effective.selections.find(s => s.role === 'lowering')?.source).toBe('settings');
        expect(effective.selections.find(s => s.role === 'validator')?.source).toBe('compiler');
    });

    it('takes the validator verdict from stage 1 only when one provider fills both roles', () => {
        const registry = createDefaultRegistry();
        expect(compileServesValidator(config({ compiler: 'syside' }), registry)).toBe(true);
        // Two providers: the validator's verdict is its own, not stage 1's.
        expect(compileServesValidator(config({ compiler: 'syside', lowering: 'opensysml' }), registry)).toBe(false);
        expect(compileServesValidator(config({ validator: 'opensysml', lowering: 'syside' }), registry)).toBe(false);
    });

    it('runs the SysIDE CLI after all when a setting only it reads is in effect', () => {
        const registry = createDefaultRegistry();
        const syside = (settings: Record<string, unknown>) =>
            config({ compiler: 'syside', syside: settings } as MEMOConfig['toolchain']);
        expect(compileServesValidator(syside({ diagnose: 'all', warningsAsErrors: false }), registry)).toBe(true);
        expect(compileServesValidator(syside({ configFile: 'syside.toml' }), registry)).toBe(false);
        expect(compileServesValidator(syside({ diagnose: 'project' }), registry)).toBe(false);
    });

    it('reports the live roster when a provider is not registered for a role', () => {
        const registry = createDefaultRegistry();
        // `sysand` is a real provider — for packaging. Asking it to validate is
        // an unknown-provider error naming what *is* registered, not a
        // hardcoded "choose one or the other" message.
        expect(() => resolveToolchain(config({ validator: 'sysand' }), registry))
            .toThrow(UnknownProviderError);
        expect(() => resolveToolchain(config({ packager: 'syside' }), registry))
            .toThrow(/Registered package providers: /);
    });
});

describe('provider invocations', () => {
    it('builds a configured syside invocation', () => {
        expect(buildSysideInvocation(context({
            validator: 'syside',
            syside: {
                executable: './bin/syside',
                configFile: './config/syside.toml',
                warningsAsErrors: true,
            },
        }))).toEqual({
            command: '/project/bin/syside',
            args: [
                'check', '--colour', 'no', '--diagnose', 'all',
                '--config', '/project/config/syside.toml',
                '--warnings-as-errors', '/project',
            ],
            provider: 'syside',
        });
    });

    it('passes configured diagnostic scope and deduplicated includes to syside', () => {
        expect(buildSysideInvocation(context(
            { validator: 'syside', syside: { diagnose: 'none' } },
            { includeDirs: ['/content/src', '/content/src'] },
        ))).toMatchObject({
            args: [
                'check', '--colour', 'no', '--diagnose', 'none',
                '--warnings-as-errors', '--include', '/content/src', '/project',
            ],
        });
    });

    it('allows strict warning handling to be disabled explicitly', () => {
        expect(buildSysideInvocation(context({
            validator: 'syside',
            syside: { warningsAsErrors: false },
        }), '0.10.3')).toMatchObject({
            args: ['check', '--colour', 'no', '--diagnose', 'all', '/project'],
        });
    });

    it('runs SysIDE Free from its own executable and settings, never the Pro ones', () => {
        const proSettings = context({ compiler: 'syside-free', syside: { executable: '/pro/syside', diagnose: 'none' } });
        if (SYSIDE_FREE.defaultExecutable) {
            const invocation = buildSysideInvocation(proSettings, '0.11.3', SYSIDE_FREE);
            expect(invocation.provider).toBe('syside-free');
            expect(invocation.command).toBe(SYSIDE_FREE.defaultExecutable);
            expect(invocation.args).toEqual(['check', '--colour', 'no', '--diagnose', 'all', '--warnings-as-errors', '/project']);
        } else {
            // No install location of its own: `syside` on PATH may be Pro, so the setting must say.
            expect(() => buildSysideInvocation(proSettings, '0.11.3', SYSIDE_FREE)).toThrow(/syside-free\.executable/);
        }
        expect(buildSysideInvocation(context({ 'syside-free': { executable: '/opt/syside/syside' } }), '0.11.3', SYSIDE_FREE).command)
            .toBe('/opt/syside/syside');
    });

    it('builds a configured sysand invocation', () => {
        expect(buildSysandInvocation(context(
            { packager: 'sysand', sysand: { executable: 'sysand-custom', configFile: 'sysand.toml' } },
            { outputPath: '/project/model.kpar' },
        ))).toEqual({
            command: 'sysand-custom',
            args: ['--config-file', '/project/sysand.toml', 'build', '/project/model.kpar'],
            provider: 'sysand',
        });
    });
});

describe('running providers', () => {
    it.skipIf(process.platform === 'win32')('executes a configured external packager', async () => {
        const project = mkdtempSync(join(tmpdir(), 'memo-toolchain-'));
        tempDirs.push(project);
        // A package that says where its sources are (a project would need a compile to read its libraries).
        writeFileSync(join(project, 'memo.package.yaml'), 'name: pkg\nsysmlDir: ./src\n');
        mkdirSync(join(project, 'src'));
        writeFileSync(join(project, 'src', 'a.sysml'), 'package A;\n');
        const packager = join(project, 'packager');
        const output = join(project, 'model.kpar');
        // The packager is asked to `include` the sources and then to `build` the archive.
        writeFileSync(packager, '#!/bin/sh\n[ "$1" = "--config-file" ] && shift 2\ncase "$1" in build) touch "$2";; esac\n');
        chmodSync(packager, 0o755);

        const result = await runPackager({
            config: config({ packager: 'sysand', sysand: { executable: packager, configFile: 'sysand.toml' } }),
            projectDir: project,
            outputPath: output,
        });
        expect(result.provider).toBe('sysand');
        expect(result.accepted).toBe(true);
        expect(existsSync(output)).toBe(true);
    });

    it('fails with a missing-tool error and never downgrades to another provider', async () => {
        const project = mkdtempSync(join(tmpdir(), 'memo-toolchain-'));
        tempDirs.push(project);
        const settings = config({
            validator: 'syside',
            syside: { executable: join(project, 'definitely-not-here') },
        });
        // The contract that matters is the *absence* of a fallback: a selected
        // tool that is not there must never quietly become a different one.
        const result = await runValidator({ config: settings, projectDir: project }).catch(e => e);
        expect(result).toBeInstanceOf(MissingToolError);
        expect((result as Error).message).toMatch(/does not silently fall back/);
    });
});

// The §1.2 claim, made falsifiable: adding a provider is one new file plus one
// registration line. This test *is* the new file; the registration line is the
// `.register(...)` below. If either the registry, the CLI schema, or role
// resolution had to learn about this provider, this test could not pass.
const STUB_ID = 'stub-validator';

const stubValidatorDescriptor: ValidatorDescriptor = {
    id: STUB_ID,
    role: 'validator',
    capabilities: ['parse-only'],
    settingsSchema: [
        { path: `${STUB_ID}.executable`, type: 'string', description: 'Stub executable.' },
    ],
    probe: () => ({ available: true, transport: 'in-process', version: '0.0.0-stub' }),
    create: (ctx: ProviderContext) => ({
        id: STUB_ID,
        role: 'validator' as const,
        transport: 'in-process' as const,
        invocation: () => undefined,
        async run(): Promise<ProviderRunResult> {
            return {
                provider: STUB_ID,
                providerVersion: '0.0.0-stub',
                transport: 'in-process',
                accepted: true,
                diagnostics: [],
            };
        },
    }),
};

describe('modularity — a new provider costs one file and one registration', () => {
    function registryWithStub(): ProviderRegistry {
        return createDefaultRegistry().register(stubValidatorDescriptor);
    }

    it('is selectable by ID with no change to role resolution', () => {
        const effective = resolveToolchain(config({ validator: STUB_ID }), registryWithStub());
        expect(effective.validator).toBe(STUB_ID);
    });

    it('appears in the probe roster and in the generated CLI schema', () => {
        const registry = registryWithStub();
        expect(registry.ids('validator')).toContain(STUB_ID);
        const paths = registry.schema().map(leaf => leaf.path);
        // Its own settings leaf, contributed by the descriptor.
        expect(paths).toContain(`${STUB_ID}.executable`);
        // And it is offered as a value of the role-selection leaf, because that
        // leaf's values are read from the registry rather than written down.
        expect(registry.schema().find(l => l.path === 'validator')?.values).toContain(STUB_ID);
    });

    it('runs through the same operation every other provider runs through', async () => {
        const project = mkdtempSync(join(tmpdir(), 'memo-toolchain-'));
        tempDirs.push(project);
        const result = await runValidator({
            config: config({ validator: STUB_ID }),
            projectDir: project,
            registry: registryWithStub(),
        });
        expect(result.provider).toBe(STUB_ID);
        expect(result.accepted).toBe(true);
    });

    it('does not leak into the shipped registry', () => {
        expect(createDefaultRegistry().ids('validator')).not.toContain(STUB_ID);
    });
});

describe('registry invariants', () => {
    it('refuses a duplicate registration for one role', () => {
        const registry = new ProviderRegistry().register(stubValidatorDescriptor);
        expect(() => registry.register(stubValidatorDescriptor)).toThrow(/already registered/);
    });
});
