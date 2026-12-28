import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import { deriveWorkstreamsFromMessages, mergeWorkstreamQuery, needsWorkstreamPolling } from './workstreamRecords.js';
import { getWorkstreamTiming, type WorkstreamInfo } from './workstreams.js';

let clock = 1_000;

function message(overrides: Partial<AgentMessage>): AgentMessage {
    clock += 1_000;
    return { timestamp: clock, workflow_run_id: 'run-1', type: AgentMessageType.UPDATE, message: '', ...overrides };
}

/** A lifecycle message as a run that posts every end at once sends it; `reports_end` marks its launches. */
function event(name: string, details: Record<string, unknown> = {}, workstreamId = 'research'): AgentMessage {
    return message({
        workstream_id: workstreamId,
        details: {
            event_class: 'activity',
            workstream_event: name,
            workstream_id: workstreamId,
            launch_id: `launch-${workstreamId}`,
            kind: 'agent',
            ...(name === 'launched' && { reports_end: true }),
            ...details,
        },
    });
}

function canceling(): AgentMessage {
    return event('canceling', {
        workstream_event: undefined,
        status: 'canceling',
        event: { type: 'workstream.canceling', launch_id: 'launch-research', workstream_id: 'research' },
    });
}

function failedLaunch(workstreamId: string, toolUseId: string, details: Record<string, unknown> = {}): AgentMessage {
    return message({
        type: AgentMessageType.ERROR,
        workstream_id: workstreamId,
        details: { event_class: 'activity', launch_tool_use_id: toolUseId, ...details },
    });
}

const derive = (...messages: AgentMessage[]) => deriveWorkstreamsFromMessages(messages, 'agent-run-1');
const statuses = (workstreams: WorkstreamInfo[]) => workstreams.map((ws) => [ws.launch_id, ws.status]);

const running = (overrides: Record<string, unknown> = {}) => ({
    launch_id: 'launch-research',
    workstream_id: 'research',
    interaction: 'sys:AdhocTaskAgent',
    started_at: 5_000,
    elapsed_ms: 1_000,
    deadline_ms: 60_000,
    status: 'running' as const,
    child_workflow_id: 'child',
    ...overrides,
});
const finished = (overrides: Record<string, unknown> = {}) => ({
    launch_id: 'launch-research',
    workstream_id: 'research',
    status: 'completed' as const,
    child_workflow_id: 'child',
    duration_ms: 4_000,
    ...overrides,
});

