import { ApiTopic, type ClientBase, type IRequestParams } from '@vertesia/api-fetch-client';
import type { WorkflowUsageQuery, WorkflowUsageStanding } from '@vertesia/common';
import {
    type ActivityCatalog,
    type AgentEvent,
    type AgentMessage,
    AgentMessageType,
    type CompactMessage,
    type CreateWorkflowRulePayload,
    type DSLWorkflowDefinition,
    type DSLWorkflowSpec,
    type ErrorAnalyticsResponse,
    type ExecuteWorkflowPayload,
    type FirstResponseBehaviorAnalyticsResponse,
    type LatencyAnalyticsResponse,
    type ListWorkflowInteractionsResponse,
    type ListWorkflowRunsPayload,
    type ListWorkflowRunsResponse,
    type PromptSizeAnalyticsResponse,
    parseMessage,
    type RunsByAgentAnalyticsResponse,
    type SignalAgentPayload,
    type SignalAgentResponse,
    type SubscriptionWorkflowCatalog,
    type TimeToFirstResponseAnalyticsResponse,
    type TokenUsageAnalyticsResponse,
    type ToolAnalyticsResponse,
    type ToolParameterAnalyticsResponse,
    type TopPrincipalsAnalyticsResponse,
    toAgentMessage,
    type UpdateWorkflowDefinitionPayload,
    type UpdateWorkflowRulePayload,
    type WebSocketClientMessage,
    type WebSocketServerMessage,
    type WorkflowActionPayload,
    type WorkflowActionResponse,
    type WorkflowAnalyticsFilterOptionsResponse,
    type WorkflowAnalyticsSummaryQuery,
    type WorkflowAnalyticsSummaryResponse,
    type WorkflowAnalyticsTimeSeriesQuery,
    type WorkflowDefinitionRef,
    type WorkflowExecutionStartResult,
    type WorkflowQueryResult,
    type WorkflowRule,
    type WorkflowRuleItem,
    type WorkflowRunUpdatesResponse,
    type WorkflowRunWithDetails,
    type WorkflowToolParametersQuery,
    type WorkflowUpdatePublishResponse,
} from '@vertesia/common';
import type { VertesiaClient } from '../client.js';
import { EventSourceProvider } from '../execute.js';
import { shouldCloseAgentRunStream, shouldCloseCompactRunStream, tellsRunState } from './stream-termination.js';

