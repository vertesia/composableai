import { type AgentMessage, type AgentMessageDetails, AgentMessageType, agentErrorDetails } from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import { findRunFailure, hideErrorCause } from './runFailure';

function message(type: AgentMessageType, text: string, details?: AgentMessageDetails, workstream?: string) {
    return {
        type,
        message: text,
        details,
        workstream_id: workstream,
        timestamp: 1,
        workflow_run_id: 'r',
    } as AgentMessage;
}

describe('findRunFailure', () => {
    it('reads the code and the raw cause of the last error', () => {
        expect(
            findRunFailure([
                message(
                    AgentMessageType.ERROR,
                    'connect ECONNREFUSED 10.0.0.1',
                    agentErrorDetails('provider_unavailable'),
                ),
            ]),
        ).toEqual({ error: agentErrorDetails('provider_unavailable'), cause: 'connect ECONNREFUSED 10.0.0.1' });
    });

    it('takes the code from the message that ended the run and the cause from the error before it', () => {
        expect(
            findRunFailure([
                message(AgentMessageType.ERROR, 'raw', agentErrorDetails('tool_loop')),
                message(AgentMessageType.COMPLETE, 'Stopped', { outcome: 'failed', ...agentErrorDetails('tool_loop') }),
            ]),
        ).toEqual({ error: agentErrorDetails('tool_loop'), cause: 'raw' });
    });

    it('does not pair the code with the cause of an earlier, different error', () => {
        expect(
            findRunFailure([
                message(AgentMessageType.ERROR, 'earlier', agentErrorDetails('timeout')),
                message(AgentMessageType.TERMINATED, 'Ended', agentErrorDetails('max_iterations')),
            ]),
        ).toEqual({ error: agentErrorDetails('max_iterations') });
    });

    it('has only the raw cause for a run stored before messages carried a code', () => {
        expect(findRunFailure([message(AgentMessageType.ERROR, 'Workflow failed')])).toEqual({
            cause: 'Workflow failed',
        });
    });

    it('ignores the errors of other workstreams and of tools', () => {
        expect(
            findRunFailure([
                message(AgentMessageType.ERROR, 'child', agentErrorDetails('timeout'), 'child'),
                message(AgentMessageType.THOUGHT, 'tool', agentErrorDetails('permission')),
            ]),
        ).toEqual({});
    });
});

describe('hideErrorCause', () => {
    const t = (key: string) => `translated ${key}`;

    it('replaces the raw text of an error by its safe text', () => {
        const known = message(AgentMessageType.ERROR, 'connect ECONNREFUSED 10.0.0.1', agentErrorDetails('timeout'));
        expect(hideErrorCause(known, t)).toEqual({ ...known, message: 'translated agent.runError.timeout' });

        const details = { error_code: 'from_a_newer_server', error_message: 'Safe text.' };
        expect(hideErrorCause(message(AgentMessageType.ERROR, 'raw', details), t).message).toBe('Safe text.');
    });

    it('leaves an error without a code, and any other message, as it is', () => {
        const uncoded = message(AgentMessageType.ERROR, 'The file is too large.');
        const answer = message(AgentMessageType.ANSWER, 'Done', agentErrorDetails('timeout'));
        expect(hideErrorCause(uncoded, t)).toBe(uncoded);
        expect(hideErrorCause(answer, t)).toBe(answer);
    });
});
