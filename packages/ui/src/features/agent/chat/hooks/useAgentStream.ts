import type { VertesiaClient } from '@vertesia/client';
import type * as Common from '@vertesia/common';
import {
    AGENT_MESSAGE_RESUME_OVERLAP_MS,
    type AgentMessage,
    AgentMessageType,
    agentMessageIdentity,
    type ConversationFile,
    DeliveredAgentMessages,
    type FileProcessingDetails,
    getResourcesFromMessage,
} from '@vertesia/common';
import { Env } from '@vertesia/ui/env';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
    debugAgentChat,
    insertMessageInTimeline,
    isInProgress,
    isUserStoppedMessage,
} from '../ModernAgentOutput/utils';

/** Streaming data for a single active stream, keyed by streaming/activity ID */
export interface StreamingData {
    text: string;
    workstreamId?: string;
    isComplete?: boolean;
    startTimestamp: number;
    activityId?: string;
    streamingId?: string;
}

export interface UseAgentStreamResult {
    messages: AgentMessage[];
    streamingMessages: Map<string, StreamingData>;
    isCompleted: boolean;
    /** Initial history fetch state for deciding whether empty-run fallbacks are legitimate. */
    initialHistoryStatus: 'loading' | 'empty' | 'has_messages' | 'error';
    /** Whether we are receiving chunks right now (for visual indicators) */
    debugChunkFlash: boolean;
    /** Add an optimistic message (for user input) */
    addOptimisticMessage: (msg: AgentMessage) => void;
    /** Update optimistic delivery state for a client-generated message id */
    updateOptimisticMessageStatus: (
        messageId: string,
        status: NonNullable<Common.AgentMessageDetails['_deliveryStatus']>,
    ) => void;
    /** Remove optimistic messages matching a predicate */
    removeOptimisticMessages: (predicate: (msg: AgentMessage) => boolean) => void;
    /**
     * Re-open the SSE stream for the SAME agentRunId without clearing the existing
     * timeline. Used after restarting a completed workflow so newly produced messages
     * append seamlessly at the bottom instead of forcing a full reload.
     */
    reconnect: () => void;
    /** AgentRun status fetched from API (RUNNING, COMPLETED, FAILED, etc.) */
    agentRunStatus: string | null;
    /** Temporal workflow run ID (first_workflow_run_id from AgentRun) */
    workflowRunId: string | null;
    /** Server-side file processing status updates (from SYSTEM messages) */
    serverFileUpdates: Map<string, ConversationFile>;
}

function withDeliveryStatus(
    message: AgentMessage,
    status: NonNullable<Common.AgentMessageDetails['_deliveryStatus']>,
): AgentMessage {
    return {
        ...message,
        details: {
            ...(message.details ?? {}),
            _deliveryStatus: status,
        },
    };
}

function getClientMessageId(message: AgentMessage): string | undefined {
    const details = message.details;
    const messageId = details?._messageId;
    if (typeof messageId === 'string' && messageId) return messageId;

    const ack = details?.ack;
    return typeof ack === 'string' && ack ? ack : undefined;
}

function getStringDetail(details: Common.AgentMessageDetails | undefined, key: string): string | undefined {
    const value = details?.[key];
    return typeof value === 'string' && value ? value : undefined;
}

function getErrorStatus(error: unknown): number | undefined {
    if (!error || typeof error !== 'object' || !('status' in error)) return undefined;
    return typeof error.status === 'number' ? error.status : undefined;
}

function isWorkflowRunScopedStreamingId(details: Common.AgentMessageDetails | undefined): boolean {
    return details?.streaming_id_scope === 'workflow_run';
}

function isTimelineStateMessage(message: AgentMessage): boolean {
    return [
        AgentMessageType.COMPLETE,
        AgentMessageType.IDLE,
        AgentMessageType.TERMINATED,
        AgentMessageType.REQUEST_INPUT,
    ].includes(message.type);
}

function shouldStoreTimelineMessage(message: AgentMessage): boolean {
    if (message.type === AgentMessageType.STREAMING_CHUNK) return false;

    // Structured resource events must survive replay even if a producer accidentally
    // omits the human-readable display message.
    if (message.type === AgentMessageType.UPDATE && typeof message.details?.event_class === 'string') return true;

    if (message.type === AgentMessageType.SYSTEM) {
        const details = message.details as FileProcessingDetails | undefined;
        if (details?.system_type === 'file_processing' && details.files) return false;
    }

    return Boolean(message.message) || isTimelineStateMessage(message) || getResourcesFromMessage(message).length > 0;
}

