import { describe, expect, it, vi } from 'vitest';
import { createMemoryScratch } from './scratch.js';
import { ToolRegistry } from './ToolRegistry.js';
import type { Tool, ToolExecutionContext, ToolExecutionPayload } from './types.js';

function tool(overrides: Partial<Tool> = {}): Tool {
    return {
        name: 'lookup',
        description: 'Looks a customer up',
        input_schema: { type: 'object', properties: {} },
        run: async () => ({ is_error: false, content: '' }),
        ...overrides,
    };
}

describe('ToolRegistry definitions', () => {
    it('publishes the tool secrets a tool declares', () => {
        const registry = new ToolRegistry('crm', [tool({ required_secrets: ['crm_api_key'] })]);

        expect(registry.getDefinitions()[0]).toMatchObject({ name: 'lookup', required_secrets: ['crm_api_key'] });
    });

    it('publishes no secret field for a tool that declares none', () => {
        expect(new ToolRegistry('crm', [tool()]).getDefinitions()[0]).not.toHaveProperty('required_secrets');
    });
});

describe('ToolRegistry execution', () => {
    it('refuses calls from workers that omit required secrets before invoking the tool', async () => {
        const run = vi.fn<Tool['run']>().mockResolvedValue({ is_error: false, content: 'ok' });
        const registry = new ToolRegistry('crm', [tool({ required_secrets: ['crm_api_key', 'crm_password'], run })]);
        const context: ToolExecutionContext = {
            token: 'test-token',
            payload: {} as ToolExecutionContext['payload'],
            getClient: vi.fn(),
            scratch: createMemoryScratch(),
        };
        const payload: ToolExecutionPayload = {
            tool_use: { id: 'tool-call', tool_name: 'lookup', tool_input: {} },
        };

        await expect(registry.runTool(payload, context)).rejects.toMatchObject({
            status: 400,
            message: 'Missing required tool secrets: crm_api_key, crm_password',
        });
        await expect(
            registry.runTool({ ...payload, metadata: { secrets: { crm_api_key: 'test-key' } } }, context),
        ).rejects.toMatchObject({ status: 400, message: 'Missing required tool secrets: crm_password' });
        expect(run).not.toHaveBeenCalled();

        const complete = { ...payload, metadata: { secrets: { crm_api_key: 'test-key', crm_password: 'test-value' } } };
        await expect(registry.runTool(complete, context)).resolves.toMatchObject({ content: 'ok' });
        expect(run).toHaveBeenCalledExactlyOnceWith(complete, context);
    });
});
