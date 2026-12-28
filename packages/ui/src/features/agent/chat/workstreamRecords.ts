import {
    type ActiveWorkstreamEntry,
    type AgentMessage,
    AgentMessageType,
    type CompletedWorkstreamEntry,
    endsAgentRun,
    readAgentMessageEvent,
} from '@vertesia/common';
import {
    getCompletionStatus,
    getEndedWorkstreamStatus,
    getFailedLaunchToolUseId,
    getStatusAtRunEnd,
    getWorkstreamKind,
    getWorkstreamLaunchDetails,
    getWorkstreamLifecycleStatus,
    isActiveWorkstreamStatus,
    isWorkstreamActivityFailureMessage,
    isWorkstreamInternalResultMessage,
    type WorkstreamInfo,
    type WorkstreamStatus,
} from './workstreams.js';

/** The workstreams of a run, folded from its messages and completed with the run's own list of them. */

const MESSAGE_DERIVED_PREFIX = 'message-derived:';

type WorkstreamRecord = WorkstreamInfo & {
    started_at: number;
    resume_count: number;
    updated_at: number;
    order: number;
    /** A lifecycle message told how it ended, so only a new launch reopens it. */
    ended: boolean;
};

function getTimestampMs(timestamp: number | string): number {
    const parsed = new Date(timestamp).getTime();
    return Number.isFinite(parsed) ? parsed : Date.now();
}

function getNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function getString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value : undefined;
}

function getMessageWorkstreamId(message: AgentMessage): string | undefined {
    const workstreamId = getString(message.details?.workstream_id) ?? message.workstream_id;
    return workstreamId && workstreamId !== 'main' && workstreamId !== 'all' ? workstreamId : undefined;
}

class WorkstreamFold {
    readonly records = new Map<string, WorkstreamRecord>();
    /** The record the messages of a workstream belong to when they name no launch. */
    private readonly latestKeyByWorkstream = new Map<string, string>();

    has(workstreamId: string): boolean {
        return this.latestKeyByWorkstream.has(workstreamId);
    }

    /** The record of a launch, or without one the latest record of the workstream. */
    ensure(workstreamId: string, launchId: string | undefined, timestamp: number, order: number): WorkstreamRecord {
        const latestKey = this.latestKeyByWorkstream.get(workstreamId);
        if (launchId) {
            // What was posted before the launch belongs to it.
            if (latestKey?.startsWith(MESSAGE_DERIVED_PREFIX)) this.rename(latestKey, launchId);
            this.latestKeyByWorkstream.set(workstreamId, launchId);
        }
        return this.getOrCreate(
            launchId ?? latestKey ?? `${MESSAGE_DERIVED_PREFIX}${workstreamId}`,
            workstreamId,
            timestamp,
            order,
        );
    }

    /**
     * The record of a launch that failed. It started nothing, so it leaves alone a running workstream that has the
     * same ID, and takes only what was posted while the launch was prepared.
     */
    ensureFailedLaunch(workstreamId: string, toolUseId: string, timestamp: number, order: number): WorkstreamRecord {
        const key = `failed-launch:${toolUseId}`;
        const latestKey = this.latestKeyByWorkstream.get(workstreamId);
        if (latestKey?.startsWith(MESSAGE_DERIVED_PREFIX)) {
            this.rename(latestKey, key);
            this.latestKeyByWorkstream.set(workstreamId, key);
        }
        return this.getOrCreate(key, workstreamId, timestamp, order);
    }

    private rename(from: string, to: string): void {
        const record = this.records.get(from);
        if (!record) return;
        this.records.delete(from);
        this.records.set(to, { ...record, launch_id: to });
    }

    private getOrCreate(key: string, workstreamId: string, timestamp: number, order: number): WorkstreamRecord {
        const existing = this.records.get(key);
        if (existing) return existing;
        const record: WorkstreamRecord = {
            workstream_id: workstreamId,
            launch_id: key,
            elapsed_ms: 0,
            deadline_ms: 0,
            remaining_ms: 0,
            status: 'running',
            started_at: timestamp,
            updated_at: timestamp,
            order,
            resume_count: 0,
            ended: false,
        };
        this.records.set(key, record);
        if (!this.latestKeyByWorkstream.has(workstreamId)) this.latestKeyByWorkstream.set(workstreamId, key);
        return record;
    }
}

