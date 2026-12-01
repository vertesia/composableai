import { describe, expect, it } from 'vitest';
import { ToolRegistry } from './ToolRegistry.js';
import type { Tool } from './types.js';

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
