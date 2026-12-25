import { ApiTopic, type ClientBase, type IRequestParams } from '@vertesia/api-fetch-client';
import {
    type ActiveWorkstreamsQueryResult,
    type AgentArtifactContentResponse,
    type AgentArtifactUrlResponse,
    type AgentEvent,
    type AgentMessage,
    type AgentMessagePosition,
    type AgentRun,
    type AgentRunDetailsStreamEvent,
    type AgentRunFeedbackPayload,
    type AgentRunFeedbackResponse,
    type AgentRunInternals,
    type AgentRunResponse,
    type AgentRunUpdatesResponse,
    type AllocateAgentRunBudgetPayload,
    type BindRunWorkflowPayload,
    type CreateAgentRunPayload,
    type CreateProcessRunPayload,
    compactMessagePosition,
    compareAgentMessageStorageOrder,
    DeliveredAgentMessages,
    type ErrorAnalyticsResponse,
    type FirstResponseBehaviorAnalyticsResponse,
    type IngestAgentEventsPayload,
    type IngestAgentEventsResponse,
    isAfterAgentMessagePosition,
    type LatencyAnalyticsResponse,
    type ListAgentRunsQuery,
    type ListAgentRunsResponse,
    type ListWorkflowRunsResponse,
    type ModulationAnalyticsResponse,
    type PostAgentRunUpdatePayload,
    type PostAgentRunUpdateResponse,
    type ProcessRun,
    type ProcessState,
    type PromptSizeAnalyticsResponse,
    parseMessage,
    type RecordAgentRunPayload,
    type RecordProcessRunPayload,
    type RecordRunPayload,
    type RunsByAgentAnalyticsResponse,
    type SearchAgentRunsQuery,
    type SearchAgentRunsResponse,
    type SignalAgentPayload,
    type SignalAgentResponse,
    type TerminateAgentRunResponse,
    type TimeToFirstResponseAnalyticsResponse,
    type TokenUsageAnalyticsResponse,
    type ToolAnalyticsResponse,
    type ToolParameterAnalyticsResponse,
    type TopPrincipalsAnalyticsResponse,
    toAgentMessage,
    type UpdateAgentArtifactContentPayload,
    type UpdateAgentArtifactContentResponse,
    type UpdateAgentRunStatusPayload,
    type WorkflowAnalyticsFilterOptionsResponse,
    type WorkflowAnalyticsSummaryQuery,
    type WorkflowAnalyticsSummaryResponse,
    type WorkflowAnalyticsTimeSeriesQuery,
    type WorkflowRunWithDetails,
    type WorkflowToolParametersQuery,
} from '@vertesia/common';
import { type BrowserWakeReason, listenForBrowserWake } from '../browser-wake.js';
import type { VertesiaClient } from '../client.js';
import { EventSourceProvider } from '../execute.js';
import { withIdempotencyKey } from '../idempotency-key.js';
import type { ManagedEventSourceStatus } from '../managed-sse.js';
import { fetchSignedUrl } from './signed-url.js';
import { shouldCloseAgentRunStream, shouldCloseCompactRunStream, tellsRunState } from './stream-termination.js';

/**
 * The size past which a stream's record of delivered messages forgets those older than the resume overlap, which no
 * later read can return. Only a bound on memory for a long stream: below it the record is pruned at each resume.
 */
const DELIVERED_PRUNE_THRESHOLD = 1000;

/** Request options for agent-run reads: extra headers, a caller abort signal, and a timeout. */
export type AgentRunReadOptions = Pick<IRequestParams, 'headers' | 'signal' | 'timeoutMs'>;

/** Optional tuning and lifecycle callbacks for `AgentsApi.streamRunDetails`. */
export interface StreamRunDetailsOptions {
    /**
     * Skip replaying historical Temporal events and stream only new live events from the current tail.
     * An event recorded between a snapshot you loaded before and the stream opening is in neither: load the
     * snapshot again in `onOpen`.
     */
    skipHistory?: boolean;
    /** Request lightweight change-notification payloads without decoded activity inputs/results. */
    signalsOnly?: boolean;
    /** Optional initial SSE event cursor (`<runId>:<eventId>`) to resume from. */
    lastEventId?: string;
    /** Called every time an SSE connection opens (`isReconnect` is true after a transient disconnect). */
    onOpen?: (context: { isReconnect: boolean }) => void;
    /** Called on SSE connection lifecycle transitions. */
    onStatus?: (status: ManagedEventSourceStatus) => void;
    /**
     * Reconnect attempts in a row after a dropped connection, a 5xx, or a 408, 425 or 429. Defaults to 0: the
     * first connection error rejects. Any other 4xx (such as 401, 403 or 404) rejects without a retry.
     */
    maxReconnectAttempts?: number;
    /** Base reconnect backoff delay in milliseconds (defaults to 1000). */
    baseReconnectDelayMs?: number;
    /** Maximum reconnect backoff delay in milliseconds (defaults to 30000). */
    maxReconnectDelayMs?: number;
}

class MissingAuthTokenError extends Error {
    constructor() {
        super('No auth token available');
        this.name = 'MissingAuthTokenError';
    }
}

/** How long to wait for the status of a refused stream before treating the failure as transient. */
const STATUS_PROBE_TIMEOUT_MS = 10_000;

/** 4xx statuses that a later attempt can turn into a success. Every other 4xx would only be refused again. */
const RETRYABLE_CLIENT_ERROR_STATUSES: ReadonlySet<number> = new Set([408, 425, 429]);

function isTerminalHttpStatus(status: number | undefined): status is number {
    return status !== undefined && status >= 400 && status < 500 && !RETRYABLE_CLIENT_ERROR_STATUSES.has(status);
}

/** A numeric property of an error or event: `status` on request errors, `code` on the `eventsource` package's events. */
function readNumber(value: unknown, key: 'status' | 'code'): number | undefined {
    if (typeof value !== 'object' || value === null) return undefined;
    const property = (value as Record<string, unknown>)[key];
    return typeof property === 'number' ? property : undefined;
}

/**
 * The read methods are also passed as callbacks (`ids.map(agents.retrieve.bind(agents))`), where the
 * extra arguments are an index and an array. Only a plain object is read as options.
 */
function readOptions(options: unknown): AgentRunReadOptions | undefined {
    return options && typeof options === 'object' && !Array.isArray(options)
        ? (options as AgentRunReadOptions)
        : undefined;
}

/**
 * Where a message `streamMessages` hands over came from:
 * - `history`: the run's stored history, read when a stream starts with nothing delivered before. It was stored before
 *   the reader arrived: a backlog, not news. `onHistoryLoaded` received it first.
 * - `recovered`: the stored history a continuation (`resume`) reads after a reconnect, less what was delivered before.
 *   It arrived while the reader was away: news. `onHistoryLoaded` received it first.
 * - `live`: the live stream, or a poll that stands in for it.
 *
 * Whatever the source, `streamMessages` never hands over a stored message twice.
 */
export type AgentRunStreamMessageSource = 'history' | 'recovered' | 'live';

/** What `streamMessages` tells its `onMessage` callback about a message, besides the message. */
export interface AgentRunStreamMessageInfo {
    source: AgentRunStreamMessageSource;
}

export interface AgentRunStreamMessagesOptions {
    /** Resolve the stream when the root conversation becomes idle. Headless followers should opt in. */
    closeOnIdle?: boolean;
    onHistoryLoaded?: (messages: AgentMessage[]) => void;
    onHistoryError?: (error: unknown) => void;
    /**
     * Continue a previous read of the same run, such as a reconnect after a restart, from the record of what it
     * delivered. The read starts the resume overlap before the newest message the record holds and drops what the
     * record holds, so it neither repeats messages nor misses one stored late; `onHistoryLoaded` receives only what was
     * not delivered. It never reads before the record's `floor`, where the first read started. The record is updated
     * in place; pass the same one to the next continuation.
     */
    resume?: { delivered: DeliveredAgentMessages };
}