/**
 * Apply a lifecycle message of one launch. Messages can come late or twice, so the latest resume wins, then the end.
 * Returns false for a message about a run that a resume replaced.
 */
function applyLifecycleMessage(record: WorkstreamRecord, message: AgentMessage, timestamp: number): boolean {
    const details = message.details ?? {};
    let resumeCount = getNumber(details.resume_count);
    if (resumeCount === undefined && details.workstream_event === 'completed') {
        // An older worker does not count resumes, but names the run that ended.
        const runId = getString(details.child_workflow_run_id);
        if (runId && record.child_workflow_run_id) {
            if (runId !== record.child_workflow_run_id) return false;
            resumeCount = record.resume_count;
        }
    }
    resumeCount ??= 0;
    if (resumeCount < record.resume_count) return false;

    const isLaunch = details.workstream_event === 'launched';
    const isLive = isLaunch && details.reports_end === true;
    // An older worker does not count resumes, so any launch message can be one.
    const isNewRun = resumeCount > record.resume_count || (isLaunch && !isLive && record.ended);
    if (isNewRun) {
        record.resume_count = resumeCount;
        record.ended = false;
        record.completed_in_failure = false;
        record.status = 'running';
        record.phase = undefined;
        record.started_at = timestamp;
        record.elapsed_ms = 0;
    }

    record.deadline_ms = getNumber(details.deadline_ms) ?? record.deadline_ms;
    if (isLaunch) record.end_reporting = isLive ? 'live' : 'late';

    if (details.workstream_event === 'completed') {
        record.ended = true;
        record.status = keepFailure(getWorkstreamLifecycleStatus(message) ?? 'completed', record);
        record.elapsed_ms =
            getNumber(details.duration_ms) ?? Math.max(record.elapsed_ms, timestamp - record.started_at);
    } else if (!record.ended) {
        if (isCanceling(message)) record.status = 'canceling';
        else if (record.status !== 'canceling') record.status = 'running';
    }
    return true;
}

/** An end that only says the workstream is over does not contradict the failure its own COMPLETE message told of. */
function keepFailure(status: WorkstreamStatus, { completed_in_failure }: WorkstreamInfo): WorkstreamStatus {
    return completed_in_failure && status === 'completed' ? 'failed' : status;
}

/** What a message of the workstream itself tells about it. */
function applyWorkstreamMessage(record: WorkstreamRecord, message: AgentMessage): void {
    if (record.ended) return;
    const status = getWorkstreamLifecycleStatus(message);
    if (status) record.status = status;
    else if (isWorkstreamActivityFailureMessage(message)) record.status = 'failed';
    else if (message.type === AgentMessageType.COMPLETE) {
        record.status = getCompletionStatus(message);
        record.completed_in_failure = record.status === 'failed';
    } else if (message.type === AgentMessageType.IDLE) record.status = 'completed';
    else if (message.type === AgentMessageType.REQUEST_INPUT) {
        // Open again: it can have been idle before.
        record.status = 'running';
    } else if (message.type === AgentMessageType.TERMINATED) record.status = 'terminated';

    record.phase = getPhase(message) ?? record.phase;
}

/** The phase a workstream's message shows, named as in its own progress reports. */
function getPhase(message: AgentMessage): string | undefined {
    switch (readAgentMessageEvent(message)?.type) {
        case 'tool.started':
        case 'tool.progress':
            return 'executing_tool';
        case 'tool.completed':
        case 'tool.failed':
            return 'synthesizing';
        default:
            return undefined;
    }
}

function isCanceling(message: AgentMessage): boolean {
    return readAgentMessageEvent(message)?.type === 'workstream.canceling';
}

function isLifecycleMessage(message: AgentMessage): boolean {
    const event = message.details?.workstream_event;
    return event === 'launched' || event === 'completed' || isCanceling(message);
}

