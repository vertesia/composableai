import { describe, expect, it } from 'vitest';
import { normalizeApiParameters, validateApiRequest, validateApiResponse } from './registry.js';

/** What the server does with a query string: coerce it to the published types, then validate it. */
function checkDetailsStreamQuery(query: Record<string, string | string[]>) {
    const { value, undeclared } = normalizeApiParameters('StreamAgentRunDetailsQuery', query, 'query');
    return { value, undeclared, valid: validateApiRequest('StreamAgentRunDetailsQuery', value).valid };
}

describe('agent run details stream query contract', () => {
    it('declares every control of the stream and reads it from its query string form', () => {
        expect(
            checkDetailsStreamQuery({
                skip_history: 'true',
                signals_only: '1',
                mode: 'signals',
                last_event_id: 'run-a:12',
            }),
        ).toEqual({
            value: { skip_history: true, signals_only: true, mode: 'signals', last_event_id: 'run-a:12' },
            undeclared: [],
            valid: true,
        });
        expect(checkDetailsStreamQuery({}).valid).toBe(true);
    });
    it.each([
        ['skip_history', 'yes'],
        ['signals_only', 'maybe'],
        ['mode', 'everything'],
        ['last_event_id', ['run-a:1', 'run-a:2']],
    ])('rejects an invalid %s', (name, value) => {
        expect(checkDetailsStreamQuery({ [name]: value }).valid).toBe(false);
    });
});

describe('agent history delta wire contract', () => {
    it('accepts optional cursors and bounds their size', () => {
        expect(validateApiRequest('AgentRunDetailsQuery', { include_history: true, from: 'opaque' }).valid).toBe(true);
        expect(validateApiRequest('AgentRunDetailsQuery', { from: {} }).valid).toBe(false);
        expect(validateApiRequest('AgentRunDetailsQuery', { from: 'x'.repeat(12001) }).valid).toBe(false);
    });
    it('validates legacy, snapshot, and delta responses through the registered contract', () => {
        for (const mode of [undefined, 'snapshot', 'delta']) {
            expect(
                validateApiResponse('WorkflowRunWithDetails', {
                    started_at: null,
                    closed_at: null,
                    history: {
                        type: 'agent',
                        ...(mode ? { mode, next_from: 'opaque' } : {}),
                        agentTasks: [
                            {
                                history_id: 'run:activity:7',
                                taskType: 'tool_call',
                                toolName: 'test',
                                status: 'running',
                                scheduled_at: null,
                                started_at: null,
                                completed_at: null,
                            },
                        ],
                    },
                }).valid,
            ).toBe(true);
        }
        expect(
            validateApiResponse('WorkflowRunWithDetails', {
                started_at: null,
                closed_at: null,
                history: { type: 'agent', mode: 'append', agentTasks: [] },
            }).valid,
        ).toBe(false);
    });
});