function summarizeMessage(message: AgentMessage | undefined): Record<string, unknown> | undefined {
    if (!message) return undefined;
    return {
        type: message.type,
        timestamp: message.timestamp,
        workstream_id: message.workstream_id,
        text:
            typeof message.message === 'string' ? message.message.slice(0, 80) : message.message ? '[non-string]' : '',
        display_role: message.details?.display_role,
        source: message.details?.source,
    };
}

/**
 * Whether the timeline already holds this message, by the identity readers share (`agentMessageIdentity`): `seq` and
 * timestamp, or for a message without a `seq` its timestamp, type, workstream and text. Two different messages stored
 * in the same millisecond are both kept.
 */
function isInTimeline(prev: AgentMessage[], message: AgentMessage): boolean {
    const identity = agentMessageIdentity(message);
    if (identity === undefined) return false;
    return prev.some((m) => agentMessageIdentity(m) === identity);
}

/**
 * Whether a file-processing snapshot is at least as new as the one applied: an older one, stored late and delivered by
 * the resume overlap, must not roll the file state back. Equal timestamps keep last-wins, ordered by `seq` when both
 * have one.
 */
function isNewerSnapshot(message: AgentMessage, applied: AgentMessage | undefined): boolean {
    if (!applied) return true;
    const timestamp = message.timestamp ?? Number.NEGATIVE_INFINITY;
    const appliedTimestamp = applied.timestamp ?? Number.NEGATIVE_INFINITY;
    if (timestamp !== appliedTimestamp) return timestamp > appliedTimestamp;
    return message.seq === undefined || applied.seq === undefined || message.seq >= applied.seq;
}

/** Past this size the record of delivered messages forgets those older than the resume overlap. */
const DELIVERED_PRUNE_THRESHOLD = 1000;

/**
 * Inserts a batch, such as a history read, in one copy of the timeline, with the identities of what it holds indexed
 * once: a long run's history is tens of thousands of messages.
 */
function insertTimelineMessages(prev: AgentMessage[], messages: AgentMessage[]): AgentMessage[] {
    const known = new Set<string>();
    for (const message of prev) {
        const identity = agentMessageIdentity(message);
        if (identity !== undefined) known.add(identity);
    }
    let next = prev;
    for (const message of messages) {
        const identity = agentMessageIdentity(message);
        if (identity !== undefined && known.has(identity)) continue;
        if (next === prev) next = [...prev];
        next = insertTimelineMessageInto(next, message);
        if (identity !== undefined) known.add(identity);
    }
    return next;
}

function insertTimelineMessage(prev: AgentMessage[], message: AgentMessage): AgentMessage[] {
    if (isInTimeline(prev, message)) {
        return prev;
    }
    return insertTimelineMessageInto([...prev], message);
}

/** Inserts a message the timeline does not hold into `next`, which it may modify, and returns the timeline. */
function insertTimelineMessageInto(timeline: AgentMessage[], message: AgentMessage): AgentMessage[] {
    // For acked server messages, replace the matching optimistic version.
    if (
        !message.details?._optimistic &&
        (message.type === AgentMessageType.QUESTION || isUserStoppedMessage(message))
    ) {
        const ack = typeof message.details?.ack === 'string' ? message.details.ack : undefined;
        const consumedMessage = ack ? withDeliveryStatus(message, 'consumed') : message;

        if (ack) {
            const next = timeline.filter(
                (m) =>
                    !(
                        (m.type === message.type || isUserStoppedMessage(m)) &&
                        m.details?._optimistic &&
                        getClientMessageId(m) === ack
                    ),
            );
            insertMessageInTimeline(next, consumedMessage);
            return next;
        }

        if (message.type === AgentMessageType.QUESTION) {
            // Legacy fallback for older workflow echoes that predate `details.ack`.
            const matchingOptimistic = timeline.filter(
                (m) =>
                    m.type === AgentMessageType.QUESTION &&
                    m.details?._optimistic &&
                    m.message === message.message &&
                    (m.workstream_id ?? 'main') === (message.workstream_id ?? 'main'),
            );
            if (matchingOptimistic.length === 1) {
                const next = timeline.filter((m) => m !== matchingOptimistic[0]);
                insertMessageInTimeline(next, message);
                return next;
            }
        }
    }

    insertMessageInTimeline(timeline, message);
    return timeline;
}