export function deriveWorkstreamsFromMessages(messages: AgentMessage[], agentRunId: string): WorkstreamInfo[] {
    const fold = new WorkstreamFold();

    messages.forEach((message, order) => {
        const timestamp = getTimestampMs(message.timestamp);
        if (endsAgentRun(message, agentRunId)) {
            for (const record of fold.records.values()) {
                if (!isActiveWorkstreamStatus(record.status)) continue;
                record.status = getStatusAtRunEnd(record.status, record.kind);
                record.elapsed_ms = Math.max(record.elapsed_ms, timestamp - record.started_at);
            }
            return;
        }

        const workstreamId = getWorkstreamLaunchDetails(message)?.workstreamId ?? getMessageWorkstreamId(message);
        if (!workstreamId) return;

        const { details } = message;
        const launchId = getString(details?.launch_id);
        const isInternalResult = isWorkstreamInternalResultMessage(message);
        if (!launchId && isInternalResult && !fold.has(workstreamId)) return;

        const failedToolUseId = getFailedLaunchToolUseId(message);
        const record = failedToolUseId
            ? fold.ensureFailedLaunch(workstreamId, failedToolUseId, timestamp, order)
            : fold.ensure(workstreamId, launchId, timestamp, order);

        if (failedToolUseId) {
            record.ended = true;
            record.status = 'failed';
        } else if (isLifecycleMessage(message)) {
            if (!applyLifecycleMessage(record, message, timestamp)) return;
        } else if (!isInternalResult) {
            applyWorkstreamMessage(record, message);
        }

        record.kind = getWorkstreamKind(message) ?? record.kind;
        record.interaction = getString(details?.interaction) ?? record.interaction;
        record.child_workflow_id = getString(details?.child_workflow_id) ?? record.child_workflow_id;
        record.child_workflow_run_id = getString(details?.child_workflow_run_id) ?? record.child_workflow_run_id;
        if (isInternalResult) return;

        record.updated_at = Math.max(record.updated_at, timestamp);
        if (!record.ended) record.elapsed_ms = Math.max(record.elapsed_ms, timestamp - record.started_at);
    });

    return Array.from(fold.records.values())
        .sort((a, b) => {
            const activeDelta =
                Number(!isActiveWorkstreamStatus(a.status)) - Number(!isActiveWorkstreamStatus(b.status));
            if (activeDelta !== 0) return activeDelta;
            if (isActiveWorkstreamStatus(a.status)) return a.order - b.order;
            return b.updated_at - a.updated_at || a.order - b.order;
        })
        .map(({ updated_at, order, ended, ...workstream }) => workstream);
}

/** What the run itself answers when asked for its workstreams. */
export interface WorkstreamQuerySnapshot {
    running: ActiveWorkstreamEntry[];
    completed: CompletedWorkstreamEntry[];
    /** The workstreams the messages told of when the run was asked. */
    known: WorkstreamInfo[];
}

export const EMPTY_WORKSTREAM_QUERY: WorkstreamQuerySnapshot = { running: [], completed: [], known: [] };

/** Complete the workstreams of the messages with the run's answer, which can be older than the latest messages. */
export function mergeWorkstreamQuery(
    workstreams: WorkstreamInfo[],
    { running, completed, known }: WorkstreamQuerySnapshot,
): WorkstreamInfo[] {
    const merged = [...workstreams];
    for (const entry of completed) {
        // An older worker does not tell which run ended: it is the one known when it was asked.
        const runId =
            entry.child_workflow_run_id ?? known.find((ws) => ws.launch_id === entry.launch_id)?.child_workflow_run_id;
        mergeWorkstreamInfo(merged, completedEntryToInfo(entry), runId);
    }
    for (const entry of running) {
        mergeWorkstreamInfo(merged, activeEntryToInfo(entry), entry.child_workflow_run_id);
    }
    return merged;
}

/**
 * Whether the run must be asked again and again: a workstream still open was launched by a run that posts its end only
 * once the agent reads it.
 */
export function needsWorkstreamPolling(workstreams: WorkstreamInfo[]): boolean {
    return workstreams.some((ws) => ws.end_reporting === 'late' && isActiveWorkstreamStatus(ws.status));
}