describe('deriveWorkstreamsFromMessages', () => {
    it('shows a sub-agent as failed when its own COMPLETE message says it failed', () => {
        const complete = (outcome: 'failed' | 'success') =>
            message({ type: AgentMessageType.COMPLETE, workstream_id: 'research', details: { outcome } });

        expect(statuses(derive(event('launched'), complete('failed')))).toEqual([['launch-research', 'failed']]);
        expect(statuses(derive(event('launched'), complete('success')))).toEqual([['launch-research', 'completed']]);
    });

    it('keeps that failure when the workstream is then reported as completed, until it is resumed', () => {
        const failed = [
            event('launched'),
            message({ type: AgentMessageType.COMPLETE, workstream_id: 'research', details: { outcome: 'failed' } }),
        ];
        const end = event('completed', { status: 'completed' });
        expect(statuses(derive(...failed, end))).toEqual([['launch-research', 'failed']]);

        const resumed = [event('launched', { resume_count: 1 }), event('completed', { resume_count: 1 })];
        expect(statuses(derive(...failed, end, ...resumed))).toEqual([['launch-research', 'completed']]);
    });

    it('takes timing and phase from the messages', () => {
        const launch = event('launched', { deadline_ms: 60_000 });
        const [open] = derive(
            launch,
            message({ workstream_id: 'research', details: { tool: 'web_search', tool_event: 'started' } }),
        );
        expect(open).toMatchObject({ started_at: launch.timestamp, deadline_ms: 60_000, phase: 'executing_tool' });

        const [ended] = derive(launch, event('completed', { status: 'failed', duration_ms: 7_000 }));
        expect(ended).toMatchObject({ status: 'failed', elapsed_ms: 7_000 });
    });

    it('shows a cancellation, then the end', () => {
        const launch = event('launched');
        expect(statuses(derive(launch, canceling()))).toEqual([['launch-research', 'canceling']]);
        const end = event('completed', { status: 'canceled' });
        expect(statuses(derive(launch, canceling(), end))).toEqual([['launch-research', 'canceled']]);
    });

    it('is not reopened by messages that come late or twice', () => {
        const launch = event('launched');
        const end = event('completed', { status: 'failed' });
        const late = [launch, canceling(), message({ workstream_id: 'research', type: AgentMessageType.COMPLETE })];
        expect(statuses(derive(launch, end, ...late))).toEqual([['launch-research', 'failed']]);
    });

    it('reopens a resumed workstream and ignores what is left of its previous run', () => {
        const resume = event('launched', { resume_count: 1 });
        const resumed = derive(
            event('launched'),
            event('completed', { status: 'completed', duration_ms: 50_000 }),
            resume,
            event('completed', { status: 'completed', duration_ms: 50_000 }),
        );
        expect(statuses(resumed)).toEqual([['launch-research', 'running']]);
        expect(resumed[0]).toMatchObject({ resume_count: 1, started_at: resume.timestamp });
        expect(resumed[0].elapsed_ms).toBeLessThan(50_000);
    });

    it('reopens a workstream launched again by an older worker, which does not count resumes', () => {
        const relaunched = derive(
            event('launched', { reports_end: undefined }),
            event('completed', { status: 'completed' }),
            event('launched', { reports_end: undefined }),
        );
        expect(statuses(relaunched)).toEqual([['launch-research', 'running']]);
    });

    it('takes the end of a resumed run from an older worker, which names the run but does not count resumes', () => {
        const messages = [
            event('launched', { child_workflow_run_id: 'child-run-1' }),
            event('launched', { child_workflow_run_id: 'child-run-2', resume_count: 1 }),
        ];
        const end = (details: Record<string, unknown>) => event('completed', { status: 'failed', ...details });
        expect(statuses(derive(...messages, end({ child_workflow_run_id: 'child-run-2' })))).toEqual([
            ['launch-research', 'failed'],
        ]);
        for (const stale of [
            { child_workflow_run_id: 'child-run-1' },
            { child_workflow_run_id: 'child-run-1', resume_count: 0 },
            {},
        ]) {
            expect(statuses(derive(...messages, end(stale)))).toEqual([['launch-research', 'running']]);
        }
    });

    it('keeps a failed launch apart from a running workstream with the same ID', () => {
        const workstreams = derive(
            event('launched'),
            failedLaunch('research', 'tool-2'),
            message({ workstream_id: 'research', type: AgentMessageType.THOUGHT }),
        );
        expect(statuses(workstreams)).toEqual([
            ['launch-research', 'running'],
            ['failed-launch:tool-2', 'failed'],
        ]);
    });

    it('gives a failed launch the messages of its preparation, and a retry a record of its own', () => {
        const preparing = message({ workstream_id: 'browser', message: 'Provisioning' });
        const failure = failedLaunch('browser', 'tool-1', { tool_event: 'failed', tool_status: 'error' });
        expect(statuses(derive(preparing, failure))).toEqual([['failed-launch:tool-1', 'failed']]);
        expect(statuses(derive(preparing, failure, event('launched', {}, 'browser')))).toEqual([
            ['launch-browser', 'running'],
            ['failed-launch:tool-1', 'failed'],
        ]);
    });
});

describe('needsWorkstreamPolling', () => {
    const legacyLaunch = event('launched', { reports_end: undefined });

    it('is needed only while a workstream launched without the marker is open', () => {
        expect(needsWorkstreamPolling(derive(event('launched')))).toBe(false);
        expect(needsWorkstreamPolling(derive(legacyLaunch))).toBe(true);
        expect(needsWorkstreamPolling(derive(legacyLaunch, event('completed', { status: 'completed' })))).toBe(false);
    });

    it('stops once the run answered that the workstream ended', () => {
        const merged = mergeWorkstreamQuery(derive(legacyLaunch), { running: [], completed: [finished()], known: [] });
        expect(statuses(merged)).toEqual([['launch-research', 'completed']]);
        expect(needsWorkstreamPolling(merged)).toBe(false);
    });

    it('is needed again when an older worker resumes a workstream that an earlier answer ended', () => {
        const legacyRun = (runId: string) =>
            event('launched', { reports_end: undefined, child_workflow_run_id: runId });
        const first = legacyRun('child-run-1');
        const known = derive(first);
        // Neither the launch messages nor the answer count resumes, and the answer does not name the run that ended.
        const answer = { running: [], completed: [finished()], known };
        expect(needsWorkstreamPolling(mergeWorkstreamQuery(known, answer))).toBe(false);

        const resumed = derive(first, legacyRun('child-run-2'));
        const merged = mergeWorkstreamQuery(resumed, answer);
        expect(statuses(merged)).toEqual([['launch-research', 'running']]);
        expect(needsWorkstreamPolling(merged)).toBe(true);

        const next = mergeWorkstreamQuery(resumed, { ...answer, known: resumed });
        expect(statuses(next)).toEqual([['launch-research', 'completed']]);
    });
});