function getStreamingChunkKey(message: AgentMessage): string | undefined {
    const details = message.details;
    const streamingId = getStringDetail(details, 'streaming_id');
    const activityId = getStringDetail(details, 'activity_id');

    if (streamingId && isWorkflowRunScopedStreamingId(details)) return streamingId;

    // Backward compatibility: older compact chunks used workstream_id as
    // streaming_id, so activity_id is the more specific key when present.
    return activityId ?? streamingId;
}

function getStreamingReplacementKeys(message: AgentMessage): string[] {
    const details = message.details;
    const streamingId = getStringDetail(details, 'streaming_id');
    const activityId = getStringDetail(details, 'activity_id');
    const keys: string[] = [];

    if (streamingId && isWorkflowRunScopedStreamingId(details)) {
        keys.push(streamingId);
    }
    if (activityId) {
        keys.push(activityId);
    }

    return [...new Set(keys)];
}

/**
 * Hook that manages the SSE message stream for an agent conversation.
 *
 * Encapsulates:
 * - `client.store.workflows.streamMessages()` call and cleanup
 * - STREAMING_CHUNK accumulation with RAF-batched flushing
 * - Streaming→persisted message dedup (activity_id matching on THOUGHT/ANSWER arrival)
 * - COMPLETE/IDLE streaming flush
 * - Timestamp-based message dedup and optimistic QUESTION replacement
 * - `isCompleted` derived state
 * - State reset when `agentRunId` changes
 *
 * File-processing SYSTEM messages are passed through to the messages array
 * (Option A from the plan) so downstream hooks can react to them.
 */