function activeEntryToInfo(ws: ActiveWorkstreamEntry): WorkstreamInfo {
    return {
        workstream_id: ws.workstream_id,
        launch_id: ws.launch_id,
        kind: ws.kind,
        interaction: ws.interaction,
        elapsed_ms: ws.elapsed_ms,
        deadline_ms: ws.deadline_ms,
        remaining_ms: Math.max(0, ws.deadline_ms - ws.elapsed_ms),
        status: ws.status,
        phase: ws.latest_progress?.phase,
        child_workflow_id: ws.child_workflow_id,
        child_workflow_run_id: ws.child_workflow_run_id,
        started_at: ws.started_at,
        resume_count: ws.resume_count,
    };
}

function completedEntryToInfo(ws: CompletedWorkstreamEntry): WorkstreamInfo {
    return {
        workstream_id: ws.workstream_id,
        launch_id: ws.launch_id,
        kind: ws.kind,
        interaction: ws.interaction,
        elapsed_ms: ws.duration_ms ?? 0,
        deadline_ms: 0,
        remaining_ms: 0,
        status: getEndedWorkstreamStatus(ws.status),
        phase: ws.last_progress?.phase,
        child_workflow_id: ws.child_workflow_id,
        child_workflow_run_id: ws.child_workflow_run_id,
        resume_count: ws.resume_count,
    };
}

function mergeWorkstreamInfo(workstreams: WorkstreamInfo[], next: WorkstreamInfo, runId: string | undefined): void {
    let index = workstreams.findIndex((ws) => ws.launch_id === next.launch_id);
    if (index < 0) {
        index = workstreams.findIndex(
            (ws) => ws.workstream_id === next.workstream_id && ws.launch_id.startsWith(MESSAGE_DERIVED_PREFIX),
        );
    }
    if (index < 0) workstreams.push(next);
    else workstreams[index] = mergeEntry(workstreams[index], next, runId);
}

/**
 * How many resumes the answer is ahead of the messages, or undefined when it is about another run than theirs. `runId`
 * can be inferred, so it is only compared, never shown.
 */
function getResumeDelta(existing: WorkstreamInfo, next: WorkstreamInfo, runId: string | undefined): number | undefined {
    const existingCount = existing.resume_count ?? 0;
    if (next.resume_count !== undefined) return next.resume_count - existingCount;
    // Without a count, only the run ID tells a resumed run from the one before it.
    if (existing.child_workflow_run_id && runId) return existing.child_workflow_run_id === runId ? 0 : undefined;
    // An end of an unknown run does not close a launch that is polled: the next answer tells.
    if (
        existing.child_workflow_run_id &&
        existing.end_reporting === 'late' &&
        isActiveWorkstreamStatus(existing.status) &&
        !isActiveWorkstreamStatus(next.status)
    ) {
        return undefined;
    }
    return -existingCount;
}

function mergeEntry(existing: WorkstreamInfo, next: WorkstreamInfo, runId: string | undefined): WorkstreamInfo {
    const resumeDelta = getResumeDelta(existing, next, runId);
    if (resumeDelta === undefined || resumeDelta < 0) return existing;

    const known = Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined));
    const merged: WorkstreamInfo = { ...existing, ...known };
    if (resumeDelta > 0) return { ...merged, completed_in_failure: false };
    merged.status = keepFailure(next.status, existing);
    // The messages keep telling what changes after the answer.
    merged.phase = existing.phase ?? next.phase;
    if (existing.status === 'canceling' && next.status === 'running') merged.status = 'canceling';
    if (isActiveWorkstreamStatus(existing.status) || !isActiveWorkstreamStatus(next.status)) return merged;

    return {
        ...next,
        ...existing,
        kind: existing.kind ?? next.kind,
        interaction: existing.interaction ?? next.interaction,
        elapsed_ms: Math.max(existing.elapsed_ms, next.elapsed_ms),
        deadline_ms: Math.max(existing.deadline_ms, next.deadline_ms),
        phase: existing.phase ?? next.phase,
        child_workflow_id: existing.child_workflow_id ?? next.child_workflow_id,
        child_workflow_run_id: existing.child_workflow_run_id ?? next.child_workflow_run_id,
    };
}
