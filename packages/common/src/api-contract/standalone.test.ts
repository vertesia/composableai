import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApiContract, type PrecompiledApiValidators } from './engine.js';
import { ApiSchemaComponents } from './index.js';
import { compileStandaloneValidators } from './standalone.js';

const tempDirs: string[] = [];

afterAll(() => {
    for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

async function loadCompiledValidators(componentNames: string[]): Promise<{
    code: string;
    validators: PrecompiledApiValidators;
}> {
    const runtimeUrl = new URL('../../lib/api-contract/runtime.js', import.meta.url).href;
    const code = compileStandaloneValidators(ApiSchemaComponents, {
        componentNames,
        runtimeImportSpecifier: runtimeUrl,
    });
    const dir = mkdtempSync(path.join(tmpdir(), 'api-contract-standalone-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'validators.mjs');
    writeFileSync(file, code);
    const mod = (await import(pathToFileURL(file).href)) as {
        precompiledValidators: PrecompiledApiValidators;
    };
    return { code, validators: mod.precompiledValidators };
}

describe('compileStandaloneValidators', () => {
    it('emits pure ESM with no require() or createRequire calls', async () => {
        const { code, validators } = await loadCompiledValidators([
            'ToolCollectionObject',
            'ProcessDefinitionBody',
            'UpdateAccountPayload',
            'ModelOptions',
        ]);
        expect(code).not.toMatch(/\brequire\s*\(/);
        expect(code).not.toContain('createRequire');
        // Untagged union member components are exported automatically for expandUnion().
        expect(validators).toHaveProperty('ToolCollectionObject');
        expect(validators).toHaveProperty('ProcessDefinitionBody');
        expect(validators).toHaveProperty('BranchDefinition');
        expect(validators).toHaveProperty('BranchNodeBranchDefinition');
    });

    it('matches runtime AJV errors and issues identically without instantiating Ajv2020', async () => {
        const components = [
            'ToolCollectionObject',
            'ProcessDefinitionBody',
            'UpdateAccountPayload',
            'WorkflowUsageQuery',
        ];
        const { validators } = await loadCompiledValidators(components);

        const runtimeContract = createApiContract<Record<string, unknown>>(ApiSchemaComponents);
        const aotContract = createApiContract<Record<string, unknown>>(ApiSchemaComponents, {
            precompiledValidators: validators,
        });

        // Spy on Ajv2020.prototype.compile so any runtime compilation on the AOT contract fails.
        const compileSpy = vi.spyOn(Ajv2020.prototype, 'compile');

        const cases: Array<[string, unknown]> = [
            // Valid payload
            ['UpdateAccountPayload', { name: 'Acme' }],
            // Closed object with undeclared property
            ['UpdateAccountPayload', { name: 'Acme', quota_tier: 'enterprise' }],
            // Unicode length check exercising ucs2length runtime helper
            ['WorkflowUsageQuery', { workflow_class: '🚀'.repeat(10) }],
            ['WorkflowUsageQuery', { workflow_class: '' }],
            // Discriminated union missing required field on mcp branch
            [
                'ToolCollectionObject',
                {
                    type: 'mcp',
                    name: 'HubSpot',
                    namespace: 'hubspot',
                    description: 'HubSpot MCP',
                    auth: 'oauth',
                    url: 'https://mcp.hubspot.com',
                    oauth_app: 'hubspot',
                },
            ],
            // Discriminated union with unknown tag
            ['ToolCollectionObject', { type: 'nonesuch', url: 'https://example.com' }],
            // Untagged union attributing candidates at the same path
            [
                'ProcessDefinitionBody',
                {
                    format_version: 1,
                    process: 'demo',
                    initial: 'a',
                    context: { schema: { type: 'object' }, initial: {} },
                    nodes: {
                        a: {
                            type: 'condition',
                            branches: [{ label: 'Accepted', to: 'accepted', when: { '==': [{ var: 'ok' }, true] } }],
                        },
                    },
                },
            ],
            // Untagged union attributing candidates at different paths
            [
                'ProcessDefinitionBody',
                {
                    format_version: 1,
                    process: 'demo',
                    initial: 'a',
                    context: { schema: { type: 'object' }, initial: {} },
                    nodes: {
                        a: {
                            type: 'condition',
                            branches: [{ to: 'accepted', when: 'bad' }],
                        },
                    },
                },
            ],
            // Multiple undeclared properties gathered into one issue via parentSchema identity
            [
                'ProcessDefinitionBody',
                {
                    format_version: 1,
                    process: 'demo',
                    initial: 'a',
                    context: { schema: { type: 'object' }, initial: {} },
                    nodes: {},
                    $__parent: {},
                    $isNew: false,
                    _doc: {},
                },
            ],
        ];

        for (const [component, payload] of cases) {
            const aotResult = aotContract.validateApiResponse(component, payload);
            expect(compileSpy, `AOT contract compiled ${component} at runtime`).not.toHaveBeenCalled();

            compileSpy.mockRestore();
            const runtimeResult = runtimeContract.validateApiResponse(component, payload);
            expect(aotResult, `parity mismatch for ${component}`).toEqual(runtimeResult);
            vi.spyOn(Ajv2020.prototype, 'compile');
        }
        vi.restoreAllMocks();
    });

    it('supports registering precompiled validators after contract creation', async () => {
        const { validators } = await loadCompiledValidators(['UpdateAccountPayload']);
        const contract = createApiContract<Record<string, unknown>>(ApiSchemaComponents);
        contract.registerPrecompiledValidators(validators);

        const compileSpy = vi.spyOn(Ajv2020.prototype, 'compile');
        expect(contract.validateApiRequest('UpdateAccountPayload', { name: 'Acme' })).toEqual({
            valid: true,
            data: { name: 'Acme' },
        });
        expect(contract.validateApiRequest('UpdateAccountPayload', { name: 'Acme', extra: true }).valid).toBe(false);
        expect(compileSpy).not.toHaveBeenCalled();
        compileSpy.mockRestore();
    });

    it('ships precompiled validators for all published components in the built package', async () => {
        const builtUrl = new URL('../../lib/api-contract/validators.generated.js', import.meta.url).href;
        const mod = (await import(builtUrl)) as { precompiledValidators: PrecompiledApiValidators };
        expect(Object.keys(mod.precompiledValidators).sort()).toEqual(Object.keys(ApiSchemaComponents).sort());

        const contract = createApiContract<Record<string, unknown>>(ApiSchemaComponents, {
            precompiledValidators: mod.precompiledValidators,
        });
        const compileSpy = vi.spyOn(Ajv2020.prototype, 'compile');
        expect(contract.validateApiRequest('UpdateAccountPayload', { name: 'Acme' }).valid).toBe(true);
        expect(
            contract.validateApiResponse('ToolCollectionObject', { type: 'nonesuch', url: 'https://example.com' })
                .valid,
        ).toBe(false);
        expect(compileSpy).not.toHaveBeenCalled();
        compileSpy.mockRestore();
    }, 30_000);
});