export function useAgentStream(
    client: VertesiaClient,
    agentRunId: string,
    onMessage?: (message: AgentMessage) => void,
): UseAgentStreamResult {
    const [messages, setMessages] = useState<AgentMessage[]>([]);
    const [isCompleted, setIsCompleted] = useState(false);
    const [initialHistoryStatus, setInitialHistoryStatus] =
        useState<UseAgentStreamResult['initialHistoryStatus']>('loading');
    const [agentRunStatus, setAgentRunStatus] = useState<string | null>(null);
    const [workflowRunId, setWorkflowRunId] = useState<string | null>(null);
    const onMessageRef = useRef(onMessage);
    onMessageRef.current = onMessage;

    // Server-side file processing status updates
    const [serverFileUpdates, setServerFileUpdates] = useState<Map<string, ConversationFile>>(new Map());

    // Bumped to re-open the stream in place (same agentRunId) without resetting the timeline.
    const [streamNonce, setStreamNonce] = useState(0);
    const reconnect = useCallback(() => setStreamNonce((n) => n + 1), []);

    // Tracks the last agentRunId the stream effect ran for, so a reconnect (nonce bump)
    // can be distinguished from switching to a different conversation.
    const prevAgentRunIdRef = useRef<string | null>(null);

    // The messages delivered within the resume overlap. The client reads that minute again when it resumes, so a
    // message is a replay when it was delivered before, not when its timestamp is behind the cursor: a message stored
    // late with an older timestamp is new.
    const deliveredRef = useRef(new DeliveredAgentMessages());
    // The SDK's own record of what it delivered, kept across a reconnect of the same run so the new read starts the
    // resume overlap before the last delivered message and drops what it already delivered. It is the one resume
    // position of the run: the SDK moves it whether a message came live, from a poll, or from a history read. Separate from
    // `deliveredRef`: the SDK records a message before handing it over, which here would make every message a replay.
    const streamDeliveredRef = useRef(new DeliveredAgentMessages());
    // The stored chunks of the first history, which is not hydrated into streamed text: the live callback aggregates
    // each the first time the SDK hands it over, without forwarding it, as the history stays silent.
    const historyChunksRef = useRef(new Set<string>());
    // The file-processing snapshot last applied, so that an older one delivered late never rolls the file state back.
    const appliedFileSnapshotRef = useRef<AgentMessage | undefined>(undefined);

    // Streaming messages by streaming_id for real-time chunk aggregation
    const [streamingMessages, setStreamingMessages] = useState<Map<string, StreamingData>>(new Map());

    // RAF-batched streaming updates
    const pendingStreamingChunks = useRef<Map<string, StreamingData>>(new Map());
    const streamingFlushScheduled = useRef<{ mode: 'raf' | 'timeout'; id: number } | null>(null);

    // Debug: visual flash indicator for incoming chunks
    const [debugChunkFlash, setDebugChunkFlash] = useState(false);
    const debugFlashTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

    const cancelScheduledStreamingFlush = useCallback(() => {
        const scheduled = streamingFlushScheduled.current;
        if (!scheduled) return;

        if (scheduled.mode === 'raf') {
            cancelAnimationFrame(scheduled.id);
        } else {
            clearTimeout(scheduled.id);
        }
        streamingFlushScheduled.current = null;
    }, []);

    const flushStreamingChunks = useCallback(() => {
        if (pendingStreamingChunks.current.size > 0) {
            setStreamingMessages(new Map(pendingStreamingChunks.current));
            setDebugChunkFlash(true);
            if (debugFlashTimeout.current) clearTimeout(debugFlashTimeout.current);
            debugFlashTimeout.current = setTimeout(() => setDebugChunkFlash(false), 50);
        }
        streamingFlushScheduled.current = null;
    }, []);

    // Update isCompleted when messages change
    useEffect(() => {
        setIsCompleted(!isInProgress(messages));
    }, [messages]);

    useEffect(() => {
        debugAgentChat('stream state', {
            agentRunId,
            messageCount: messages.length,
            streamingCount: streamingMessages.size,
            initialHistoryStatus,
            isCompleted,
            lastDeliveredTs: deliveredRef.current.newest,
            first: summarizeMessage(messages[0]),
            last: summarizeMessage(messages[messages.length - 1]),
        });
    }, [agentRunId, initialHistoryStatus, isCompleted, messages, streamingMessages.size]);

    // Stream messages from the agent
    useEffect(() => {
        // A nonce bump reconnects the current conversation without clearing the timeline.
        void streamNonce;

        // Only reset state when switching to a different conversation. A reconnect
        // (nonce bump for the same agentRunId) keeps the existing timeline so newly
        // streamed messages append in place — re-delivered history is de-duped by
        // timestamp below.
        const isNewConversation = prevAgentRunIdRef.current !== agentRunId;
        prevAgentRunIdRef.current = agentRunId;

        if (isNewConversation) {
            setMessages([]);
            setInitialHistoryStatus('loading');
            setAgentRunStatus(null);
            setWorkflowRunId(null);
            setStreamingMessages(new Map());
            setServerFileUpdates(new Map());
            deliveredRef.current = new DeliveredAgentMessages();
            streamDeliveredRef.current = new DeliveredAgentMessages();
            historyChunksRef.current = new Set();
            appliedFileSnapshotRef.current = undefined;
        }
        const abortController = new AbortController();

        // Every read of one run shares the SDK's record, so a reconnect continues the previous read: it reads the resume
        // overlap before the last delivered message, so a message the new attempt stored just before it is not missed,
        // the SDK drops what was delivered, and it never reads before where the first read started, so a prior
        // attempt's terminal message cannot end the new stream. A new conversation fetches the full history.
        const since = undefined;
        const isContinuation = !isNewConversation;
        const resume = { delivered: streamDeliveredRef.current };
        debugAgentChat('stream start', {
            agentRunId,
            isNewConversation,
            since,
            streamNonce,
        });

        // Check agent run status
        client.agents
            .getInternals(agentRunId)
            .then((agentRun) => {
                if (!abortController.signal.aborted) {
                    debugAgentChat('internals loaded', {
                        agentRunId,
                        status: agentRun.status,
                        first_workflow_run_id: agentRun.first_workflow_run_id,
                    });
                    setAgentRunStatus(agentRun.status?.toUpperCase() ?? null);
                    setWorkflowRunId(agentRun.first_workflow_run_id ?? null);
                }
            })
            .catch((error) => {
                if (!abortController.signal.aborted) {
                    const status = getErrorStatus(error);
                    if (status === 404) {
                        // The run can briefly trail the live stream during startup; the stream remains authoritative.
                        debugAgentChat('agent run internals not available yet', { agentRunId, status });
                    } else {
                        Env.logger.warn('Failed to check agent run status; continuing with the message stream', {
                            vertesia: { agent_run_id: agentRunId, status, error },
                        });
                    }
                }
            });

        client.agents
            .streamMessages(
                agentRunId,
                (message) => {
                    if (abortController.signal.aborted) return;
                    // Completed and idle runs replay their archived history through the live
                    // stream. Track replay status once, before the cursor advances below —
                    // every replay-sensitive consumer in this callback must use it.
                    // A stored message delivered before (by the history, or the overlap a resume reads again) is a
                    // replay; one older than the overlap was delivered before the record forgot it. A chunk the server
                    // never stored has no identity, and its timestamp is this browser's clock: it is always new.
                    const identity = agentMessageIdentity(message);
                    const isStored = identity !== undefined;
                    const isHistoryChunk = isStored && historyChunksRef.current.delete(identity);
                    // Delivered before, so already in the timeline: the history's hydration or an earlier callback
                    // inserted it.
                    const wasDelivered = isStored && !deliveredRef.current.isNew(message);
                    const isReplay =
                        wasDelivered ||
                        (isStored &&
                            message.timestamp <= deliveredRef.current.newest - AGENT_MESSAGE_RESUME_OVERLAP_MS);
                    if (deliveredRef.current.size > DELIVERED_PRUNE_THRESHOLD) {
                        deliveredRef.current.pruneOutsideOverlap();
                    }
                    // Only forward genuinely new deliveries so onMessage consumers
                    // never treat replayed events as fresh ones.
                    if (!isReplay && !isHistoryChunk) {
                        onMessageRef.current?.(message);
                    }

                    debugAgentChat('stream message', {
                        agentRunId,
                        type: message.type,
                        timestamp: message.timestamp,
                        workstream_id: message.workstream_id,
                        hasMessage: Boolean(message.message),
                        display_role: message.details?.display_role,
                        source: message.details?.source,
                    });

                    // Handle streaming chunks separately for real-time aggregation
                    // PERFORMANCE: Batch updates using RAF instead of immediate state updates
                    if (message.type === AgentMessageType.STREAMING_CHUNK) {
                        // A stored chunk read again by a resume is already in the streamed text. One of the first
                        // history was never aggregated, however old it is.
                        if (isReplay && !isHistoryChunk) return;
                        const details = message.details as Common.StreamingChunkDetails;
                        const streamKey = getStreamingChunkKey(message);
                        if (!streamKey) return;

                        // Accumulate chunks in the ref (no state update yet)
                        const current = pendingStreamingChunks.current.get(streamKey) || {
                            text: '',
                            workstreamId: message.workstream_id,
                            startTimestamp: Date.now(),
                            activityId: details?.activity_id,
                            streamingId: details?.streaming_id,
                        };
                        const newText = current.text + (message.message || '');

                        pendingStreamingChunks.current.set(streamKey, {
                            text: newText,
                            workstreamId: message.workstream_id,
                            isComplete: details.is_final,
                            startTimestamp: current.startTimestamp,
                            activityId: details?.activity_id,
                            streamingId: details?.streaming_id,
                        });

                        // Schedule a flush if not already scheduled (~60 updates/sec max)
                        if (streamingFlushScheduled.current === null) {
                            if (document.hidden) {
                                streamingFlushScheduled.current = {
                                    mode: 'timeout',
                                    id: window.setTimeout(flushStreamingChunks, 16),
                                };
                            } else {
                                streamingFlushScheduled.current = {
                                    mode: 'raf',
                                    id: requestAnimationFrame(flushStreamingChunks),
                                };
                            }
                        }
                        return;
                    }

                    // Handle file processing SYSTEM messages — update serverFileUpdates
                    // for downstream useFileProcessing hook, don't add to messages array
                    if (message.type === AgentMessageType.SYSTEM) {
                        const details = message.details as FileProcessingDetails | undefined;
                        if (details?.system_type === 'file_processing' && details.files) {
                            // Replayed snapshots list every file ever uploaded to the run as
                            // READY; applying them on reconnect would rehydrate historical
                            // uploads as staged composer chips. Only genuinely new updates
                            // may touch the file state.
                            if (!isReplay && isNewerSnapshot(message, appliedFileSnapshotRef.current)) {
                                appliedFileSnapshotRef.current = message;
                                setServerFileUpdates(new Map(details.files.map((file) => [file.id, file])));
                            }
                            return;
                        }
                        // Other SYSTEM messages fall through to normal handling
                    }

                    // When THOUGHT or ANSWER arrives, remove matching live streaming content.
                    if (message.type === AgentMessageType.THOUGHT || message.type === AgentMessageType.ANSWER) {
                        const replacementKeys = getStreamingReplacementKeys(message);
                        if (replacementKeys.length > 0) {
                            for (const key of replacementKeys) {
                                pendingStreamingChunks.current.delete(key);
                            }
                            setStreamingMessages((prev) => {
                                const next = new Map(prev);
                                let changed = false;
                                for (const key of replacementKeys) {
                                    changed = next.delete(key) || changed;
                                }
                                return changed ? next : prev;
                            });
                        }
                    }

                    // On COMPLETE or IDLE, flush any pending chunks
                    if (message.type === AgentMessageType.COMPLETE || message.type === AgentMessageType.IDLE) {
                        if (pendingStreamingChunks.current.size > 0) {
                            flushStreamingChunks();
                        }
                    }

                    // A history of tens of thousands of messages is replayed through this callback after its hydration:
                    // what was delivered before skips the timeline scan.
                    if (!wasDelivered && shouldStoreTimelineMessage(message)) {
                        setMessages((prev) => insertTimelineMessage(prev, message));
                    }
                },
                since,
                abortController.signal,
                {
                    // Interactive conversations remain RUNNING at IDLE and must keep the
                    // subscription open so follow-up turns arrive on the same stream.
                    closeOnIdle: false,
                    resume,
                    onHistoryLoaded: (historical) => {
                        if (abortController.signal.aborted) return;
                        const timelineMessages = historical.filter(shouldStoreTimelineMessage);
                        let latestFileSnapshot: { details: FileProcessingDetails; message: AgentMessage } | undefined;
                        // Advance the watermark synchronously before React processes the
                        // history state update. Some completed streams replay history via
                        // the live callback immediately after onHistoryLoaded returns.
                        // Must cover every historical message, not just the timeline subset:
                        // file_processing snapshots are excluded from timelineMessages, so
                        // scanning only that subset would leave the cursor behind them and
                        // the replay guard would never fire for a file-only history.
                        //
                        // A continuation is not hydration: the SDK hands over only what this run has not delivered, such
                        // as a message recovered in the overlap, and that must reach onMessage, so it is not marked here.
                        for (const message of historical) {
                            // A streaming chunk is not hydrated: the live callback aggregates it, so it is not marked.
                            if (!isContinuation && message.type === AgentMessageType.STREAMING_CHUNK) {
                                const chunkIdentity = agentMessageIdentity(message);
                                if (chunkIdentity !== undefined) historyChunksRef.current.add(chunkIdentity);
                            } else if (!isContinuation) {
                                deliveredRef.current.isNew(message);
                            }
                            if (message.type === AgentMessageType.SYSTEM) {
                                const details = message.details as FileProcessingDetails | undefined;
                                if (details?.system_type === 'file_processing' && details.files) {
                                    // GET /updates is returned unsorted, so select the newest
                                    // snapshot instead of trusting arrival order.
                                    if (!latestFileSnapshot || isNewerSnapshot(message, latestFileSnapshot.message)) {
                                        latestFileSnapshot = { details, message };
                                    }
                                }
                            }
                        }
                        // Hydrate the latest archived inventory once so an unconsumed staged file
                        // remains visible after reload. Subsequent live-callback replay is ignored
                        // by isReplay above, while useFileProcessing filters consumed/delivered files.
                        if (
                            latestFileSnapshot &&
                            isNewerSnapshot(latestFileSnapshot.message, appliedFileSnapshotRef.current)
                        ) {
                            appliedFileSnapshotRef.current = latestFileSnapshot.message;
                            const { files } = latestFileSnapshot.details;
                            setServerFileUpdates(new Map(files.map((file) => [file.id, file])));
                        }
                        debugAgentChat('history loaded', {
                            agentRunId,
                            count: historical.length,
                            timelineCount: timelineMessages.length,
                            since,
                            first: summarizeMessage(historical[0]),
                            last: summarizeMessage(historical[historical.length - 1]),
                        });
                        setInitialHistoryStatus(historical.length > 0 ? 'has_messages' : 'empty');
                        if (timelineMessages.length > 0) {
                            setMessages((prev) => insertTimelineMessages(prev, timelineMessages));
                        }
                    },
                    onHistoryError: (error) => {
                        if (abortController.signal.aborted) return;
                        debugAgentChat('history error', {
                            agentRunId,
                            error: error instanceof Error ? error.message : String(error),
                        });
                        setInitialHistoryStatus('error');
                    },
                },
            )
            .then(() => {
                // The stream resolves when the run reaches a terminal state. The status was
                // fetched once at effect start and may still read RUNNING, so re-fetch the
                // authoritative status now — otherwise a run that FAILS while the panel is
                // open never surfaces the failed UI until the conversation is remounted.
                if (abortController.signal.aborted) return undefined;
                debugAgentChat('stream resolved', { agentRunId });
                return client.agents
                    .getInternals(agentRunId)
                    .then((agentRun) => {
                        if (!abortController.signal.aborted) {
                            debugAgentChat('internals refreshed after stream end', {
                                agentRunId,
                                status: agentRun.status,
                            });
                            setAgentRunStatus(agentRun.status?.toUpperCase() ?? null);
                        }
                    })
                    .catch((error) => {
                        if (!abortController.signal.aborted) {
                            console.error('Failed to refresh agent run status on stream end:', error);
                        }
                    });
            })
            .catch((error) => {
                if (!abortController.signal.aborted) {
                    debugAgentChat('stream failed', {
                        agentRunId,
                        error: error instanceof Error ? error.message : String(error),
                    });
                    console.error('Failed to stream agent messages:', error);
                }
            });

        return () => {
            debugAgentChat('stream cleanup', { agentRunId, streamNonce });
            abortController.abort();
            // Note: messages are intentionally NOT cleared here. Switching conversations
            // resets them at effect start (isNewConversation); a reconnect must preserve
            // the timeline so the UI doesn't flash/reload.
            cancelScheduledStreamingFlush();
            pendingStreamingChunks.current.clear();
            if (debugFlashTimeout.current) {
                clearTimeout(debugFlashTimeout.current);
                debugFlashTimeout.current = null;
            }
        };
    }, [agentRunId, streamNonce, client.agents, flushStreamingChunks, cancelScheduledStreamingFlush]);

    // Flush pending streaming chunks when tab becomes visible.
    useEffect(() => {
        const handleVisibilityChange = () => {
            if (!document.hidden && pendingStreamingChunks.current.size > 0) {
                cancelScheduledStreamingFlush();
                flushStreamingChunks();
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [flushStreamingChunks, cancelScheduledStreamingFlush]);

    // Add an optimistic message to the timeline
    const addOptimisticMessage = useCallback((msg: AgentMessage) => {
        setMessages((prev) => {
            const newMessages = [...prev, msg];
            newMessages.sort((a, b) => {
                const timeA = typeof a.timestamp === 'number' ? a.timestamp : new Date(a.timestamp).getTime();
                const timeB = typeof b.timestamp === 'number' ? b.timestamp : new Date(b.timestamp).getTime();
                return timeA - timeB;
            });
            return newMessages;
        });
    }, []);

    const updateOptimisticMessageStatus = useCallback(
        (messageId: string, status: NonNullable<Common.AgentMessageDetails['_deliveryStatus']>) => {
            setMessages((prev) =>
                prev.map((message) => {
                    if (message.details?._optimistic && getClientMessageId(message) === messageId) {
                        return withDeliveryStatus(message, status);
                    }
                    return message;
                }),
            );
        },
        [],
    );

    // Remove optimistic messages matching a predicate
    const removeOptimisticMessages = useCallback((predicate: (msg: AgentMessage) => boolean) => {
        setMessages((prev) => prev.filter((m) => !predicate(m)));
    }, []);

    return {
        messages,
        streamingMessages,
        isCompleted,
        initialHistoryStatus,
        debugChunkFlash,
        addOptimisticMessage,
        updateOptimisticMessageStatus,
        removeOptimisticMessages,
        reconnect,
        agentRunStatus,
        workflowRunId,
        serverFileUpdates,
    };
}
