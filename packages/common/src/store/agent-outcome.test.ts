import { describe, expect, it } from 'vitest';
import { AgentMessageDetailsSchema } from '../api-schemas/agent-runs.js';
import {
    AGENT_ERROR_CODES,
    agentErrorCodeForReason,
    agentErrorDetails,
    endsAgentRun,
    getMessageError,
    getMessageOutcome,
} from './agent-outcome.js';
import { type AgentMessageDetails, AgentMessageType } from './workflow.js';

const outcome = (type: AgentMessageType, details?: AgentMessageDetails) => getMessageOutcome({ type, details });

describe('getMessageOutcome', () => {
    it.each([
        AgentMessageType.IDLE,
        AgentMessageType.REQUEST_INPUT,
        AgentMessageType.COMPLETE,
        AgentMessageType.TERMINATED,
    ])('returns the outcome a message of type %s states', (type) => {
        for (const value of ['success', 'interrupted', 'cancelled', 'failed'] as const) {
            expect(outcome(type, { outcome: value })).toBe(value);
        }
    });

    it('prefers the stated outcome to the older fields', () => {
        expect(outcome(AgentMessageType.TERMINATED, { outcome: 'cancelled', process_event: 'failed' })).toBe(
            'cancelled',
        );
    });

    it('returns nothing for a message that ends neither a turn nor a run', () => {
        expect(outcome(AgentMessageType.ANSWER, { outcome: 'success' })).toBeUndefined();
        expect(outcome(AgentMessageType.ERROR)).toBeUndefined();
    });

    it.each<[string, AgentMessageType, AgentMessageDetails | undefined, string | undefined]>([
        ['a stopped turn', AgentMessageType.IDLE, { status_reason: 'user_stopped' }, 'cancelled'],
        ['a denied approval', AgentMessageType.IDLE, { status_reason: 'tool_approval_denied' }, 'interrupted'],
        ['a budget pause', AgentMessageType.IDLE, { status_reason: 'awaiting_budget' }, 'interrupted'],
        ['a plain idle', AgentMessageType.IDLE, undefined, undefined],
        ['a request for input', AgentMessageType.REQUEST_INPUT, undefined, 'interrupted'],
        ['a failed completion', AgentMessageType.COMPLETE, { end_conversation_status: 'failure' }, 'failed'],
        ['a stated success', AgentMessageType.COMPLETE, { end_conversation_status: 'success' }, 'success'],
        ['a completed process', AgentMessageType.COMPLETE, { process_event: 'completed' }, 'success'],
        ['a plain completion', AgentMessageType.COMPLETE, {}, undefined],
        ['a crashed run', AgentMessageType.TERMINATED, { workflow_run_id: 'r' }, 'failed'],
        ['a cancelled process', AgentMessageType.TERMINATED, { process_event: 'cancelled' }, 'cancelled'],
        ['a failed process', AgentMessageType.TERMINATED, { process_event: 'failed' }, 'failed'],
        ['a process out of budget', AgentMessageType.TERMINATED, { process_event: 'budget_exhausted' }, 'failed'],
    ])('reads %s stored before the field existed', (_name, type, details, expected) => {
        expect(outcome(type, details)).toBe(expected);
    });

    it('falls back when the value is not one it knows', () => {
        const details = { outcome: 'paused' } as unknown as AgentMessageDetails;
        expect(outcome(AgentMessageType.IDLE, details)).toBeUndefined();
        expect(outcome(AgentMessageType.REQUEST_INPUT, details)).toBe('interrupted');
        expect(outcome(AgentMessageType.TERMINATED, details)).toBeUndefined();
        expect(outcome(AgentMessageType.COMPLETE, { ...details, end_conversation_status: 'failure' })).toBe('failed');
    });
});

describe('getMessageError', () => {
    it('returns the stated error', () => {
        const error = agentErrorDetails('rate_limit');
        expect(error).toMatchObject({ error_code: 'rate_limit', retryable: true });
        expect(getMessageError({ type: AgentMessageType.ERROR, details: { ...error } })).toEqual(error);
    });

    it('keeps a code it does not know, with a general message', () => {
        expect(getMessageError({ type: AgentMessageType.ERROR, details: { error_code: 'new_code' } })).toEqual({
            error_code: 'new_code',
            error_message: 'Something went wrong.',
        });
    });

    it('reads the reason of a message stored before the field existed', () => {
        expect(
            getMessageError({
                type: AgentMessageType.ERROR,
                details: { status_reason: 'tool_loop_circuit_breaker' },
            })?.error_code,
        ).toBe('tool_loop');
        expect(
            getMessageError({
                type: AgentMessageType.COMPLETE,
                details: { end_conversation_status: 'failure', end_conversation_reason: 'max_iterations' },
            })?.error_code,
        ).toBe('max_iterations');
    });

    it('never returns the raw cause of an older message', () => {
        expect(
            getMessageError({ type: AgentMessageType.ERROR, details: { root_cause: 'connect 10.0.0.1:27017' } }),
        ).toBeUndefined();
    });

    it('does not take an unrelated reason for an error', () => {
        expect(agentErrorCodeForReason('user_stopped')).toBeUndefined();
        expect(agentErrorCodeForReason('constructor')).toBeUndefined();
        expect(agentErrorCodeForReason(undefined)).toBeUndefined();
    });
});

describe('the published schema', () => {
    it('documents every known code', () => {
        const description = AgentMessageDetailsSchema.shape.error_code.unwrap().meta()?.description;
        for (const code of AGENT_ERROR_CODES) expect(description).toContain(`\`${code}\``);
    });

    it('accepts a new code and a new token count, and rejects a new outcome', () => {
        const parse = (details: unknown) => AgentMessageDetailsSchema.safeParse(details).success;
        expect(parse({ error_code: 'new_code', turn_usage: [{ model: 'm', audio_tokens: 3 }] })).toBe(true);
        expect(parse({ outcome: 'paused' })).toBe(false);
    });
});

describe('endsAgentRun', () => {
    it.each([AgentMessageType.COMPLETE, AgentMessageType.TERMINATED])(
        'takes a message of type %s for the end of the run it ends only',
        (type) => {
            expect(endsAgentRun({ type }, 'run')).toBe(true);
            expect(endsAgentRun({ type, workstream_id: 'main' }, undefined)).toBe(true);
            expect(endsAgentRun({ type, workstream_id: 'research' }, 'run')).toBe(false);
            const details = { process_run_id: 'process' };
            expect(endsAgentRun({ type, workstream_id: 'main', details }, 'process')).toBe(true);
            expect(endsAgentRun({ type, workstream_id: 'main', details }, 'run')).toBe(false);
            expect(endsAgentRun({ type, workstream_id: 'main', details }, undefined)).toBe(false);
        },
    );

    it('does not take the end of a turn for the end of the run', () => {
        expect(endsAgentRun({ type: AgentMessageType.IDLE }, 'run')).toBe(false);
    });
});