export class WorkflowsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/workflows');
    }

    usage(query?: WorkflowUsageQuery): Promise<WorkflowUsageStanding> {
        return this.get('/usage', { query });
    }

    getSubscriptionWorkflowCatalog(): Promise<SubscriptionWorkflowCatalog> {
        return this.get('/subscription-catalog');
    }

    getActivityCatalog(): Promise<ActivityCatalog> {
        return this.get('/activity-catalog');
    }

    listRuns(documentId: string, eventName: string, ruleId: string): Promise<ListWorkflowRunsResponse> {
        return this.post(`/runs`, { payload: { documentId, eventName, ruleId } });
    }

    /** List conversations the users has access to */
    listConversations(payload: ListWorkflowRunsPayload): Promise<ListWorkflowRunsResponse> {
        return this.post(`/conversations`, {
            payload,
        });
    }

    searchRuns(payload: ListWorkflowRunsPayload): Promise<ListWorkflowRunsResponse> {
        return this.post(`/runs`, { payload: payload });
    }

    sendSignal(
        workflowId: string,
        runId: string,
        signal: string,
        payload?: SignalAgentPayload | null,
    ): Promise<SignalAgentResponse> {
        return this.post(`/runs/${workflowId}/${runId}/signal/${signal}`, { payload });
    }

    getRunDetails(
        runId: string,
        workflowId: string,
        options?: {
            includeHistory?: boolean;
            historyFormat?: 'events' | 'tasks' | 'agent';
            hydratePayloads?: boolean;
        },
    ): Promise<WorkflowRunWithDetails> {
        const query: NonNullable<IRequestParams['query']> = {};

        // Support legacy includeHistory parameter
        if (options?.includeHistory !== undefined) {
            query.include_history = options.includeHistory;
        }

        // Support new historyFormat parameter
        if (options?.historyFormat !== undefined) {
            query.history_format = options.historyFormat;
        }

        if (options?.hydratePayloads !== undefined) {
            query.hydrate_payloads = options.hydratePayloads;
        }

        return this.get(`/runs/${workflowId}/${runId}`, { query });
    }

    getRunInteraction(workflowId: string, runId: string): Promise<ListWorkflowInteractionsResponse> {
        return this.get(`/runs/${workflowId}/${runId}/interaction`);
    }

    terminate(workflowId: string, runId: string, reason?: string): Promise<WorkflowActionResponse> {
        const payload: WorkflowActionPayload = { reason };
        return this.post(`/runs/${workflowId}/${runId}/actions/terminate`, { payload });
    }

    cancel(workflowId: string, runId: string, reason?: string): Promise<WorkflowActionResponse> {
        const payload: WorkflowActionPayload = { reason };
        return this.post(`/runs/${workflowId}/${runId}/actions/cancel`, { payload });
    }

    /**
     * Query a workflow for its current state.
     * The workflow must have a query handler registered with the given name.
     * @param workflowId The workflow ID
     * @param runId The run ID
     * @param queryName The name of the query to execute (e.g., "BatchAgentProgress")
     * @returns The workflow query result as a JSON value.
     */
    query(workflowId: string, runId: string, queryName: string): Promise<WorkflowQueryResult> {
        return this.get(`/runs/${workflowId}/${runId}/query/${queryName}`);
    }

    execute(name: string, payload: ExecuteWorkflowPayload = {}): Promise<(WorkflowExecutionStartResult | undefined)[]> {
        return this.post(`/execute/${name}`, { payload });
    }

    postMessage(runId: string, msg: AgentMessage): Promise<WorkflowUpdatePublishResponse> {
        if (!runId) {
            throw new Error('runId is required');
        }
        return this.post(`/runs/${runId}/updates`, { payload: msg });
    }

    /**
     * Retrieve historical messages for a workflow run.
     * Returns messages in AgentMessage format for backward compatibility.
     * This endpoint returns gzip-compressed responses for large payloads (> 3KB).
     */
    async retrieveMessages(workflowId: string, runId: string, since?: number): Promise<AgentMessage[]> {
        const query = { since };
        const response = (await this.get(`/runs/${workflowId}/${runId}/updates`, {
            query,
        })) as WorkflowRunUpdatesResponse;
        // Normalize compact and legacy messages to AgentMessage for backward compatibility.
        return response.messages.map((m) => toAgentMessage(parseMessage(m), runId));
    }

    /**
     * Stream workflow messages in real-time via SSE.
     *
     * This method fetches historical messages via GET /updates (gzip-compressed for large payloads)
     * then connects to SSE for real-time updates only (skipHistory=true).
     *
     * This approach provides better performance for conversations with large historical messages
     * since HTTP responses are compressed while SSE streams cannot be compressed.
     */
    async streamMessages(
        workflowId: string,
        runId: string,
        onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
        since?: number,
        signal?: AbortSignal,
    ): Promise<unknown> {
        return new Promise<unknown>((resolve, reject) => {
            let reconnectAttempts = 0;
            let lastMessageTimestamp = since || 0;
            const historyFetchStartedAt = Date.now();
            let isClosed = false;
            let currentSse: EventSource | null = null;
            let interval: ReturnType<typeof setInterval> | null = null;
            let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
            let abortHandler: (() => void) | null = null;

            const maxReconnectAttempts = 10;
            const baseDelay = 1000; // 1 second base delay
            const maxDelay = 30000; // 30 seconds max delay

            const calculateBackoffDelay = (attempts: number): number => {
                const exponentialDelay = Math.min(baseDelay * 2 ** attempts, maxDelay);
                // Add jitter to prevent thundering herd
                const jitter = Math.random() * 0.1 * exponentialDelay;
                return exponentialDelay + jitter;
            };

            const cleanup = () => {
                if (reconnectTimer) {
                    clearTimeout(reconnectTimer);
                    reconnectTimer = null;
                }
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
            };

            const exit = (payload: unknown) => {
                if (!isClosed) {
                    isClosed = true;
                    cleanup();
                    resolve(payload);
                }
            };

            if (signal) {
                if (signal.aborted) {
                    exit(null);
                    return;
                }
                abortHandler = () => exit(null);
                signal.addEventListener('abort', abortHandler, { once: true });
            }

            // 2. Connect to SSE for real-time updates only (skipHistory=true)
            const setupStream = async (isReconnect: boolean = false) => {
                if (isClosed) return;

                try {
                    const EventSourceImpl = await EventSourceProvider();
                    const client = this.client as VertesiaClient;
                    const streamUrl = new URL(`${client.workflows.baseUrl}/runs/${workflowId}/${runId}/stream`);

                    // Use the timestamp of the last received message for reconnection
                    if (lastMessageTimestamp > 0) {
                        streamUrl.searchParams.set('since', lastMessageTimestamp.toString());
                    }

                    // Skip historical messages - we already fetched them via GET /updates
                    streamUrl.searchParams.set('skipHistory', 'true');

                    const bearerToken = client._auth ? await client._auth() : undefined;
                    if (isClosed) return;
                    if (!bearerToken) {
                        isClosed = true;
                        cleanup();
                        reject(new Error('No auth token available'));
                        return;
                    }

                    const token = bearerToken.split(' ')[1];
                    streamUrl.searchParams.set('access_token', token);

                    if (isReconnect) {
                        console.log(
                            `Reconnecting to SSE stream for run ${runId} (attempt ${reconnectAttempts + 1}/${maxReconnectAttempts})`,
                        );
                    }

                    const sse = new EventSourceImpl(streamUrl.href);
                    currentSse = sse;

                    // Prevent Node from exiting prematurely
                    interval = setInterval(() => {}, 1000);

                    sse.onopen = () => {
                        if (isReconnect) {
                            console.log(`Successfully reconnected to SSE stream for run ${runId}`);
                        }
                        // Reset reconnect attempts on successful connection
                        reconnectAttempts = 0;
                    };

                    sse.onmessage = (ev: MessageEvent) => {
                        if (!ev.data || ev.data.startsWith(':')) {
                            console.log('Received comment or heartbeat; ignoring it.: ', ev.data);
                            return;
                        }

                        try {
                            // Parse message using parseMessage() which handles both compact and legacy formats
                            const compactMessage = parseMessage(ev.data);

                            // Update last message timestamp for reconnection (use ts field or current time)
                            if (compactMessage.ts) {
                                lastMessageTimestamp = Math.max(lastMessageTimestamp, compactMessage.ts);
                            } else {
                                lastMessageTimestamp = Date.now();
                            }

                            // Convert to AgentMessage for consumers (they shouldn't need to know about compact format)
                            if (onMessage) {
                                const agentMessage = toAgentMessage(compactMessage, runId);
                                onMessage(agentMessage, exit);
                            }

                            if (shouldCloseCompactRunStream(compactMessage, runId)) {
                                console.log('Closing stream due to COMPLETE message from main workstream');
                                if (!isClosed) {
                                    isClosed = true;
                                    cleanup();
                                    resolve(null);
                                }
                            } else if (compactMessage.t === AgentMessageType.COMPLETE) {
                                console.log(
                                    `Received COMPLETE message that does not close the root stream for run ${runId}`,
                                );
                            }
                        } catch (err) {
                            console.error('Failed to parse SSE message:', err, ev.data);
                        }
                    };

                    sse.onerror = (err: unknown) => {
                        if (isClosed) return;

                        console.warn(`SSE stream error for run ${runId}:`, err);
                        cleanup();

                        // Check if we should attempt reconnection
                        if (reconnectAttempts < maxReconnectAttempts) {
                            const delay = calculateBackoffDelay(reconnectAttempts);
                            console.log(
                                `Attempting to reconnect in ${delay}ms (attempt ${reconnectAttempts + 1}/${maxReconnectAttempts})`,
                            );

                            reconnectAttempts++;
                            reconnectTimer = setTimeout(() => {
                                reconnectTimer = null;
                                if (!isClosed) {
                                    void setupStream(true);
                                }
                            }, delay);
                        } else {
                            console.error(
                                `Failed to reconnect to SSE stream for run ${runId} after ${maxReconnectAttempts} attempts`,
                            );
                            isClosed = true;
                            cleanup();
                            reject(
                                new Error(`SSE connection failed after ${maxReconnectAttempts} reconnection attempts`),
                            );
                        }
                    };
                } catch (err) {
                    if (isClosed) return;
                    console.error('Error setting up SSE stream:', err);
                    if (reconnectAttempts < maxReconnectAttempts) {
                        const delay = calculateBackoffDelay(reconnectAttempts);
                        reconnectAttempts++;
                        reconnectTimer = setTimeout(() => {
                            reconnectTimer = null;
                            if (!isClosed) {
                                void setupStream(true);
                            }
                        }, delay);
                    } else {
                        isClosed = true;
                        cleanup();
                        reject(err);
                    }
                }
            };

            // Start the async setup: fetch historical messages, then connect SSE
            const init = async () => {
                // 1. Fetch historical messages via GET /updates (gzip-compressed if > 3KB)
                try {
                    const historical = await this.retrieveMessages(workflowId, runId, since);
                    // The last message that tells the run's state decides: a child's or a budget accounting message can
                    // follow the run's end.
                    const lastOfRun = historical.filter((msg) => tellsRunState(msg, runId)).at(-1);
                    const shouldCloseAfterHistory =
                        lastOfRun !== undefined && shouldCloseAgentRunStream(lastOfRun, runId);
                    for (const msg of historical) {
                        lastMessageTimestamp = Math.max(lastMessageTimestamp, msg.timestamp || 0);
                        if (onMessage) {
                            onMessage(msg, exit);
                        }
                    }
                    if (shouldCloseAfterHistory) {
                        exit(null);
                        return;
                    }
                } catch (err) {
                    console.warn('Failed to fetch historical messages, continuing with SSE:', err);
                }
                if (!isClosed && lastMessageTimestamp <= 0) {
                    // The server only replays the GET-to-SSE handoff gap when
                    // `since > 0`. New runs can have no history at the first
                    // fetch, so use the GET start time as the cursor to avoid
                    // dropping messages emitted before the SSE subscription is active.
                    lastMessageTimestamp = Math.max(1, historyFetchStartedAt - 1);
                }

                // 2. Connect to SSE
                void setupStream(false);
            };

            init().catch(reject);
        });
    }

    /**
     * Stream workflow messages via WebSocket (for mobile/React Native clients)
     * @param workflowId The workflow ID
     * @param runId The run ID
     * @param onMessage Callback for incoming messages (CompactMessage format)
     * @param since Optional timestamp to resume from
     * @returns Promise that resolves with cleanup function and sendSignal helper
     * @deprecated No Vertesia server serves `/runs/{workflowId}/{runId}/ws`, so this never connects. Use
     * `streamMessages` (Server-Sent Events) instead; this method will be removed in a later release.
     */
    async streamMessagesWS(
        workflowId: string,
        runId: string,
        onMessage?: (message: CompactMessage) => void,
        since?: number,
    ): Promise<{ cleanup: () => void; sendSignal: (signalName: string, data: unknown) => void }> {
        return new Promise((resolve, reject) => {
            let reconnectAttempts = 0;
            const maxReconnectAttempts = 10;
            const baseDelay = 1000;
            const maxDelay = 30000;
            let ws: WebSocket | null = null;
            let lastMessageTimestamp = since || 0;
            let isClosed = false;

            const calculateBackoffDelay = (attempts: number): number => {
                const exponentialDelay = Math.min(baseDelay * 2 ** attempts, maxDelay);
                const jitter = Math.random() * 0.1 * exponentialDelay;
                return exponentialDelay + jitter;
            };

            const connect = async () => {
                if (isClosed) return;

                try {
                    const client = this.client as VertesiaClient;
                    const wsUrl = new URL(`${client.workflows.baseUrl}/runs/${workflowId}/${runId}/ws`);

                    // Replace http/https with ws/wss
                    wsUrl.protocol = wsUrl.protocol.replace('http', 'ws');

                    // Add query parameters
                    if (lastMessageTimestamp > 0) {
                        wsUrl.searchParams.set('since', lastMessageTimestamp.toString());
                    }

                    const bearerToken = client._auth ? await client._auth() : undefined;
                    if (!bearerToken) {
                        reject(new Error('No auth token available'));
                        return;
                    }

                    const token = bearerToken.split(' ')[1];
                    wsUrl.searchParams.set('access_token', token);

                    if (reconnectAttempts > 0) {
                        console.log(
                            `Reconnecting to WebSocket for run ${runId} (attempt ${reconnectAttempts + 1}/${maxReconnectAttempts})`,
                        );
                    }

                    ws = new WebSocket(wsUrl.href);

                    ws.onopen = () => {
                        if (reconnectAttempts > 0) {
                            console.log(`Successfully reconnected to WebSocket for run ${runId}`);
                        }
                        reconnectAttempts = 0;

                        // Resolve with helpers on first successful connection
                        if (!isClosed) {
                            resolve({
                                cleanup: () => {
                                    isClosed = true;
                                    if (ws) {
                                        ws.close();
                                        ws = null;
                                    }
                                },
                                sendSignal: (signalName: string, data: unknown) => {
                                    if (ws?.readyState === WebSocket.OPEN) {
                                        const message: WebSocketClientMessage = {
                                            type: 'signal',
                                            signalName,
                                            data,
                                            requestId: Date.now(),
                                        };
                                        ws.send(JSON.stringify(message));
                                    } else {
                                        console.warn('WebSocket not open, cannot send signal');
                                    }
                                },
                            });
                        }
                    };

                    ws.onmessage = (event: MessageEvent) => {
                        try {
                            const rawMessage = JSON.parse(event.data) as WebSocketServerMessage;

                            // Handle control messages (pong, ack, error)
                            if ('type' in rawMessage && typeof rawMessage.type === 'string') {
                                if (rawMessage.type === 'pong') {
                                    console.debug('Received pong');
                                    return;
                                } else if (rawMessage.type === 'ack') {
                                    console.debug('Signal acknowledged', rawMessage);
                                    return;
                                } else if (rawMessage.type === 'error') {
                                    console.error('WebSocket error message', rawMessage);
                                    return;
                                }
                            }

                            // Parse agent message (handles both compact and legacy formats)
                            const message = parseMessage(rawMessage);

                            // Update timestamp for reconnection
                            if (message.ts) {
                                lastMessageTimestamp = Math.max(lastMessageTimestamp, message.ts);
                            } else {
                                lastMessageTimestamp = Date.now();
                            }

                            if (onMessage) onMessage(message);

                            // Get workstream ID (defaults to 'main' if not set)
                            const workstreamId = message.w || 'main';

                            // Check for stream completion
                            const streamIsOver =
                                message.t === AgentMessageType.TERMINATED ||
                                (message.t === AgentMessageType.COMPLETE && workstreamId === 'main');

                            if (streamIsOver) {
                                console.log('Closing WebSocket due to workflow completion');
                                isClosed = true;
                                if (ws) {
                                    ws.close();
                                    ws = null;
                                }
                            }
                        } catch (err) {
                            console.error('Failed to parse WebSocket message', err);
                        }
                    };

                    ws.onerror = (err) => {
                        console.error('WebSocket error', err);
                    };

                    ws.onclose = () => {
                        if (!isClosed && reconnectAttempts < maxReconnectAttempts) {
                            const delay = calculateBackoffDelay(reconnectAttempts);
                            console.log(
                                `WebSocket closed, reconnecting in ${delay}ms (attempt ${reconnectAttempts + 1}/${maxReconnectAttempts})`,
                            );
                            reconnectAttempts++;
                            setTimeout(connect, delay);
                        } else if (reconnectAttempts >= maxReconnectAttempts) {
                            reject(new Error(`WebSocket connection failed after ${maxReconnectAttempts} attempts`));
                        }
                    };
                } catch (err) {
                    console.error('Error setting up WebSocket', err);
                    if (reconnectAttempts < maxReconnectAttempts) {
                        const delay = calculateBackoffDelay(reconnectAttempts);
                        reconnectAttempts++;
                        setTimeout(connect, delay);
                    } else {
                        reject(err);
                    }
                }
            };

            void connect();
        });
    }

    /**
     * Ingest telemetry events for a workflow run.
     * Workers use this to send telemetry to zeno-server for BigQuery storage.
     */
    ingestEvents(
        workflowId: string,
        runId: string,
        events: AgentEvent[],
    ): Promise<{ ingested: number; status?: string; error?: string }> {
        return this.post(`/runs/${workflowId}/${runId}/events`, {
            payload: { events },
        });
    }

    // ========================================================================
    // Analytics API
    // ========================================================================

    /**
     * Get workflow analytics summary.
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
     * Get agent/workflow latency analytics.
     * Returns duration metrics for complete workflow runs.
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

    /** @deprecated Workflow rules are deprecated; use event subscriptions instead. */
    rules = new WorkflowsRulesApi(this);
    /** @deprecated Workflow definitions are deprecated. */
    definitions = new WorkflowsDefinitionApi(this);
}

