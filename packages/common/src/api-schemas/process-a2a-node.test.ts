import { describe, expect, it } from 'vitest';
import { validateApiRequest, validateApiResponse } from './registry.js';

/** A process definition whose `a2a` node delegates to a remote agent, at the top level and as a foreach child. */
function definitionWithA2ANodes() {
    return {
        format_version: 1,
        process: 'invoice_review',
        initial: 'delegate',
        context: { schema: { type: 'object' }, initial: { invoices: [] } },
        nodes: {
            delegate: {
                type: 'a2a',
                a2a: { agent: 'invoices', on_input_required: 'human_task', max_input_turns: 2 },
                prompt: 'Read the invoice',
                timeout: 86_400,
                task: { title: 'The invoice agent has a question', fields: [] },
                writes: ['result'],
                transitions: [{ to: 'each' }],
            },
            each: {
                type: 'foreach',
                foreach: 'invoices',
                node: { type: 'a2a', a2a: { agent: 'invoices' }, prompt: 'Read {{item}}' },
                transitions: [{ to: 'done' }],
            },
            done: { type: 'final' },
        },
    };
}

describe('a2a process nodes', () => {
    it('are part of the process definition contract, in requests and responses', () => {
        expect(validateApiRequest('ProcessDefinitionBody', definitionWithA2ANodes())).toMatchObject({ valid: true });
        expect(validateApiResponse('ProcessDefinitionBody', definitionWithA2ANodes())).toMatchObject({ valid: true });
    });

    it('reject an a2a configuration without an agent or with an unknown field', () => {
        const definition = definitionWithA2ANodes();
        definition.nodes.delegate.a2a = { extra: true } as unknown as typeof definition.nodes.delegate.a2a;

        const result = validateApiRequest('ProcessDefinitionBody', definition);
        expect(result.valid).toBe(false);
        if (result.valid) return;
        expect(result.errors.join('\n')).toMatch(/a2a/);
    });
});
