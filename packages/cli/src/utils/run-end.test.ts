import { type AgentMessage, type AgentMessageDetails, AgentMessageType, agentErrorDetails } from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import { runEndLine } from './run-end.js';

function message(type: AgentMessageType, details?: AgentMessageDetails, workstream_id = 'main'): AgentMessage {
    return { type, message: 'text', details, workstream_id, timestamp: 1, workflow_run_id: 'run-1' };
}

describe('runEndLine', () => {
    it('says why a run failed, and whether running it again may work', () => {
        expect(
            runEndLine(
                message(AgentMessageType.TERMINATED, { outcome: 'failed', ...agentErrorDetails('rate_limit') }),
                'run',
            ),
        ).toBe('The run failed: Too many requests were made in a short time. (rate_limit) Running it again may work.');
        expect(
            runEndLine(
                message(AgentMessageType.COMPLETE, { outcome: 'failed', ...agentErrorDetails('max_iterations') }),
                'run',
            ),
        ).toBe('The run failed: The agent reached its maximum number of steps. (max_iterations)');
    });

    it('says a run was cancelled', () => {
        expect(runEndLine(message(AgentMessageType.TERMINATED, { outcome: 'cancelled' }), 'run')).toBe(
            'The run was cancelled.',
        );
    });

    it('reads a failure stored before messages carried an outcome', () => {
        expect(runEndLine(message(AgentMessageType.TERMINATED), 'run')).toBe('The run failed.');
    });

    it('says nothing for a success, an unknown outcome, a turn, or the end of a workstream', () => {
        expect(runEndLine(message(AgentMessageType.COMPLETE, { outcome: 'success' }), 'run')).toBeUndefined();
        expect(runEndLine(message(AgentMessageType.COMPLETE), 'run')).toBeUndefined();
        expect(runEndLine(message(AgentMessageType.IDLE, { outcome: 'cancelled' }), 'run')).toBeUndefined();
        expect(runEndLine(message(AgentMessageType.TERMINATED, { outcome: 'failed' }, 'child'), 'run')).toBeUndefined();
    });

    it('says nothing for the end of a child process run, which is posted on the main workstream too', () => {
        const end = message(AgentMessageType.TERMINATED, { outcome: 'failed', process_run_id: 'child' });
        expect(runEndLine(end, 'run')).toBeUndefined();
        expect(runEndLine(end, 'child')).toBe('The run failed.');
    });
});