describe('mergeWorkstreamQuery', () => {
    it('keeps the failure a COMPLETE message told of, until the workstream is resumed', () => {
        const failed = derive(
            event('launched'),
            message({ type: AgentMessageType.COMPLETE, workstream_id: 'research', details: { outcome: 'failed' } }),
        );
        const merge = (answer: ReturnType<typeof finished>) =>
            mergeWorkstreamQuery(failed, { running: [], completed: [answer], known: [] })[0];

        expect(merge(finished())).toMatchObject({ status: 'failed', completed_in_failure: true });
        expect(merge(finished({ resume_count: 1 }))).toMatchObject({
            status: 'completed',
            completed_in_failure: false,
        });
    });

    it('does not let an older answer change what later messages told', () => {
        const ended = derive(event('launched'), event('completed', { status: 'terminated' }));
        expect(statuses(mergeWorkstreamQuery(ended, { running: [running()], completed: [], known: [] }))).toEqual([
            ['launch-research', 'terminated'],
        ]);

        const stopping = derive(event('launched'), canceling());
        expect(statuses(mergeWorkstreamQuery(stopping, { running: [running()], completed: [], known: [] }))).toEqual([
            ['launch-research', 'canceling'],
        ]);

        const resumed = derive(event('launched', { resume_count: 1 }));
        expect(statuses(mergeWorkstreamQuery(resumed, { running: [], completed: [finished()], known: [] }))).toEqual([
            ['launch-research', 'running'],
        ]);
    });

    describe('when the workstream was resumed', () => {
        const first = event('launched', { child_workflow_run_id: 'child-run-1' });
        const resume = (details: Record<string, unknown> = {}) =>
            event('launched', { child_workflow_run_id: 'child-run-2', resume_count: 1, ...details });
        const end = event('completed', {
            status: 'completed',
            child_workflow_run_id: 'child-run-2',
            resume_count: 1,
        });

        it('never shows the run that was known when the run was asked as the one that ended', () => {
            const answer = { running: [], completed: [finished({ resume_count: 1 })], known: derive(first) };
            for (const messages of [
                [first, resume()],
                [first, resume(), end],
            ]) {
                expect(mergeWorkstreamQuery(derive(...messages), answer)).toMatchObject([
                    { status: 'completed', child_workflow_run_id: 'child-run-2', resume_count: 1 },
                ]);
            }
        });

        it('keeps the end the messages told over a late answer about the run before it', () => {
            const legacy = { reports_end: undefined, resume_count: undefined };
            const legacyFirst = event('launched', { ...legacy, child_workflow_run_id: 'child-run-1' });
            const legacyEnd = event('completed', { status: 'completed', child_workflow_run_id: 'child-run-2' });
            const answer = {
                running: [],
                completed: [{ ...finished(), status: 'failed' as const }],
                known: derive(legacyFirst),
            };
            expect(mergeWorkstreamQuery(derive(legacyFirst, resume(legacy), legacyEnd), answer)).toMatchObject([
                { status: 'completed', child_workflow_run_id: 'child-run-2' },
            ]);
        });

        it.each([true, undefined])(
            'takes its end from an older worker (launch with reports_end: %s)',
            (reports_end) => {
                const resumed = derive(first, resume({ reports_end }));
                const answer = { running: [], completed: [finished()] };
                const ended = mergeWorkstreamQuery(resumed, { ...answer, known: resumed });
                expect(statuses(ended)).toEqual([['launch-research', 'completed']]);
                expect(needsWorkstreamPolling(ended)).toBe(false);

                const stale = mergeWorkstreamQuery(resumed, { ...answer, known: derive(first) });
                expect(statuses(stale)).toEqual([['launch-research', 'running']]);
            },
        );
    });

    it('takes a resume the messages have not told yet', () => {
        const ended = derive(event('launched'), event('completed', { status: 'completed' }));
        const merged = mergeWorkstreamQuery(ended, {
            running: [running({ resume_count: 1 })],
            completed: [],
            known: [],
        });
        expect(merged).toMatchObject([{ status: 'running', resume_count: 1, started_at: 5_000 }]);
    });
});

describe('getWorkstreamTiming', () => {
    const workstream: WorkstreamInfo = {
        workstream_id: 'research',
        launch_id: 'launch-research',
        elapsed_ms: 1_000,
        deadline_ms: 60_000,
        remaining_ms: 0,
        status: 'running',
        started_at: 10_000,
    };

    it('follows the clock while the workstream is active, and stops with it', () => {
        expect(getWorkstreamTiming(workstream, 30_000)).toEqual({ elapsedMs: 20_000, remainingMs: 40_000 });
        expect(getWorkstreamTiming({ ...workstream, status: 'failed' }, 30_000)).toEqual({
            elapsedMs: 1_000,
            remainingMs: 0,
        });
    });
});
