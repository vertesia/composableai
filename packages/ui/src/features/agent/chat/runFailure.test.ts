import { type AgentMessage, type AgentMessageDetails, AgentMessageType, agentErrorDetails } from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import { findRunFailure, hideErrorCauses } from './runFailure';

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

    it.each([
        ['a new question', message(AgentMessageType.QUESTION, 'try again')],
        ['a restart', message(AgentMessageType.RESTARTING, 'Restarting')],
        ['an earlier end', message(AgentMessageType.TERMINATED, 'Ended', { outcome: 'failed' })],
        ['an earlier success', message(AgentMessageType.COMPLETE, 'Done', { outcome: 'success' })],
    ])('does not take an error from before %s for this failure', (_boundary, boundary) => {
        const earlier = message(AgentMessageType.ERROR, 'earlier', agentErrorDetails('timeout'));
        const end = message(AgentMessageType.TERMINATED, 'Ended', {
            outcome: 'failed',
            ...agentErrorDetails('timeout'),
        });
        expect(findRunFailure([earlier, boundary, end])).toEqual({ error: agentErrorDetails('timeout') });
    });

    it('reads past the end of a child process run, which is not the end of this run', () => {
        const child = message(AgentMessageType.TERMINATED, 'Process failed', {
            process_run_id: 'child',
            ...agentErrorDetails('tool_runtime'),
        });
        const error = message(AgentMessageType.ERROR, 'raw', agentErrorDetails('timeout'));
        expect(findRunFailure([error, child], 'run')).toEqual({ error: agentErrorDetails('timeout'), cause: 'raw' });
    });
});

describe('hideErrorCauses', () => {
    const t = (key: string) => `translated ${key}`;
    const raw = 'connect ECONNREFUSED 10.0.0.1';
    const hideOne = (shown: AgentMessage) => hideErrorCauses([shown], t)[0];

    it('replaces the raw text of an error by its safe text', () => {
        const known = message(AgentMessageType.ERROR, raw, agentErrorDetails('timeout'));
        expect(hideOne(known)).toEqual({ ...known, message: 'translated agent.runError.timeout' });

        const details = { error_code: 'from_a_newer_server', error_message: 'Safe text.' };
        expect(hideOne(message(AgentMessageType.ERROR, 'raw', details)).message).toBe('Safe text.');
    });

    it.each([AgentMessageType.ERROR, AgentMessageType.SYSTEM, AgentMessageType.COMPLETE, AgentMessageType.TERMINATED])(
        'takes the raw cause out of the details of a message of type %s, and leaves the original as it is',
        (type) => {
            const details = { ...agentErrorDetails('timeout'), tool_iteration: 2 };
            const original = message(type, 'text', { ...details, original_error: raw, root_cause: raw, error: raw });
            expect(hideOne(original).details).toEqual(details);
            expect(original.details).toMatchObject({ original_error: raw, root_cause: raw, error: raw });
        },
    );

    it('replaces the cause that follows the name of the step in the failure of a process', () => {
        const failed = message(AgentMessageType.SYSTEM, `Process failed at Load: ${raw}`, {
            ...agentErrorDetails('timeout'),
            error: raw,
        });
        expect(hideOne(failed).message).toBe('Process failed at Load: translated agent.runError.timeout');
    });

    it('hides the raw text of an error where the end of the run repeats it, and only there', () => {
        const details = agentErrorDetails('sandbox_unavailable');
        const end = (text: string, workstream?: string) =>
            message(AgentMessageType.COMPLETE, text, { outcome: 'failed', ...details }, workstream);
        const shown = hideErrorCauses(
            [
                message(AgentMessageType.ERROR, raw, details),
                end(raw),
                end('Two of three files are done.'),
                end(raw, 'b'),
            ],
            t,
        );
        expect(shown.map(({ message: text }) => text)).toEqual([
            'translated agent.runError.sandbox_unavailable',
            'translated agent.runError.sandbox_unavailable',
            'Two of three files are done.',
            raw,
        ]);
    });

    it('leaves an error without a code, and any other message, as it is', () => {
        const uncoded = message(AgentMessageType.ERROR, 'The file is too large.');
        const answer = message(AgentMessageType.ANSWER, 'Done', agentErrorDetails('timeout'));
        const tool = message(AgentMessageType.THOUGHT, 'Tool failed', { ...agentErrorDetails('timeout'), error: raw });
        expect(hideErrorCauses([uncoded, answer, tool], t)).toEqual([uncoded, answer, tool]);
    });
});