/**
 * `#` and `?` are URL delimiters, not path content: either one truncates the path before the
 * request is built. Nothing else is escaped — `%` keeps its existing rejection at upload.
 */
export function escapeArtifactPathDelimiters(path: string): string {
    return path.replace(/#/g, '%23').replace(/\?/g, '%3F');
}

export class AgentsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/agents');
    }

    // ========================================================================
    // Lifecycle
    // ========================================================================

    /**
     * Create and start a new agent run.
     * Returns the created AgentRun with its stable id.
     *
     * Set `idempotency_key` on an agent run to make the call safe to retry: the client's retry policy
     * then applies, and a replayed request returns the run the first one started.
     */
    start<TData = Record<string, unknown>>(payload: CreateAgentRunPayload<TData>): Promise<AgentRun<TData>>;
    start<TData = Record<string, unknown>>(payload: CreateProcessRunPayload<TData>): Promise<ProcessRun>;
    start<TData = Record<string, unknown>>(
        payload: CreateAgentRunPayload<TData> | CreateProcessRunPayload<TData>,
    ): Promise<AgentRun<TData> | ProcessRun> {
        // Without a key, starting an agent run is not idempotent: a request abandoned client-side can
        // still complete server-side, so a replay would start a second run. Opt out of any client-level
        // retry policy explicitly rather than relying on POST being absent from its method list.
        // Rate-limiter pacing retries are unaffected: those happen before the request reaches the
        // handler. Process starts take no key and keep the client's policy.
        // A client whose policy sends idempotency keys gives the run a generated key instead.
        const keyedPayload = 'interaction' in payload ? withIdempotencyKey(this.client, payload) : payload;
        const unkeyedAgentStart = 'interaction' in keyedPayload && !keyedPayload.idempotency_key;
        return this.post('/', { payload: keyedPayload, retryPolicy: unkeyedAgentStart ? false : undefined });
    }

    /**
     * Record a run for an already-running workflow. This only creates the
     * MongoDB document; the caller owns the Temporal workflow ids.
     *
     * @internal
     */
    recordRun<TData = Record<string, unknown>>(payload: RecordAgentRunPayload<TData>): Promise<AgentRun<TData>>;
    recordRun<TData = Record<string, unknown>>(payload: RecordProcessRunPayload<TData>): Promise<ProcessRun>;
    recordRun<TData = Record<string, unknown>>(
        payload: RecordRunPayload<TData>,
    ): Promise<AgentRun<TData> | ProcessRun> {
        return this.post('/record', { payload });
    }

    createRecord(payload: RecordAgentRunPayload): Promise<AgentRun> {
        return this.recordRun(payload);
    }

    /**
     * Get agent run by id.
     */
    retrieve<TData = Record<string, unknown>>(id: string, options?: AgentRunReadOptions): Promise<AgentRun<TData>>;
    // Last, so it is the signature inferred from a one-argument callback such as `Array.map`.
    retrieve<TData = Record<string, unknown>>(id: string): Promise<AgentRun<TData>>;
    retrieve<TData = Record<string, unknown>>(id: string, options?: AgentRunReadOptions): Promise<AgentRun<TData>> {
        return this.get(`/${id}`, readOptions(options));
    }

    /**
     * Get any agent run by id, preserving the agent/process discriminator.
     */
    retrieveRun<TData = Record<string, unknown>, TProperties = Record<string, unknown>>(
        id: string,
    ): Promise<AgentRunResponse<TData, TProperties>> {
        return this.get(`/${id}`);
    }

    retrieveProcess(id: string): Promise<ProcessRun> {
        return this.get(`/${id}`);
    }

    /**
     * List agent runs with optional filters.
     */
    list(query?: ListAgentRunsQuery): Promise<ListAgentRunsResponse> {
        return this.get('/', { query: this.buildListQueryParams(query) });
    }

    async listProcessRuns(query?: Omit<ListAgentRunsQuery, 'run_kind'>): Promise<ProcessRun[]> {
        const response: ListAgentRunsResponse = await this.get('/', {
            query: this.buildListQueryParams({ ...query, run_kind: 'process' }),
        });
        return response.items.filter(isProcessRunResponse);
    }

    private buildListQueryParams(query?: ListAgentRunsQuery): Record<string, string> {
        const params: Record<string, string> = {};
        if (query?.id) params.id = query.id;
        if (query?.status) {
            params.status = Array.isArray(query.status) ? query.status.join(',') : query.status;
        }
        if (query?.interaction) params.interaction = query.interaction;
        if (query?.started_by) params.started_by = query.started_by;
        if (query?.since) params.since = query.since;
        if (query?.until) params.until = query.until;
        if (query?.schedule_id) params.schedule_id = query.schedule_id;
        if (query?.type) params.type = query.type;
        if (query?.run_type)
            params.run_type = Array.isArray(query.run_type) ? query.run_type.join(',') : query.run_type;
        if (query?.run_kind) params.run_kind = query.run_kind;
        if (query?.limit) params.limit = String(query.limit);
        if (query?.offset) params.offset = String(query.offset);
        if (query?.cursor) params.cursor = query.cursor;
        if (query?.sort) params.sort = query.sort;
        if (query?.order) params.order = query.order;
        if (query?.evaluation_severity?.length) params.evaluation_severity = query.evaluation_severity.join(',');
        if (query?.evaluation_flag?.length) params.evaluation_flag = query.evaluation_flag.join(',');
        if (query?.feedback_rating) params.feedback_rating = query.feedback_rating;
        if (query?.contradicted !== undefined) params.contradicted = String(query.contradicted);
        if (query?.tags?.length) params.tags = query.tags.join(',');
        if (query?.updated_since) params.updated_since = query.updated_since;
        if (query?.activity_state) params.activity_state = query.activity_state;
        return params;
    }

    /**
     * Rate an agent run: thumbs up or down, with an optional reason code and comment.
     *
     * `feedback_id` is the client's idempotency key: a retried request with the same id is a no-op.
     * `status: 'replaced'` means an earlier rating by the same user on the same scope was
     * superseded; `disabled` means this deployment does not record feedback. All answer 200 because
     * a rating is never the user's error.
     */
    recordFeedback(id: string, payload: AgentRunFeedbackPayload): Promise<AgentRunFeedbackResponse> {
        return this.post(`/${id}/feedback`, { payload });
    }

    /**
     * Search agent runs via Elasticsearch (full-text + filters).
     */
    search(query?: SearchAgentRunsQuery): Promise<SearchAgentRunsResponse> {
        const params: Record<string, string> = {};
        if (query?.query) params.query = query.query;
        if (query?.status) {
            params.status = Array.isArray(query.status) ? query.status.join(',') : query.status;
        }
        if (query?.interaction) params.interaction = query.interaction;
        if (query?.started_by) params.started_by = query.started_by;
        if (query?.categories?.length) params.categories = query.categories.join(',');
        if (query?.tags?.length) params.tags = query.tags.join(',');
        if (query?.content_type_name) params.content_type_name = query.content_type_name;
        if (query?.since) params.since = query.since;
        if (query?.until) params.until = query.until;
        if (query?.limit) params.limit = String(query.limit);
        if (query?.offset) params.offset = String(query.offset);
        if (query?.sort?.length) params.sort = query.sort.join(',');
        return this.get('/search', { query: params });
    }

    /**
     * Cancel/terminate an agent run.
     */
    terminate(id: string, reason?: string): Promise<TerminateAgentRunResponse> {
        const query = reason ? { reason } : undefined;
        return this.del(`/${id}`, { query });
    }

    /**
     * Restart a completed/failed/cancelled agent run.
     * Continues the SAME AgentRun — starts a new workflow that loads
     * the conversation history from where it left off.
     * Returns the updated AgentRun (same id, status back to running).
     */
    restart(id: string): Promise<AgentRun> {
        return this.post(`/${id}/restart`, {});
    }

    /**
     * Add token budget to a run paused because its budget ran out; the run resumes from where it
     * stopped. The amount is added to the limit the run was granted, so usage past it is paid first.
     */
    allocateBudget(id: string, payload: AllocateAgentRunBudgetPayload): Promise<SignalAgentResponse> {
        return this.post(`/${id}/budget`, { payload });
    }

    /**
     * Fork a conversation into a new agent run.
     */
    fork(id: string): Promise<AgentRun> {
        return this.post(`/${id}/fork`, {});
    }

    getContext(id: string): Promise<{ run_id: string; current_node: string; context: Record<string, unknown> }> {
        return this.get(`/${id}/context`);
    }

    getHistory(id: string): Promise<{
        run_id: string;
        current_node: string;
        node_history: ProcessState['node_history'];
        node_history_ref?: ProcessState['node_history_ref'];
    }> {
        return this.get(`/${id}/history`);
    }

    advance(id: string, payload?: { target?: string; reason?: string }): Promise<{ message: string }> {
        return this.post(`/${id}/advance`, { payload: payload ?? {} });
    }

    retryNode(id: string, payload?: { node?: string; reason?: string }): Promise<{ message: string }> {
        return this.post(`/${id}/retry-node`, { payload: payload ?? {} });
    }

    answerTask(id: string, taskId: string, result: Record<string, unknown>): Promise<{ message: string }> {
        return this.post(`/${id}/answer-task`, { payload: { task_id: taskId, result } });
    }

    /**
     * Update agent run status/metadata.
     * Called by workflow activities to sync lifecycle state.
     */
    updateStatus(id: string, update: UpdateAgentRunStatusPayload): Promise<AgentRun | ProcessRun> {
        return this.post(`/${id}/status`, { payload: update });
    }

    /**
     * Attach Temporal workflow run ids to a pre-created run record.
     *
     * @internal
     */
    bindWorkflowRun(id: string, payload: BindRunWorkflowPayload): Promise<AgentRun | ProcessRun> {
        return this.post(`/${id}/workflow`, { payload });
    }

    // ========================================================================
    // Communication
    // ========================================================================

    /**
     * Send a signal to a running agent.
     * Signals include "UserInput", "Stop", "ModelConfigChanged", "FileUploaded", "FileRemoved", and
     * "FileBatchClosed".
     */
    sendSignal(id: string, signalName: string, payload?: SignalAgentPayload): Promise<SignalAgentResponse> {
        return this.post(`/${id}/signal/${signalName}`, { payload });
    }

    /**
     * Query a running agent's state.
     * Queries: "ActiveWorkstreams", "AgentPlan", "AvailableTools"
     */
    query<T = unknown>(id: string, queryName: string): Promise<T> {
        return this.get(`/${id}/query/${queryName}`);
    }

    /**
     * Get active workstreams (convenience wrapper).
     */
    getActiveWorkstreams(id: string): Promise<ActiveWorkstreamsQueryResult> {
        return this.query<ActiveWorkstreamsQueryResult>(id, 'ActiveWorkstreams');
    }

    // ========================================================================
    // Messages
    // ========================================================================

    /**
     * Retrieve stored messages for an agent run.
     * Returns gzip-compressed responses for large payloads.
     */
    retrieveMessages(id: string, since?: number, options?: AgentRunReadOptions): Promise<AgentMessage[]>;
    // Last, so it is the signature inferred from a callback such as `Array.map`.
    retrieveMessages(id: string, since?: number): Promise<AgentMessage[]>;
    async retrieveMessages(id: string, since?: number, options?: AgentRunReadOptions): Promise<AgentMessage[]> {
        const query = since ? { since } : undefined;
        const response = (await this.get(`/${id}/updates`, {
            ...readOptions(options),
            query,
        })) as AgentRunUpdatesResponse;
        return response.messages.map((m) => toAgentMessage(parseMessage(m), id));
    }

    /**
     * Post a message/update to an agent run.
     */
    postMessage(id: string, msg: PostAgentRunUpdatePayload): Promise<PostAgentRunUpdateResponse> {
        return this.post(`/${id}/updates`, { payload: msg });
    }

    // ========================================================================
    // Streaming
    // ========================================================================

    /**
     * Stream messages via SSE. Returns a promise that resolves on stream end.
     *
     * Fetches historical messages via GET /updates (gzip-compressed),
     * then connects to SSE for real-time updates only.
     */
    async streamMessages(
        id: string,
        onMessage?: (
            message: AgentMessage,
            exitFn?: (payload: unknown) => void,
            info?: AgentRunStreamMessageInfo,
        ) => void,
        since?: number,
        signal?: AbortSignal,
        options?: AgentRunStreamMessagesOptions,
    ): Promise<unknown> {
        let resolveFn: (value: unknown) => void = () => {};
        let rejectFn: (reason?: unknown) => void = () => {};
        const promise = new Promise<unknown>((resolve, reject) => {
            resolveFn = resolve;
            rejectFn = reject;
        });

        let reconnectAttempts = 0;
        // The messages handed to the caller within the resume overlap, and the newest timestamp among them (never a
        // chunk's the server did not store, which is the reader's clock): every read, live, polled or continued,
        // resumes from it. A resume (an SSE reconnect, or a poll) reads
        // from AGENT_MESSAGE_RESUME_OVERLAP_MS before the newest timestamp delivered, so that a message stored late
        // with an older timestamp is not skipped, and this record drops what that read returns again. It also keeps a
        // terminal message delivered before from ending the stream a second time.
        const delivered = options?.resume?.delivered ?? new DeliveredAgentMessages();
        // A continuation of a read that delivered nothing and found no starting point, such as one aborted before its
        // history arrived, has no reader to catch up: its history is the backlog, as for a first read.
        const historySource: AgentRunStreamMessageSource =
            delivered.floor > 0 || delivered.newest > 0 ? 'recovered' : 'history';
        const LIVE: AgentRunStreamMessageInfo = { source: 'live' };
        const HISTORY: AgentRunStreamMessageInfo = { source: historySource };
        // The rule: a reader never reads before the point where it started, `delivered.floor`. That is the caller's
        // `since`, or, when the read had no history to start from (empty, or the request failed), the moment it began,
        // and a continuation (`resume`) keeps the floor of the read it continues. Everything before the floor came
        // before the reader started, such as a previous attempt's terminal message, so no read can replay it and end
        // the stream; everything after it was either delivered (and is in the record) or is read again by the overlap.
        delivered.floor = Math.max(delivered.floor, since || 0);
        /** The `since` a resume reads from: the overlap before the newest timestamp delivered, never below the floor. */
        const resumeSince = (): number | undefined => {
            const from = delivered.resumeSince();
            // A read from `from` returns only timestamps above it, which cannot repeat what the record forgets.
            delivered.prune(from);
            if (from > 0) return from;
            // The server replays the GET-to-SSE handoff gap only for a positive `since`: once a cursor exists, keep one.
            return delivered.newest > 0 ? 1 : undefined;
        };
        /** Records a message; false when it was delivered before. Keeps the record within the overlap. */
        const isNewDelivery = (msg: AgentMessage): boolean => {
            if (!delivered.isNew(msg)) return false;
            // No read returns a message at or below the floor, except when the floor is this reader's clock (a first
            // read with no history) running ahead of the server's: the server's timestamp corrects it, so a later read
            // does not skip what was stored between the two.
            if (delivered.floorFromClock && msg.timestamp <= delivered.floor) {
                delivered.floor = msg.timestamp - 1;
                delivered.floorFromClock = false;
            }
            if (delivered.size > DELIVERED_PRUNE_THRESHOLD) delivered.pruneOutsideOverlap();
            return true;
        };
        /**
         * Whether a message ends the stream, for a read that resumed at `resumedAt` (the position delivered when it
         * began; nothing for a first read). A terminal message at or before it, read again by the overlap without
         * having been delivered (the connection dropped just before it), belongs to the attempt the reader had already
         * moved past, such as the previous attempt of a restarted run: it is delivered but ends nothing. Within the
         * position's millisecond, `seq` tells a message stored after it, such as the run's real end.
         */
        const endsStream = (msg: AgentMessage, resumedAt: AgentMessagePosition): boolean =>
            isAfterAgentMessagePosition(msg, resumedAt) && shouldCloseAgentRunStream(msg, id, options?.closeOnIdle);
        // A continuation resumes from what the read it continues delivered.
        const continuedAt: AgentMessagePosition = options?.resume ? delivered.position() : { timestamp: 0 };
        const historyFetchStartedAt = Date.now();
        let isClosed = false;
        let currentSse: EventSource | null = null;
        let interval: ReturnType<typeof setInterval> | null = null;
        let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
        let pollTimer: ReturnType<typeof setTimeout> | null = null;
        let sseRetryTimer: ReturnType<typeof setTimeout> | null = null;
        let sseRetryAt = 0;
        let isPolling = false;
        // Numbers each polling session, so a poll that resolves after its session ended (SSE resumed) is discarded:
        // its read began before identities it would return again were forgotten.
        let pollSession = 0;
        let consecutivePollFailures = 0;
        let abortHandler: (() => void) | null = null;
        let stopListeningForWake: (() => void) | null = null;

        const maxReconnectAttempts = 10;
        const baseDelay = 1000;
        const maxDelay = 30000;
        // A wake (the network is back, or the page is visible again) retries at once instead of waiting out the
        // backoff. The jitter spreads the clients that one shared outage disconnected. The interval bounds what a
        // flapping page or network adds while the server is down: one early retry of each kind per longest backoff.
        const WAKE_JITTER_MS = 500;
        const WAKE_MIN_INTERVAL_MS = maxDelay;
        const lastWakeAt: Record<BrowserWakeReason, number> = { online: 0, visible: 0 };

        /** The connection works: the next drop starts a new backoff, and a wake may cut it short at once. */
        const markConnectionHealthy = () => {
            reconnectAttempts = 0;
            lastWakeAt.online = 0;
            lastWakeAt.visible = 0;
        };

        const calculateBackoffDelay = (attempts: number): number => {
            const exponentialDelay = Math.min(baseDelay * 2 ** attempts, maxDelay);
            const jitter = Math.random() * 0.1 * exponentialDelay;
            return exponentialDelay + jitter;
        };

        const stopPolling = () => {
            isPolling = false;
            pollSession++;
            if (pollTimer) {
                clearTimeout(pollTimer);
                pollTimer = null;
            }
            if (sseRetryTimer) {
                clearTimeout(sseRetryTimer);
                sseRetryTimer = null;
            }
        };

        const cleanup = () => {
            if (reconnectTimer) {
                clearTimeout(reconnectTimer);
                reconnectTimer = null;
            }
            stopPolling();
            if (interval) {
                clearInterval(interval);
                interval = null;
            }
            if (currentSse) {
                currentSse.close();
                currentSse = null;
            }
            if (isClosed && signal && abortHandler) {
                signal.removeEventListener('abort', abortHandler);
                abortHandler = null;
            }
            if (isClosed) {
                stopListeningForWake?.();
                stopListeningForWake = null;
            }
        };

        const exit = (payload: unknown) => {
            if (!isClosed) {
                isClosed = true;
                cleanup();
                resolveFn(payload);
            }
        };

        // SSE reconnection exhausted. The run is durable and still executing
        // server-side — only the live view dropped. Failing fatally here aborts
        // headless consumers (CLI `agents stream`, agent test harnesses) before
        // they can read the result. Instead degrade gracefully: poll GET /updates
        // for any messages we missed and exit cleanly once the run is terminal,
        // even if the terminal message never streamed.
        const POLL_INTERVAL_MS = 5000;
        // Polling is a degraded mode: retry the real-time channel periodically so a transient
        // outage (proxy restart, expired credentials that the auth callback later refreshes)
        // does not permanently downgrade the stream.
        const SSE_RETRY_INTERVAL_MS = 60000;
        const isTerminalStatus = (status: unknown): boolean =>
            typeof status === 'string' && ['completed', 'failed', 'cancelled'].includes(status);

        // Never swallow a poll failure: while polling, it is the only channel left, so a silent
        // catch turns a recoverable error (expired token, network blip) into an endless silence.
        const warnPollFailure = (what: string, error: unknown) => {
            consecutivePollFailures++;
            console.warn(
                `Agent stream ${id}: ${what} failed while polling (consecutive failures: ${consecutivePollFailures}); retrying in ${Math.round(POLL_INTERVAL_MS / 1000)}s:`,
                error instanceof Error ? error.message : error,
            );
        };

        // A 404 while polling means the run itself is gone (deleted, or never persisted): nothing
        // will ever arrive, so stop instead of polling the missing resource every 5s forever.
        const isRunGone = (error: unknown): boolean =>
            typeof error === 'object' && error !== null && (error as { status?: unknown }).status === 404;
        const exitBecauseRunGone = () => {
            console.warn(`Agent stream ${id}: the run no longer exists (404); stopping the polling fallback.`);
            exit(null);
        };

        const pollTick = async () => {
            if (isClosed || !isPolling) return;
            const session = pollSession;
            const isStale = () => isClosed || !isPolling || session !== pollSession;
            let polledMessages = false;
            try {
                // Resume from the last message we handed to the caller, whether it came from history, SSE, or an
                // earlier poll, less the overlap. The server returns messages with ts > since, unsorted.
                const resumedAt = delivered.position();
                const recent = await this.retrieveMessages(id, resumeSince());
                if (isStale()) return;
                polledMessages = true;
                // In storage order, so that the run's end comes after what was stored before it in its millisecond:
                // a server that orders only by timestamp returns the messages of one millisecond newest first.
                recent.sort(compareAgentMessageStorageOrder);
                for (const msg of recent) {
                    if (isStale()) return;
                    // Read again within the overlap: delivered already. A terminal one ended nothing new.
                    if (!isNewDelivery(msg)) continue;
                    // Decided before the caller, who may edit the message, receives it.
                    const isEnd = endsStream(msg, resumedAt);
                    if (onMessage) onMessage(msg, exit, LIVE);
                    if (isClosed) return;
                    if (isEnd) {
                        exit(null);
                        return;
                    }
                }
            } catch (err) {
                // A failure that resolves after its polling session ended belongs to no current read.
                if (isStale()) return;
                if (isRunGone(err)) {
                    exitBecauseRunGone();
                    return;
                }
                warnPollFailure('GET /updates', err);
            }
            if (isStale()) return;
            // Exit even when no terminal message ever streams, by reading the run record.
            try {
                const run = (await this.get(`/${id}`)) as { status?: unknown };
                if (isStale()) return;
                if (isTerminalStatus(run?.status)) {
                    exit(null);
                    return;
                }
                if (polledMessages) consecutivePollFailures = 0;
            } catch (err) {
                if (isStale()) return;
                if (isRunGone(err)) {
                    exitBecauseRunGone();
                    return;
                }
                warnPollFailure('run status check', err);
            }
            if (isStale()) return;
            pollTimer = setTimeout(() => {
                pollTimer = null;
                void pollTick();
            }, POLL_INTERVAL_MS);
        };

        const retrySseAfterPolling = (failedAttempts = 0) => {
            sseRetryTimer = null;
            if (isClosed || !isPolling) return;
            stopPolling();
            reconnectAttempts = failedAttempts;
            console.log(`Agent stream ${id}: retrying the SSE connection after the polling fallback.`);
            void setupStream('resume');
        };

        const degradeToPolling = (reason: unknown) => {
            if (isClosed || isPolling) return;
            cleanup();
            isPolling = true;
            consecutivePollFailures = 0;
            console.warn(
                `Agent stream ${id}: SSE unavailable after ${maxReconnectAttempts} attempts; falling back to GET /updates polling every ${Math.round(POLL_INTERVAL_MS / 1000)}s (SSE retried every ${Math.round(SSE_RETRY_INTERVAL_MS / 1000)}s).`,
                reason instanceof Error ? reason.message : reason,
            );
            // An early attempt on a wake that failed leaves the scheduled one where it was.
            if (Date.now() >= sseRetryAt) sseRetryAt = Date.now() + SSE_RETRY_INTERVAL_MS;
            sseRetryTimer = setTimeout(() => retrySseAfterPolling(), sseRetryAt - Date.now());
            void pollTick();
        };

        // Schedules attempt N of `maxReconnectAttempts`. `reconnectAttempts` holds the number of
        // the attempt about to run, so the announced counter never exceeds the announced maximum.
        const scheduleReconnect = (reason: unknown) => {
            if (isClosed) return;
            if (reconnectAttempts >= maxReconnectAttempts) {
                degradeToPolling(reason);
                return;
            }
            const delay = calculateBackoffDelay(reconnectAttempts);
            reconnectAttempts++;
            reconnectTimer = setTimeout(() => {
                reconnectTimer = null;
                if (!isClosed) void setupStream('reconnect');
            }, delay);
        };

        const handleWake = (reason: BrowserWakeReason) => {
            const isWaiting = reconnectTimer !== null || isPolling;
            // Without a wait to cut short, `online` still matters: an attempt sent before the network was back, or a
            // connection the network change is about to drop, fails after it, and must not resume a long backoff.
            if (isClosed || (!isWaiting && reason === 'visible')) return;
            const now = Date.now();
            if (now - lastWakeAt[reason] < WAKE_MIN_INTERVAL_MS) return;
            lastWakeAt[reason] = now;

            const delay = Math.random() * WAKE_JITTER_MS;
            if (isPolling) {
                // One attempt, then back to polling: where SSE is blocked, a new round of backoff would leave the
                // reader without messages for minutes.
                if (sseRetryTimer) clearTimeout(sseRetryTimer);
                sseRetryTimer = setTimeout(() => retrySseAfterPolling(maxReconnectAttempts), delay);
                return;
            }
            // A new network starts a new backoff, as `online` can fire before the network is usable. A page that
            // became visible says nothing about the network or the server: the backoff continues from where it was.
            if (reason === 'online') reconnectAttempts = 0;
            if (!reconnectTimer) return;
            clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(() => {
                reconnectTimer = null;
                if (!isClosed) void setupStream('resume');
            }, delay);
        };

        if (signal) {
            if (signal.aborted) {
                isClosed = true;
                cleanup();
                resolveFn(null);
                return promise;
            }
            abortHandler = () => {
                exit(null);
            };
            signal.addEventListener('abort', abortHandler, { once: true });
        }
        stopListeningForWake = listenForBrowserWake(handleWake);

        // 1. Fetch historical messages via GET /updates (gzip-compressed)
        try {
            if (!isClosed) {
                // A continuation reads from the overlap before what it delivered; a new read from the caller's `since`.
                const historical = await this.retrieveMessages(id, options?.resume ? resumeSince() : since);
                // A continuation's history holds the overlap it reads again, and a batch can hold one stored message
                // twice (an unnumbered write repeated): the caller gets each message it has not had, once. Handed over
                // by onHistoryLoaded, they are delivered whatever the caller does next (it may close the read), so a
                // continuation never hands them over again.
                const newInBatch = historical.filter(isNewDelivery);
                // Whether the last message this read delivers that tells the run's state ends it. Neither a message
                // delivered before (by the read this one continues) nor a child's or a budget accounting message,
                // which can follow the run's end, counts. Decided before the caller, who may edit the messages, receives them.
                const lastOfRun = newInBatch.filter((msg) => tellsRunState(msg, id)).at(-1);
                const shouldCloseAfterHistory = lastOfRun !== undefined && endsStream(lastOfRun, continuedAt);
                options?.onHistoryLoaded?.(newInBatch);
                for (const msg of newInBatch) {
                    if (isClosed) break;
                    if (onMessage) onMessage(msg, exit, HISTORY);
                }
                if (shouldCloseAfterHistory && !isClosed) {
                    exit(null);
                    return promise;
                }
            }
        } catch (err) {
            if (!isClosed) {
                options?.onHistoryError?.(err);
                console.warn('Failed to fetch historical messages, continuing with SSE:', err);
            }
        }
        if (!isClosed && delivered.newest <= 0 && delivered.floor <= 0) {
            // The server only replays the GET-to-SSE handoff gap when `since > 0`.
            // New runs often have no history yet, so use the GET start time as the
            // cursor to avoid dropping messages emitted before the SSE subscription
            // is active.
            // A first read with no history starts here, which becomes the floor of every later read of the record.
            delivered.floor = Math.max(1, historyFetchStartedAt - 1);
            delivered.floorFromClock = true;
        }

        // 2. Connect to SSE for real-time updates
        const setupStream = async (mode: 'initial' | 'reconnect' | 'resume' = 'initial') => {
            if (isClosed) return;
            try {
                const EventSourceImpl = await EventSourceProvider();
                if (isClosed) return;
                const client = this.client as VertesiaClient;
                const streamUrl = new URL(`${client.agents.baseUrl}/${id}/stream`);

                // A reconnect resumes from what was delivered, and so does the first connection, which continues the
                // history read: a terminal message older than what that read delivered is one the overlap recovers
                // late, and ends nothing, while one of the same millisecond with a higher `seq` is the run's real end,
                // stored in the GET-to-SSE gap. Without a `seq` to tell them apart, the first connection takes such a
                // terminal as the end, as it did before messages had one.
                const reached = delivered.position();
                const resumedAt: AgentMessagePosition =
                    mode === 'initial' && reached.seq === undefined
                        ? { timestamp: Math.max(continuedAt.timestamp, reached.timestamp - 1) }
                        : reached;
                const streamSince = resumeSince();
                if (streamSince !== undefined) {
                    streamUrl.searchParams.set('since', streamSince.toString());
                }
                streamUrl.searchParams.set('skipHistory', 'true');
                // The server applies the same rule when it decides to end the stream: without it, the overlap would
                // replay the previous attempt's end of a restarted run, and the server would close every reconnect on
                // it until the new attempt stores a message.
                if (resumedAt.timestamp > 0) {
                    streamUrl.searchParams.set('end_after', resumedAt.timestamp.toString());
                    if (resumedAt.seq !== undefined) {
                        streamUrl.searchParams.set('end_after_seq', resumedAt.seq.toString());
                    }
                }

                // Resolve the credential on every attempt (never reuse the one captured when the
                // stream started): a stream can stay open far longer than the access token TTL,
                // so a pinned token makes every reconnect fail with 401/403 until the retry
                // budget is exhausted. The auth callback owns refreshing.
                const bearerToken = client._auth ? await client._auth() : undefined;
                if (isClosed) return;
                if (!bearerToken) {
                    isClosed = true;
                    cleanup();
                    rejectFn(new Error('No auth token available'));
                    return;
                }

                const token = bearerToken.split(' ')[1];
                streamUrl.searchParams.set('access_token', token);

                if (mode === 'reconnect') {
                    console.log(
                        `Reconnecting to agent stream ${id} (attempt ${reconnectAttempts}/${maxReconnectAttempts})`,
                    );
                }

                if (isClosed) return;
                const sse = new EventSourceImpl(streamUrl.href);
                currentSse = sse;
                interval = setInterval(() => {}, 1000);

                let connectionOpenedAt = 0;

                sse.onopen = () => {
                    if (mode !== 'initial') console.log(`Reconnected to agent stream ${id}`);
                    connectionOpenedAt = Date.now();
                };

                sse.onmessage = (ev: MessageEvent) => {
                    if (isClosed) return;
                    if (!ev.data || ev.data.startsWith(':')) return;

                    try {
                        const compactMessage = parseMessage(ev.data);
                        const agentMessage = toAgentMessage(compactMessage, id);
                        // The stream replays the overlap after a (re)connect: drop what was delivered, and never let a
                        // terminal message delivered before end the stream again. A message without the server's
                        // timestamp (a streaming chunk published live) was never stored, so no read returns it again:
                        // its timestamp is this reader's clock, and two identical chunks are two chunks.
                        if (compactMessage.ts && !isNewDelivery(agentMessage)) return;
                        // It brought something new, however short it lives. A replay does not count: a server that
                        // opens, replays and drops must keep backing off.
                        markConnectionHealthy();

                        if (onMessage) onMessage(agentMessage, exit, LIVE);

                        if (
                            // The position as received: the caller's onMessage may have edited `agentMessage`.
                            (!compactMessage.ts ||
                                isAfterAgentMessagePosition(compactMessagePosition(compactMessage), resumedAt)) &&
                            shouldCloseCompactRunStream(compactMessage, id, options?.closeOnIdle)
                        ) {
                            exit(null);
                        }
                    } catch (err) {
                        console.error('Failed to parse SSE message:', err, ev.data);
                    }
                };

                sse.onerror = (_err: unknown) => {
                    if (isClosed) return;
                    cleanup();

                    // A connection that delivered nothing new only resets the reconnect
                    // attempts if it was stable for at least 5 seconds. This prevents infinite rapid polling
                    // when the connection opens (200) but drops immediately (e.g.
                    // proxy/load-balancer timeout).
                    const connectionDuration = connectionOpenedAt ? Date.now() - connectionOpenedAt : 0;
                    if (connectionDuration > 5000) {
                        markConnectionHealthy();
                    }

                    scheduleReconnect(
                        new Error(`SSE connection failed after ${maxReconnectAttempts} reconnection attempts`),
                    );
                };
            } catch (err) {
                if (isClosed) return;
                scheduleReconnect(err);
            }
        };

        void setupStream('initial');
        return promise;
    }

    // ========================================================================
    // Observability
    // ========================================================================

    /**
     * Get internal/Temporal details for an agent run.
     * Returns fields normally stripped from client responses (workflow IDs, artifacts path).
     */
    getInternals(id: string): Promise<AgentRunInternals> {
        return this.get(`/${id}/internals`);
    }

    /**
     * Get detailed workflow run information for an agent run.
     * The server resolves Temporal IDs internally.
     */
    getRunDetails(
        id: string,
        options?: {
            includeHistory?: boolean;
            hydratePayloads?: boolean;
            from?: string;
        },
    ): Promise<WorkflowRunWithDetails> {
        const query: Record<string, string> = {};
        if (options?.includeHistory) query.include_history = 'true';
        if (options?.hydratePayloads) query.hydrate_payloads = 'true';
        if (options?.from !== undefined) query.from = options.from;
        return this.get(`/${id}/details`, { query });
    }

    /**
     * Stream Temporal history events via SSE (handles continueAsNew).
     * Emits 'history', 'control', and 'error' events. Rejects on the first connection error, unless
     * `maxReconnectAttempts` is set: it then reconnects after transient failures, with a fresh token and
     * `last_event_id` so already-seen events are not replayed.
     */
    async streamRunDetails(
        id: string,
        onEvent?: (event: AgentRunDetailsStreamEvent) => void,
        signal?: AbortSignal,
        options?: StreamRunDetailsOptions,
    ): Promise<void> {
        if (signal?.aborted) {
            options?.onStatus?.('closed');
            return;
        }

        const EventSourceImpl = await EventSourceProvider();
        const client = this.client as VertesiaClient;
        const maxReconnectAttempts = options?.maxReconnectAttempts ?? 0;
        const baseReconnectDelayMs = options?.baseReconnectDelayMs ?? 1000;
        const maxReconnectDelayMs = options?.maxReconnectDelayMs ?? 30_000;
        let lastEventId = options?.lastEventId;

        const resolveToken = async (): Promise<string> => {
            const bearerToken = client._auth ? await client._auth() : undefined;
            if (!bearerToken) {
                throw new MissingAuthTokenError();
            }
            return bearerToken.startsWith('Bearer ') ? bearerToken.slice('Bearer '.length) : bearerToken;
        };

        const initialToken = await resolveToken();
        if (signal?.aborted) {
            options?.onStatus?.('closed');
            return;
        }

        const buildStreamUrl = (token: string): URL => {
            const streamUrl = new URL(`${client.agents.baseUrl}/${id}/details/stream`);
            streamUrl.searchParams.set('access_token', token);
            if (options?.skipHistory) {
                streamUrl.searchParams.set('skip_history', 'true');
            }
            if (options?.signalsOnly) {
                streamUrl.searchParams.set('signals_only', 'true');
            }
            if (lastEventId) {
                streamUrl.searchParams.set('last_event_id', lastEventId);
            }
            return streamUrl;
        };

        return new Promise<void>((resolve, reject) => {
            let closed = false;
            let settled = false;
            let hasOpened = false;
            let reconnectAttempts = 0;
            let connectionOpenedAt = 0;
            let currentSse: EventSource | null = null;
            let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
            let statusProbe: AbortController | null = null;
            let abortHandler: (() => void) | null = null;

            const cleanupCurrent = () => {
                statusProbe?.abort();
                statusProbe = null;
                if (currentSse) {
                    currentSse.close();
                    currentSse = null;
                }
                if (reconnectTimer) {
                    clearTimeout(reconnectTimer);
                    reconnectTimer = null;
                }
            };

            const finish = (error?: Error) => {
                if (settled) return;
                settled = true;
                closed = true;
                cleanupCurrent();
                if (signal && abortHandler) {
                    signal.removeEventListener('abort', abortHandler);
                    abortHandler = null;
                }
                options?.onStatus?.('closed');
                if (error) {
                    reject(error);
                } else {
                    resolve();
                }
            };

            /** Reconnects after a failure, or ends the stream when `status` or the attempts used up rule it out. */
            const scheduleReconnect = (status?: number) => {
                if (closed) return;
                cleanupCurrent();
                if (isTerminalHttpStatus(status)) {
                    const error = new Error(`SSE connection failed for details stream (HTTP ${status})`);
                    finish(Object.assign(error, { status }));
                    return;
                }
                const connectionDuration = connectionOpenedAt ? Date.now() - connectionOpenedAt : 0;
                connectionOpenedAt = 0;
                if (connectionDuration > 5000) {
                    reconnectAttempts = 0;
                }
                if (reconnectAttempts >= maxReconnectAttempts) {
                    finish(new Error('SSE connection failed for details stream'));
                    return;
                }
                const exponentialDelay = Math.min(baseReconnectDelayMs * 2 ** reconnectAttempts, maxReconnectDelayMs);
                const delay = exponentialDelay + Math.random() * 0.1 * exponentialDelay;
                reconnectAttempts += 1;
                options?.onStatus?.('reconnecting');
                reconnectTimer = setTimeout(() => {
                    reconnectTimer = null;
                    void connect(true);
                }, delay);
            };

            /**
             * The status of a refused connection. A browser's EventSource only tells that the server refused it, so
             * request the stream once more to read why. Undefined when that request gets no response.
             */
            const probeStatus = async (url: string): Promise<number | undefined> => {
                const probe = new AbortController();
                statusProbe = probe;
                const timeout = setTimeout(() => probe.abort(), STATUS_PROBE_TIMEOUT_MS);
                try {
                    const fetch = await this._fetch;
                    const response = await fetch(url, {
                        headers: { Accept: 'text/event-stream' },
                        cache: 'no-store',
                        signal: probe.signal,
                    });
                    return response.status;
                } catch (_err: unknown) {
                    return undefined;
                } finally {
                    clearTimeout(timeout);
                    // Only the status is needed: an accepted request would otherwise stream until the run ends.
                    probe.abort();
                }
            };

            const connect = async (isReconnect: boolean, preloadedToken?: string) => {
                if (closed) return;
                try {
                    if (!isReconnect) {
                        options?.onStatus?.('connecting');
                    }
                    const token = preloadedToken ?? (await resolveToken());
                    if (closed) return;

                    const url = buildStreamUrl(token).href;
                    const sse = new EventSourceImpl(url);
                    currentSse = sse;
                    connectionOpenedAt = 0;

                    sse.onopen = () => {
                        if (closed || currentSse !== sse) return;
                        connectionOpenedAt = Date.now();
                        const reconnected = hasOpened || isReconnect;
                        hasOpened = true;
                        options?.onStatus?.('open');
                        options?.onOpen?.({ isReconnect: reconnected });
                    };

                    sse.addEventListener('history', (ev: MessageEvent) => {
                        if (closed || currentSse !== sse) return;
                        try {
                            const data = JSON.parse(ev.data) as Extract<
                                AgentRunDetailsStreamEvent,
                                { type: 'history' }
                            >['data'];
                            if (ev.lastEventId) {
                                lastEventId = ev.lastEventId;
                            } else if (data.runId && typeof data.event?.event_id === 'number') {
                                lastEventId = `${data.runId}:${data.event.event_id}`;
                            }
                            if (onEvent) onEvent({ type: 'history', data });
                        } catch (_err) {
                            /* ignore parse errors */
                        }
                    });

                    sse.addEventListener('control', (ev: MessageEvent) => {
                        if (closed || currentSse !== sse) return;
                        try {
                            const data = JSON.parse(ev.data) as Extract<
                                AgentRunDetailsStreamEvent,
                                { type: 'control' }
                            >['data'];
                            if (ev.lastEventId) {
                                lastEventId = ev.lastEventId;
                            } else if ('type' in data && data.type === 'continueAsNew' && data.newRunId) {
                                lastEventId = `${data.newRunId}:0`;
                            }
                            if (onEvent) onEvent({ type: 'control', data });
                            if ('type' in data && data.type === 'done') {
                                finish();
                            }
                        } catch (_err) {
                            /* ignore parse errors */
                        }
                    });

                    sse.addEventListener('error', (ev: MessageEvent) => {
                        if (closed || currentSse !== sse || !ev.data) return;
                        try {
                            const data = JSON.parse(ev.data) as Extract<
                                AgentRunDetailsStreamEvent,
                                { type: 'error' }
                            >['data'];
                            if (onEvent) onEvent({ type: 'error', data });
                        } catch (_err) {
                            /* ignore parse errors */
                        }
                    });

                    sse.onerror = (event: unknown) => {
                        if (closed || currentSse !== sse) return;
                        const status = readNumber(event, 'code');
                        // CLOSED: the server answered, and refused. A network failure leaves it CONNECTING.
                        const refused = sse.readyState === EventSourceImpl.CLOSED;
                        if (status !== undefined || !refused || maxReconnectAttempts <= 0) {
                            scheduleReconnect(status);
                            return;
                        }
                        cleanupCurrent();
                        void probeStatus(url).then(scheduleReconnect);
                    };
                } catch (err: unknown) {
                    if (closed) return;
                    if (err instanceof MissingAuthTokenError) {
                        finish(err);
                        return;
                    }
                    scheduleReconnect(readNumber(err, 'status'));
                }
            };

            if (signal) {
                abortHandler = () => finish();
                signal.addEventListener('abort', abortHandler, { once: true });
            }

            void connect(false, initialToken);
        });
    }

    /**
     * List child workflows for an agent or process run.
     */
    listChildren(id: string, options?: AgentRunReadOptions): Promise<ListWorkflowRunsResponse>;
    // Last, so it is the signature inferred from a one-argument callback such as `Array.map`.
    listChildren(id: string): Promise<ListWorkflowRunsResponse>;
    listChildren(id: string, options?: AgentRunReadOptions): Promise<ListWorkflowRunsResponse> {
        return this.get(`/${id}/children`, readOptions(options));
    }

    /**
     * Get details for a specific child workflow.
     * Serves from the child run record when available, falls back to archive or Temporal.
     */
    getChildDetails(
        id: string,
        childWorkflowId: string,
        options?: { includeHistory?: boolean; hydratePayloads?: boolean; from?: string },
    ): Promise<WorkflowRunWithDetails> {
        const query: Record<string, string> = {};
        if (options?.includeHistory) query.include_history = 'true';
        if (options?.hydratePayloads) query.hydrate_payloads = 'true';
        if (options?.from !== undefined) query.from = options.from;
        return this.get(`/${id}/children/${childWorkflowId}/details`, { query });
    }

    // ========================================================================
    // Artifacts
    // ========================================================================

    /**
     * List artifacts for an agent run.
     * visibility:
     * - 'user' (default): only user-facing artifacts
     * - 'internal': only system-managed state files such as conversation snapshots
     * - 'all': both user-facing and internal files
     */
    listArtifacts(id: string, options?: { visibility?: 'user' | 'internal' | 'all' }): Promise<string[]> {
        const query = options?.visibility ? { visibility: options.visibility } : undefined;
        return this.get(`/${id}/artifacts`, { query });
    }

    /** Read a text artifact together with its conditional-write generation token. */
    getArtifactContent(id: string, path: string): Promise<AgentArtifactContentResponse> {
        return this.get(`/${id}/artifact-content/${escapeArtifactPathDelimiters(path)}`);
    }

    /** Conditionally replace the text content of an agent artifact. */
    updateArtifactContent(
        id: string,
        path: string,
        payload: UpdateAgentArtifactContentPayload,
    ): Promise<UpdateAgentArtifactContentResponse> {
        return this.put(`/${id}/artifact-content/${escapeArtifactPathDelimiters(path)}`, { payload });
    }

    /**
     * Get a signed download URL for an artifact.
     */
    getArtifactUrl(
        id: string,
        path: string,
        disposition?: 'inline' | 'attachment',
        fileName?: string,
    ): Promise<AgentArtifactUrlResponse> {
        const query: Record<string, string> = { url: '1' };
        if (disposition) query.disposition = disposition;
        if (fileName) query.filename = fileName;
        return this.get(`/${id}/artifacts/${escapeArtifactPathDelimiters(path)}`, { query });
    }

    /**
     * Upload an artifact to an agent run.
     * Works even before the workflow has started (pre-upload).
     *
     * 1. Gets a signed upload URL from the server
     * 2. Uploads the content directly to cloud storage
     *
     * @returns The full storage path of the uploaded artifact.
     */
    async uploadArtifact(
        id: string,
        path: string,
        content: Blob | ReadableStream | ArrayBuffer | string,
        contentType?: string,
    ): Promise<AgentArtifactUrlResponse> {
        const mimeType = contentType || 'application/octet-stream';

        // 1. Get signed upload URL from the agents API
        const result = (await this.put(`/${id}/artifacts/${escapeArtifactPathDelimiters(path)}`, {
            headers: { 'Content-Type': mimeType },
        })) as AgentArtifactUrlResponse;

        // 2. Upload directly to cloud storage
        const res = await fetchSignedUrl(result.url, {
            method: 'PUT',
            body: content,
            headers: { 'Content-Type': mimeType },
        });

        if (!res.ok) {
            throw new Error(`Failed to upload artifact: ${res.statusText}`);
        }

        return result;
    }

    /**
     * Download an artifact from an agent run.
     */
    async downloadArtifact(id: string, path: string): Promise<ReadableStream<Uint8Array>> {
        const { url } = await this.getArtifactUrl(id, path, 'attachment');
        const res = await fetchSignedUrl(url);
        if (!res.ok) {
            throw new Error(`Failed to download artifact: ${res.statusText}`);
        }
        if (!res.body) {
            throw new Error('No body in artifact download response');
        }
        return res.body;
    }

    // ========================================================================
    // Telemetry ingestion
    // ========================================================================

    /**
     * Ingest telemetry events for an agent run.
     * Workers use this to send telemetry to zeno-server for BigQuery storage.
     */
    ingestEvents(agentRunId: string, events: AgentEvent[]): Promise<IngestAgentEventsResponse> {
        const payload: IngestAgentEventsPayload = { events };
        return this.post(`/${agentRunId}/events`, { payload });
    }

    // ========================================================================
    // Analytics
    // ========================================================================

    /**
     * Get analytics summary.
     * Returns overall metrics including token usage, success rates, and run counts.
     */
    getAnalyticsSummary(query: WorkflowAnalyticsSummaryQuery = {}): Promise<WorkflowAnalyticsSummaryResponse> {
        return this.post('/analytics/summary', { payload: query });
    }

    /**
     * Get token usage analytics.
     * Returns token consumption metrics by model, agent, tool, or over time.
     */
    getTokenUsageAnalytics(query: WorkflowAnalyticsTimeSeriesQuery = {}): Promise<TokenUsageAnalyticsResponse> {
        return this.post('/analytics/tokens', { payload: query });
    }

    /**
     * Get LLM latency analytics.
     * Returns duration/latency metrics for LLM calls.
     */
    getLlmLatencyAnalytics(query: WorkflowAnalyticsTimeSeriesQuery = {}): Promise<LatencyAnalyticsResponse> {
        return this.post('/analytics/latency/llm', { payload: query });
    }

    /**
     * Get tool latency analytics.
     * Returns duration/latency metrics for tool calls.
     */
    getToolLatencyAnalytics(query: WorkflowAnalyticsTimeSeriesQuery = {}): Promise<LatencyAnalyticsResponse> {
        return this.post('/analytics/latency/tools', { payload: query });
    }

    /**
     * Get agent latency analytics.
     * Returns duration metrics for complete agent runs.
     */
    getAgentLatencyAnalytics(query: WorkflowAnalyticsTimeSeriesQuery = {}): Promise<LatencyAnalyticsResponse> {
        return this.post('/analytics/latency/agents', { payload: query });
    }

    /**
     * Get error analytics.
     * Returns error rates, types, and trends.
     */
    getErrorAnalytics(query: WorkflowAnalyticsTimeSeriesQuery = {}): Promise<ErrorAnalyticsResponse> {
        return this.post('/analytics/errors', { payload: query });
    }

    /**
     * Get tool usage analytics.
     * Returns tool invocation counts, success rates, and performance metrics.
     */
    getToolAnalytics(query: WorkflowAnalyticsSummaryQuery = {}): Promise<ToolAnalyticsResponse> {
        return this.post('/analytics/tools', { payload: query });
    }

    /**
     * Get tool parameter analytics.
     * Returns parameter value distributions for a specific tool.
     */
    getToolParameterAnalytics(query: WorkflowToolParametersQuery): Promise<ToolParameterAnalyticsResponse> {
        return this.post('/analytics/tools/parameters', { payload: query });
    }

    /**
     * Get Modion routing and effort modulation analytics.
     * Returns Turn-0 workload signal distributions, routed model mix, effort shifts, and escalations.
     */
    getModulationAnalytics(query: WorkflowAnalyticsTimeSeriesQuery = {}): Promise<ModulationAnalyticsResponse> {
        return this.post('/analytics/modulation', { payload: query });
    }

    /**
     * Get available filter options for analytics.
     * Returns unique agents, environments, and models from telemetry data.
     */
    getAnalyticsFilterOptions(
        query: WorkflowAnalyticsSummaryQuery = {},
    ): Promise<WorkflowAnalyticsFilterOptionsResponse> {
        return this.post('/analytics/filter-options', { payload: query });
    }

    /**
     * Get average prompt size (input tokens) by agent for startConversation calls.
     * This represents the initial prompt + tools size.
     */
    getPromptSizeAnalytics(query: WorkflowAnalyticsSummaryQuery = {}): Promise<PromptSizeAnalyticsResponse> {
        return this.post('/analytics/prompt-size', { payload: query });
    }

    /**
     * Get top principals (users/API keys) who started the most agent runs.
     * Returns the top N principals sorted by run count descending.
     */
    getTopPrincipalsAnalytics(query: WorkflowAnalyticsSummaryQuery = {}): Promise<TopPrincipalsAnalyticsResponse> {
        return this.post('/analytics/top-principals', { payload: query });
    }

    /**
     * Get agent run distribution - how many runs per agent/interaction type.
     * Returns the top N agents sorted by run count descending.
     */
    getRunsByAgentAnalytics(query: WorkflowAnalyticsSummaryQuery = {}): Promise<RunsByAgentAnalyticsResponse> {
        return this.post('/analytics/runs-by-agent', { payload: query });
    }

    /**
     * Get time to first response analytics.
     * Measures the time from agent start to the completion of the first LLM call.
     * Returns average, min, max, median, p95, and p99 metrics.
     */
    getTimeToFirstResponseAnalytics(
        query: WorkflowAnalyticsTimeSeriesQuery = {},
    ): Promise<TimeToFirstResponseAnalyticsResponse> {
        return this.post('/analytics/time-to-first-response', { payload: query });
    }

    /**
     * Get first response behavior analytics.
     * Analyzes the agent's first LLM response behavior:
     * - Percentage of agents that start by making a plan
     * - Percentage of agents that return no tool calls at start
     */
    getFirstResponseBehaviorAnalytics(
        query: WorkflowAnalyticsTimeSeriesQuery = {},
    ): Promise<FirstResponseBehaviorAnalyticsResponse> {
        return this.post('/analytics/first-response-behavior', { payload: query });
    }
}

function isProcessRunResponse(run: AgentRunResponse): run is ProcessRun {
    return run.run_kind === 'process';
}