/** @deprecated Workflow rules are deprecated; use event subscriptions instead. */
export class WorkflowsRulesApi extends ApiTopic {
    constructor(parent: WorkflowsApi) {
        super(parent, '/rules');
    }

    /** @deprecated Workflow rules are deprecated; use event subscriptions instead. */
    list(): Promise<WorkflowRuleItem[]> {
        return this.get('/');
    }

    /** @deprecated Workflow rules are deprecated; use event subscriptions instead. */
    retrieve(id: string): Promise<WorkflowRule> {
        return this.get(`/${id}`);
    }

    /** @deprecated Workflow rules are deprecated; use event subscriptions instead. */
    update(id: string, payload: UpdateWorkflowRulePayload): Promise<WorkflowRule> {
        return this.put(`/${id}`, {
            payload,
        });
    }

    /** @deprecated Workflow rules are deprecated; use event subscriptions instead. */
    create(payload: CreateWorkflowRulePayload): Promise<WorkflowRule> {
        return this.post('/', {
            payload,
        });
    }

    /** @deprecated Workflow rules are deprecated; use event subscriptions instead. */
    delete(id: string) {
        return this.del(`/${id}`);
    }

    /** @deprecated Workflow rules are deprecated; use event subscriptions instead. */
    execute(
        id: string,
        objectIds?: string[],
        vars?: Record<string, unknown>,
    ): Promise<({ run_id: string; workflow_id: string } | undefined)[]> {
        const payload: ExecuteWorkflowPayload = {
            objectIds,
            vars,
        };
        return this.post(`/${id}/execute`, { payload });
    }
}

/** @deprecated Workflow definitions are deprecated. */
export class WorkflowsDefinitionApi extends ApiTopic {
    //model: DSLWorkflowDefinition;

    constructor(parent: WorkflowsApi) {
        super(parent, '/definitions');
    }

    /** @deprecated Workflow definitions are deprecated. */
    list(): Promise<WorkflowDefinitionRef[]> {
        return this.get('/');
    }

    /** @deprecated Workflow definitions are deprecated. */
    retrieve(id: string): Promise<DSLWorkflowDefinition> {
        return this.get(`/${id}`);
    }

    /** @deprecated Workflow definitions are deprecated. */
    update(id: string, payload: UpdateWorkflowDefinitionPayload): Promise<DSLWorkflowDefinition> {
        return this.put(`/${id}`, {
            payload,
        });
    }

    /** @deprecated Workflow definitions are deprecated. */
    create(payload: DSLWorkflowSpec): Promise<DSLWorkflowDefinition> {
        return this.post('/', {
            payload,
        });
    }

    /** @deprecated Workflow definitions are deprecated. */
    delete(id: string) {
        return this.del(`/${id}`);
    }
}
