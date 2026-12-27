import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import {
    getEndedWorkstreamStatus,
    getWorkstreamLifecycleStatus,
    getWorkstreamStatusClass,
    getWorkstreamStatuses,
} from './workstreams.js';

function message(type: AgentMessageType, workstreamId: string, details?: AgentMessage['details']): AgentMessage {
    return { timestamp: 1, workflow_run_id: 'run-1', type, message: 'text', workstream_id: workstreamId, details };
}

function completed(workstreamId: string, status?: string): AgentMessage {
    return message(AgentMessageType.UPDATE, workstreamId, { workstream_event: 'completed', status });
}

describe('getWorkstreamLifecycleStatus', () => {
    it.each([
        ['terminated', 'terminated'],
        ['failed', 'failed'],
        ['completed', 'completed'],
        // Events stored without a status.
        [undefined, 'completed'],
        // A status added after this version.
        ['suspended', 'unconfirmed'],
    ])('reads a finish event with status %s as %s', (status, expected) => {
        expect(getWorkstreamLifecycleStatus(completed('research', status))).toBe(expected);
    });

    it('does not color a terminated workstream as a success', () => {
        expect(getWorkstreamStatusClass('terminated')).toBe('bg-destructive');
    });
});

describe('getWorkstreamStatuses', () => {
    it('tells a failed workstream from a completed one', () => {
        const statuses = getWorkstreamStatuses([
            message(AgentMessageType.QUESTION, 'main'),
            completed('ok', 'completed'),
            completed('ko', 'failed'),
            completed('killed', 'terminated'),
            message(AgentMessageType.THOUGHT, 'busy'),
        ]);
        expect(Object.fromEntries(statuses)).toEqual({
            main: 'running',
            ok: 'completed',
            ko: 'failed',
            killed: 'terminated',
            busy: 'running',
        });
    });

    it('keeps a sub-agent open while it waits for an answer, until the run ends', () => {
        const waiting = [message(AgentMessageType.REQUEST_INPUT, 'research')];
        expect(getWorkstreamStatuses(waiting).get('research')).toBe('running');
        const ended = [...waiting, message(AgentMessageType.COMPLETE, 'main')];
        expect(getWorkstreamStatuses(ended).get('research')).toBe('canceled');
    });

    it('does not show an end this version does not know as a success', () => {
        expect(getEndedWorkstreamStatus('suspended')).toBe('unconfirmed');
        expect(getEndedWorkstreamStatus('timeout')).toBe('timeout');
    });

    it('reopens a workstream that is launched again', () => {
        const relaunch = message(AgentMessageType.UPDATE, 'research', { workstream_event: 'launched' });
        expect(getWorkstreamStatuses([completed('research', 'failed'), relaunch]).get('research')).toBe('running');
    });

    it('shows a launch that failed as failed, unless its workstream already runs', () => {
        const failedLaunch = (id: string) => message(AgentMessageType.ERROR, id, { launch_tool_use_id: 'tool-1' });
        const statuses = getWorkstreamStatuses([
            message(AgentMessageType.UPDATE, 'browse', { event_class: 'activity' }),
            failedLaunch('browse'),
            message(AgentMessageType.UPDATE, 'research', { workstream_event: 'launched' }),
            failedLaunch('research'),
        ]);
        expect(Object.fromEntries(statuses)).toEqual({ browse: 'failed', research: 'running' });
    });

    it('closes what is still open when the main workstream ends', () => {
        const statuses = getWorkstreamStatuses([
            message(AgentMessageType.THOUGHT, 'research'),
            message(AgentMessageType.UPDATE, 'invoices', { workstream_event: 'launched', kind: 'process' }),
            message(AgentMessageType.COMPLETE, 'main'),
        ]);
        expect(Object.fromEntries(statuses)).toEqual({
            research: 'canceled',
            invoices: 'unconfirmed',
            main: 'completed',
        });
    });

    it.each([
        [AgentMessageType.COMPLETE, 'completed'],
        [AgentMessageType.TERMINATED, 'terminated'],
    ])('takes a %s for the end of the run only when it is the run of the transcript', (type, ended) => {
        const messages = [
            message(AgentMessageType.QUESTION, 'main'),
            message(AgentMessageType.THOUGHT, 'research'),
            message(type, 'main', { process_run_id: 'run-a' }),
        ];
        // The end of a child process run, which is posted on the main workstream too.
        expect(Object.fromEntries(getWorkstreamStatuses(messages, { runId: 'run-b' }))).toEqual({
            main: 'running',
            research: 'running',
        });
        // The end of a run that is itself a process.
        expect(Object.fromEntries(getWorkstreamStatuses(messages, { runId: 'run-a' }))).toEqual({
            main: ended,
            research: 'canceled',
        });
    });

    it('does not show a failed run or workstream that ended with a COMPLETE message as completed', () => {
        const failed = { outcome: 'failed' } as const;
        const statuses = getWorkstreamStatuses([
            message(AgentMessageType.COMPLETE, 'research', failed),
            message(AgentMessageType.COMPLETE, 'main', failed),
        ]);
        expect(Object.fromEntries(statuses)).toEqual({ research: 'failed', main: 'failed' });
    });

    it('keeps the failure a COMPLETE message told of when the workstream is then reported as completed', () => {
        const failed = message(AgentMessageType.COMPLETE, 'research', { outcome: 'failed' });
        const succeeded = message(AgentMessageType.COMPLETE, 'research', { outcome: 'success' });
        const relaunched = message(AgentMessageType.UPDATE, 'research', { workstream_event: 'launched' });
        const statusOf = (...messages: AgentMessage[]) => getWorkstreamStatuses(messages).get('research');

        expect(statusOf(failed, completed('research', 'completed'))).toBe('failed');
        expect(statusOf(failed, completed('research', 'terminated'))).toBe('terminated');
        expect(statusOf(failed, relaunched, succeeded, completed('research', 'completed'))).toBe('completed');
        expect(statusOf(failed, relaunched, completed('research', 'completed'))).toBe('completed');
    });

    it('closes what is still open when only the status of the run tells that it ended', () => {
        const messages = [message(AgentMessageType.THOUGHT, 'main'), message(AgentMessageType.THOUGHT, 'research')];
        expect(Object.fromEntries(getWorkstreamStatuses(messages, { isRunEnded: true }))).toEqual({
            main: 'unconfirmed',
            research: 'canceled',
        });
    });
});
