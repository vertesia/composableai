import { type AgentMessage, AgentMessageType, endsAgentRun, getMessageOutcome } from '@vertesia/common';

export type WorkstreamKind = 'agent' | 'process';

const REPORTED_WORKSTREAM_STATUSES = [
    'running',
    'canceling',
    'completed',
    'canceled',
    'failed',
    'timeout',
    'terminated',
] as const;

/** `unconfirmed` is never reported: the UI shows it for a workstream whose end it cannot tell. */
export type WorkstreamStatus = (typeof REPORTED_WORKSTREAM_STATUSES)[number] | 'unconfirmed';

export interface WorkstreamInfo {
    workstream_id: string;
    launch_id: string;
    kind?: WorkstreamKind;
    interaction?: string;
    elapsed_ms: number;
    deadline_ms: number;
    remaining_ms: number;
    status: WorkstreamStatus;
    phase?: string;
    child_workflow_id?: string;
    child_workflow_run_id?: string;
    /** When its current run started. Its elapsed and remaining time follow the clock from there. */
    started_at?: number;
    /** How many times it was resumed under the same `launch_id`. */
    resume_count?: number;
    /** Whether its end is streamed when it happens (`live`), or only once the agent reads it (`late`). */
    end_reporting?: 'live' | 'late';
    /** Its own COMPLETE message said that it failed. An end that is only reported as completed does not contradict it. */
    completed_in_failure?: boolean;
}

export interface WorkstreamLaunchDetails {
    workstreamId: string;
    launchId?: string;
    kind?: string;
    interaction?: string;
    childWorkflowId?: string;
    childWorkflowRunId?: string;
    /** The tool call that launched it. */
    toolUseId?: string;
}

export function formatWorkstreamName(workstreamId: string) {
    const normalized = workstreamId
        .replace(/^workstream[:_-]?/i, '')
        .replace(/^sys:/i, '')
        .replace(/[-_:]?[0-9a-f]{8}-[0-9a-f-]{12,}$/i, '')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .replace(/[:_-]+/g, ' ')
        .trim();

    if (!normalized) return workstreamId;

    return normalized
        .split(/\s+/)
        .map((part) => {
            const lower = part.toLowerCase();
            if (lower === 'qa') return 'QA';
            if (lower === 'ui') return 'UI';
            if (lower === 'api') return 'API';
            if (lower === 'url') return 'URL';
            return lower.charAt(0).toUpperCase() + lower.slice(1);
        })
        .join(' ');
}

function isGeneratedWorkstreamId(workstreamId: string) {
    return /[0-9a-f]{8}-[0-9a-f-]{12,}/i.test(workstreamId);
}

export function getWorkstreamDisplayName(workstreamId: string, interaction?: string) {
    const formattedInteraction = interaction ? formatWorkstreamName(interaction) : '';
    const formattedWorkstream = formatWorkstreamName(workstreamId);

    if (!formattedInteraction) return formattedWorkstream;
    if (isGeneratedWorkstreamId(workstreamId)) return formattedInteraction;

    const normalizedInteraction = formattedInteraction.toLowerCase().replace(/\s+/g, '');
    const normalizedWorkstream = formattedWorkstream.toLowerCase().replace(/\s+/g, '');
    if (normalizedWorkstream.startsWith(normalizedInteraction)) return formattedInteraction;

    return formattedWorkstream;
}

function getMessageText(message: AgentMessage): string {
    if (!message.message) return '';
    if (typeof message.message === 'object') return JSON.stringify(message.message, null, 2);
    return String(message.message).trim();
}

function isNonMainWorkstreamId(workstreamId: unknown): workstreamId is string {
    if (typeof workstreamId !== 'string') return false;
    const normalized = workstreamId.trim().toLowerCase();
    return Boolean(normalized && normalized !== 'main' && normalized !== 'all');
}

function isJsonLikeText(text: string): boolean {
    const trimmed = text.trim();
    if (!trimmed || !/^[{[]/.test(trimmed)) return false;

    try {
        JSON.parse(trimmed);
        return true;
    } catch {
        return false;
    }
}

export function isWorkstreamInternalResultText(text: string, workstreamId?: unknown): boolean {
    return isNonMainWorkstreamId(workstreamId) && isJsonLikeText(text);
}

export function isWorkstreamInternalResultMessage(message: AgentMessage): boolean {
    if (!isWorkstreamInternalResultText(getMessageText(message), message.workstream_id)) return false;
    if (message.type !== AgentMessageType.ANSWER && message.type !== AgentMessageType.COMPLETE) return false;

    const eventClass = message.details?.event_class;
    return eventClass === 'user_content' || message.details?.streamed === true;
}

export function getWorkstreamStatusClass(status: WorkstreamInfo['status']) {
    switch (status) {
        case 'running':
            return 'bg-info';
        case 'canceling':
            return 'bg-attention';
        case 'completed':
            return 'bg-success';
        case 'canceled':
        case 'failed':
        case 'timeout':
        case 'terminated':
            return 'bg-destructive';
        case 'unconfirmed':
            return 'bg-muted';
    }
}

export function isActiveWorkstreamStatus(status: WorkstreamStatus): boolean {
    return status === 'running' || status === 'canceling';
}

/**
 * What a workstream still open when its run ends is shown as. The run cancels its agents as it ends, but a managed
 * process can go on without it, so its outcome is not known.
 */
export function getStatusAtRunEnd(status: WorkstreamStatus, kind: WorkstreamKind | undefined): WorkstreamStatus {
    if (!isActiveWorkstreamStatus(status)) return status;
    return kind === 'process' ? 'unconfirmed' : 'canceled';
}

/** Elapsed and remaining time: they follow the clock while the workstream is active. */
export function getWorkstreamTiming(
    workstream: WorkstreamInfo,
    now: number,
): { elapsedMs: number; remainingMs: number } {
    const { started_at, elapsed_ms, deadline_ms } = workstream;
    if (!isActiveWorkstreamStatus(workstream.status)) return { elapsedMs: elapsed_ms, remainingMs: 0 };
    const elapsedMs = started_at === undefined ? elapsed_ms : Math.max(elapsed_ms, now - started_at);
    return { elapsedMs, remainingMs: Math.max(0, deadline_ms - elapsedMs) };
}

function isEndMessage(message: AgentMessage): boolean {
    return message.type === AgentMessageType.COMPLETE || message.type === AgentMessageType.TERMINATED;
}

export function getWorkstreamKind(message: AgentMessage): WorkstreamKind | undefined {
    const kind = message.details?.kind;
    return kind === 'agent' || kind === 'process' ? kind : undefined;
}

export function getWorkstreamLifecycleStatus(message: AgentMessage): WorkstreamInfo['status'] | undefined {
    const details = message.details as
        | {
              status?: unknown;
              workstream_event?: unknown;
          }
        | undefined;

    const status = findReportedStatus(details?.status);
    if (status) return status;

    if (details?.workstream_event === 'completed') {
        return details.status === undefined ? 'completed' : getEndedWorkstreamStatus(details.status);
    }
    return undefined;
}

function findReportedStatus(status: unknown) {
    return REPORTED_WORKSTREAM_STATUSES.find((reported) => reported === status);
}

/** The status of a workstream that ended. One this version does not know is still an end, but not a success. */
export function getEndedWorkstreamStatus(status: unknown): WorkstreamStatus {
    return findReportedStatus(status) ?? 'unconfirmed';
}

/**
 * The latest status of every workstream of a transcript, the main one included, keyed by workstream ID.
 * `isRunEnded` is for a run that ended without a message that says so.
 */
export function getWorkstreamStatuses(
    messages: AgentMessage[],
    { runId, isRunEnded = false }: { runId?: string; isRunEnded?: boolean } = {},
): Map<string, WorkstreamStatus> {
    const statuses = new Map<string, WorkstreamStatus>();
    const kinds = new Map<string, WorkstreamKind>();
    const launched = new Set<string>();
    /** The workstreams whose own COMPLETE message said that they failed. */
    const completedInFailure = new Set<string>();
    const closeOpenWorkstreams = () => {
        for (const [id, status] of statuses) {
            if (id !== 'main') statuses.set(id, getStatusAtRunEnd(status, kinds.get(id)));
        }
    };

    for (const message of messages) {
        const workstreamId = message.workstream_id || 'main';
        const kind = getWorkstreamKind(message);
        if (kind) kinds.set(workstreamId, kind);

        const isMainEnd = endsAgentRun(message, runId);
        if (isMainEnd) closeOpenWorkstreams();

        // An end on the main workstream that is not the run's own is the end of a child process run.
        const isChildEnd = !isMainEnd && workstreamId === 'main' && isEndMessage(message);
        if (message.details?.workstream_event === 'launched') launched.add(workstreamId);
        // A launch that failed says nothing about a running workstream that has the same ID.
        const isFailedLaunch = !launched.has(workstreamId) && isWorkstreamLaunchFailure(message);
        let status = isChildEnd ? undefined : isFailedLaunch ? 'failed' : getWorkstreamMessageStatus(message);
        if (status === 'running') completedInFailure.delete(workstreamId);
        else if (status && message.type === AgentMessageType.COMPLETE) {
            if (status === 'failed') completedInFailure.add(workstreamId);
            else completedInFailure.delete(workstreamId);
        } else if (
            status === 'completed' &&
            message.details?.workstream_event === 'completed' &&
            completedInFailure.has(workstreamId)
        ) {
            // An end that only says the workstream is over does not contradict that.
            status = 'failed';
        }
        if (status) statuses.set(workstreamId, status);
        else if (!statuses.has(workstreamId)) statuses.set(workstreamId, 'running');
    }

    if (isRunEnded) {
        closeOpenWorkstreams();
        // How the run ended is not in its messages.
        if (statuses.get('main') === 'running') statuses.set('main', 'unconfirmed');
    }
    return statuses;
}

/** The status of a workstream that ended with a COMPLETE message, which a failed one can post too. */
export function getCompletionStatus(message: AgentMessage): WorkstreamStatus {
    return getMessageOutcome(message) === 'failed' ? 'failed' : 'completed';
}

function isWorkstreamLaunchFailure(message: AgentMessage): boolean {
    return getFailedLaunchToolUseId(message) !== undefined || isWorkstreamActivityFailureMessage(message);
}

function getWorkstreamMessageStatus(message: AgentMessage): WorkstreamStatus | undefined {
    switch (message.type) {
        case AgentMessageType.COMPLETE:
            return getCompletionStatus(message);
        case AgentMessageType.IDLE:
            return 'completed';
        case AgentMessageType.REQUEST_INPUT:
            // A sub-agent that waits for an answer is still open.
            return (message.workstream_id || 'main') === 'main' ? 'completed' : 'running';
        case AgentMessageType.TERMINATED:
            return 'terminated';
        default:
            if (message.details?.workstream_event === 'launched') return 'running';
            return getWorkstreamLifecycleStatus(message);
    }
}

export function getWorkstreamLaunchDetails(message: AgentMessage): WorkstreamLaunchDetails | null {
    const details = message.details as
        | {
              workstream_event?: unknown;
              workstream_id?: unknown;
              launch_id?: unknown;
              kind?: unknown;
              interaction?: unknown;
              child_workflow_id?: unknown;
              child_workflow_run_id?: unknown;
          }
        | undefined;

    if (details?.workstream_event !== 'launched') return null;

    const workstreamId =
        typeof details.workstream_id === 'string'
            ? details.workstream_id
            : typeof message.workstream_id === 'string'
              ? message.workstream_id
              : '';

    if (!workstreamId || workstreamId === 'main' || workstreamId === 'all') return null;

    return {
        workstreamId,
        launchId: typeof details.launch_id === 'string' ? details.launch_id : undefined,
        kind: typeof details.kind === 'string' ? details.kind : undefined,
        interaction: typeof details.interaction === 'string' ? details.interaction : undefined,
        childWorkflowId: typeof details.child_workflow_id === 'string' ? details.child_workflow_id : undefined,
        childWorkflowRunId:
            typeof details.child_workflow_run_id === 'string' ? details.child_workflow_run_id : undefined,
        toolUseId: getLaunchingToolUseId(message),
    };
}

function getLaunchingToolUseId(message: AgentMessage): string | undefined {
    const toolUseId = message.details?.launch_tool_use_id;
    return typeof toolUseId === 'string' ? toolUseId : undefined;
}

/** The tool call whose launch failed, when the message reports one: nothing was started, so it names no launch. */
export function getFailedLaunchToolUseId(message: AgentMessage): string | undefined {
    if (message.type !== AgentMessageType.ERROR || message.details?.launch_id !== undefined) return undefined;
    return getLaunchingToolUseId(message);
}

/** The error of a workstream that no tool row shows. */
export function isWorkstreamActivityFailureMessage(message: AgentMessage): boolean {
    if (message.type !== AgentMessageType.ERROR) return false;

    const details = message.details;
    if (details?.event_class !== 'activity') return false;
    if (details.workstream_event) return false;
    if (!isNonMainWorkstreamId(message.workstream_id?.trim() || details.workstream_id)) return false;

    return !(
        details.tool ||
        details.tool_status ||
        details.tool_run_id ||
        details.activity_group_id ||
        details.tool_event
    );
}

/** The launched workstreams of a transcript, by the tool call that launched each one. */
export function getWorkstreamsByToolCall(messages: AgentMessage[]): Map<string, WorkstreamLaunchDetails> {
    const workstreams = new Map<string, WorkstreamLaunchDetails>();
    for (const message of messages) {
        const launch = getWorkstreamLaunchDetails(message);
        if (launch?.toolUseId) workstreams.set(launch.toolUseId, launch);
    }
    return workstreams;
}

export function getWorkstreamActivityDetails(message: AgentMessage): WorkstreamLaunchDetails | null {
    const details = message.details as
        | {
              event_class?: unknown;
              workstream_event?: unknown;
              workstream_id?: unknown;
              launch_id?: unknown;
              kind?: unknown;
              interaction?: unknown;
              child_workflow_id?: unknown;
              child_workflow_run_id?: unknown;
          }
        | undefined;

    if (details?.event_class !== 'activity') return null;
    if (details.workstream_event !== undefined) return null;
    if (message.type === AgentMessageType.ERROR) return null;

    const childWorkflowId = typeof details.child_workflow_id === 'string' ? details.child_workflow_id : undefined;
    const childWorkflowRunId =
        typeof details.child_workflow_run_id === 'string' ? details.child_workflow_run_id : undefined;
    if (!childWorkflowId && !childWorkflowRunId) return null;

    const workstreamId =
        typeof details.workstream_id === 'string' && details.workstream_id.trim()
            ? details.workstream_id
            : typeof message.workstream_id === 'string'
              ? message.workstream_id
              : '';

    if (!isNonMainWorkstreamId(workstreamId)) return null;

    return {
        workstreamId,
        launchId: typeof details.launch_id === 'string' ? details.launch_id : undefined,
        kind: typeof details.kind === 'string' ? details.kind : undefined,
        interaction: typeof details.interaction === 'string' ? details.interaction : undefined,
        childWorkflowId,
        childWorkflowRunId,
    };
}
