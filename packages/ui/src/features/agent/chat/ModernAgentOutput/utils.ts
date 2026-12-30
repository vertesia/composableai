import type { VertesiaClient } from '@vertesia/client';
import { type AgentMessage, AgentMessageType, isRunBudgetUsageUpdate } from '@vertesia/common';
import type { useUITranslation } from '@vertesia/ui/i18n';
import dayjs from '../../../../core/utils/dayjs.js';
import { getWorkstreamActivityDetails, getWorkstreamLaunchDetails } from '../workstreams.js';
import { withoutCitationMarkers } from './citationMarkers.js';

export function formatDuration(seconds: number, t: ReturnType<typeof useUITranslation>['t']): string {
    if (seconds < 60) return t('agent.durationSeconds', { seconds });

    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return remainingSeconds > 0
        ? t('agent.durationMinutesSeconds', { minutes, seconds: remainingSeconds })
        : t('agent.durationMinutes', { minutes });
}

function getAgentChatDebugParam(hash: string): string | null {
    const queryStart = hash.indexOf('?');
    if (queryStart === -1) return null;
    return new URLSearchParams(hash.slice(queryStart + 1)).get('agentChatDebug');
}

export function isAgentChatDebugEnabled(): boolean {
    if (typeof window === 'undefined') return false;

    const searchValue = new URLSearchParams(window.location.search).get('agentChatDebug');
    const hashValue = getAgentChatDebugParam(window.location.hash);
    const urlValue = searchValue ?? hashValue;
    if (urlValue !== null) {
        return urlValue === '1' || urlValue === 'true';
    }

    try {
        const stored = window.localStorage.getItem('agentChatDebug');
        return stored === '1' || stored === 'true';
    } catch {
        return false;
    }
}

export function debugAgentChat(label: string, details?: Record<string, unknown>) {
    if (!isAgentChatDebugEnabled()) return;
    console.debug(`[agent-chat] ${label}`, details ?? {});
}

export function insertMessageInTimeline(arr: AgentMessage[], m: AgentMessage) {
    const t = typeof m.timestamp === 'number' ? m.timestamp : new Date(m.timestamp).getTime();
    const idx = arr.findIndex((a) => {
        const at = typeof a.timestamp === 'number' ? a.timestamp : new Date(a.timestamp).getTime();
        // Messages stored in the same millisecond keep their stored order (`seq`), whatever order they arrive in.
        if (at === t && a.seq !== undefined && m.seq !== undefined) return a.seq > m.seq;
        return at > t;
    });
    if (idx === -1) arr.push(m);
    else arr.splice(idx, 0, m);
}

/**
 * Check if a conversation is still in progress
 * This function checks the main workstream status to determine if the conversation is complete
 * For multi-workstream scenarios, we keep streaming until the main workstream is complete
 */

export const DONE_STATES = [
    AgentMessageType.COMPLETE,
    AgentMessageType.IDLE,
    AgentMessageType.REQUEST_INPUT,
    AgentMessageType.TERMINATED,
];

/**
 * Passive artifact working-copy saves (e.g. the user autosaving their edits in the collaborative
 * editor) arrive as UPDATE messages with an `artifact_updated` event class. They are not agent
 * activity: they must not flip the conversation back to "Working" and must not render as tool-call
 * cards in the timeline.
 */
export function isPassiveArtifactUpdate(message: AgentMessage): boolean {
    return (
        message.type === AgentMessageType.UPDATE &&
        (message.details as { event_class?: string } | undefined)?.event_class === 'artifact_updated'
    );
}

export function isInProgress(messages: AgentMessage[]) {
    if (!messages.length) return true;

    const isTerminalOptimisticFailure = (message: AgentMessage) =>
        message.details?._optimistic &&
        message.details?._deliveryStatus === 'failed' &&
        DONE_STATES.includes(message.type);

    const progressMessages = messages.filter(
        (m) => !isTerminalOptimisticFailure(m) && !isPassiveArtifactUpdate(m) && !isRunBudgetUsageUpdate(m),
    );

    // Only the main workstream determines whether the conversation is in progress.
    // Child workstream COMPLETE/IDLE messages must not flip this flag.
    const mainMessages = progressMessages.filter((m) => getWorkstreamId(m) === 'main');

    // If there are no main workstream messages yet, check if there's exactly one
    // workstream — treat it as main (handles single-workstream conversations).
    if (mainMessages.length === 0) {
        const lastMessage = progressMessages[progressMessages.length - 1];
        if (!lastMessage) return true;
        return !DONE_STATES.includes(lastMessage.type);
    }

    const lastMainMessage = mainMessages[mainMessages.length - 1];
    return !DONE_STATES.includes(lastMainMessage.type);
}

export function isUserStoppedMessage(message: AgentMessage): boolean {
    if (message.type !== AgentMessageType.IDLE) return false;

    const statusReason = message.details?.status_reason;
    const displayRole = message.details?.display_role;
    if (statusReason === 'user_stopped' || displayRole === 'user_stopped') return true;

    return String(message.message ?? '')
        .trim()
        .toLowerCase()
        .startsWith('stopped.');
}

export const formatRelative = (ts: number | string) =>
    typeof ts === 'number' ? dayjs(ts).fromNow() : dayjs(new Date(ts)).fromNow();

export function getTimestampMs(timestamp: number | string): number {
    return typeof timestamp === 'number' ? timestamp : new Date(timestamp).getTime();
}

/**
 * Extract the workstream ID from a message
 * @param message The agent message to analyze
 * @returns The workstream ID (defaults to 'main' if none found)
 */
export function getWorkstreamId(message: AgentMessage): string {
    // Only use the direct workstream_id property on the message
    if (message.workstream_id) {
        return message.workstream_id;
    }

    // Default to 'main' workstream
    return 'main';
}

function getDetailsRecord(message: AgentMessage): Record<string, unknown> {
    const details = message.details;
    if (!details || typeof details !== 'object' || Array.isArray(details)) return {};
    return details as Record<string, unknown>;
}

export function isMainChatTimelineMessage(message: AgentMessage): boolean {
    if (getWorkstreamId(message) === 'main') return true;

    if (getWorkstreamLaunchDetails(message) || getWorkstreamActivityDetails(message)) return true;

    const details = getDetailsRecord(message);
    const hasChildWorkflow =
        typeof details.child_workflow_id === 'string' || typeof details.child_workflow_run_id === 'string';
    const hasTool = typeof details.tool === 'string' || typeof details.tool_run_id === 'string';
    const isLegacyPreLaunchFailure =
        details.event_class === 'activity' &&
        (message.type === AgentMessageType.ERROR || message.type === AgentMessageType.WARNING) &&
        !hasChildWorkflow &&
        !hasTool;

    return isLegacyPreLaunchFailure;
}

export function filterMessagesForActiveWorkstream(messages: AgentMessage[], activeWorkstream: string): AgentMessage[] {
    if (activeWorkstream === 'all') {
        return messages.filter(isMainChatTimelineMessage);
    }

    return messages.filter((message) => {
        const workstreamStartDetails = getWorkstreamLaunchDetails(message) ?? getWorkstreamActivityDetails(message);
        if (workstreamStartDetails?.workstreamId === activeWorkstream) return false;
        return getWorkstreamId(message) === activeWorkstream;
    });
}

export function isSummaryVisibleToolActivity(message: AgentMessage): boolean {
    if (!isToolActivityMessage(message)) return false;

    const status = getToolStatus(message);
    return status === 'running' || status === 'error' || status === 'warning';
}

/**
 * Returns the message buckets used by the sliding conversation view.
 * Generic thinking should only appear when it is still the newest relevant activity.
 */
export function getSlidingViewMessageBuckets(
    messages: AgentMessage[],
    isCompleted: boolean,
    hasStreaming: boolean,
): { importantMessages: AgentMessage[]; recentThinking: AgentMessage[] } {
    const isPrimarySummaryMessage = (msg: AgentMessage): boolean =>
        msg.type === AgentMessageType.ANSWER ||
        msg.type === AgentMessageType.QUESTION ||
        msg.type === AgentMessageType.REQUEST_INPUT ||
        msg.type === AgentMessageType.TERMINATED ||
        msg.type === AgentMessageType.ERROR ||
        msg.type === AgentMessageType.WARNING ||
        (msg.type === AgentMessageType.THOUGHT && !!msg.details?.streamed);

    const latestUserQuestionTimestamp = messages.reduce((max, msg) => {
        if (msg.type !== AgentMessageType.QUESTION) return max;
        return Math.max(max, getTimestampMs(msg.timestamp));
    }, -Infinity);

    const latestPrimarySummaryTimestamp = messages.reduce((max, msg) => {
        if (!isPrimarySummaryMessage(msg)) return max;
        return Math.max(max, getTimestampMs(msg.timestamp));
    }, -Infinity);

    const latestPrimarySummaryIndex = messages.reduce((latestIndex, msg, index) => {
        if (!isPrimarySummaryMessage(msg)) return latestIndex;
        return index;
    }, -1);

    const importantMessages = messages.filter((msg, index) => {
        if (isPrimarySummaryMessage(msg)) return true;
        if (!isSummaryVisibleToolActivity(msg)) return false;

        const status = getToolStatus(msg);
        if (status === 'error' || status === 'warning') return true;

        const timestamp = getTimestampMs(msg.timestamp);
        return (
            (latestPrimarySummaryIndex < 0 || index > latestPrimarySummaryIndex) &&
            (!Number.isFinite(latestPrimarySummaryTimestamp) || timestamp >= latestPrimarySummaryTimestamp)
        );
    });

    const latestImportantTimestamp = importantMessages.reduce((max, msg) => {
        return Math.max(max, getTimestampMs(msg.timestamp));
    }, -Infinity);

    const recentThinking =
        !isCompleted && !hasStreaming
            ? messages
                  .filter(
                      (msg) =>
                          msg.type === AgentMessageType.UPDATE ||
                          msg.type === AgentMessageType.PLAN ||
                          (msg.type === AgentMessageType.THOUGHT &&
                              !msg.details?.tool &&
                              !msg.details?.tools &&
                              !msg.details?.streamed &&
                              msg.details?.display_role !== 'tool_preamble'),
                  )
                  .filter((msg) => {
                      const timestamp = getTimestampMs(msg.timestamp);

                      if (Number.isFinite(latestUserQuestionTimestamp) && timestamp < latestUserQuestionTimestamp) {
                          return false;
                      }

                      if (Number.isFinite(latestImportantTimestamp) && timestamp < latestImportantTimestamp) {
                          return false;
                      }

                      return true;
                  })
            : [];

    return { importantMessages, recentThinking };
}

/**
 * Get a map of workstream IDs to their completion status
 * @param messages List of agent messages
 * @returns Map of workstream IDs to completion status ('pending', 'in_progress', or 'completed')
 */
export function getWorkstreamStatusMap(messages: AgentMessage[]): Map<string, 'pending' | 'in_progress' | 'completed'> {
    const workstreamMessages = new Map<string, AgentMessage[]>();
    const statusMap = new Map<string, 'pending' | 'in_progress' | 'completed'>();

    // Group messages by workstream
    messages.forEach((message) => {
        const workstreamId = getWorkstreamId(message);
        if (!workstreamMessages.has(workstreamId)) {
            workstreamMessages.set(workstreamId, []);
            // Initialize all workstreams as pending
            statusMap.set(workstreamId, 'pending');
        }
        const wsMessages = workstreamMessages.get(workstreamId);
        wsMessages?.push(message);
    });

    // Determine status based on last message type
    for (const [workstreamId, msgs] of workstreamMessages.entries()) {
        if (msgs.length > 0) {
            // Mark as in_progress by default if there are any messages
            statusMap.set(workstreamId, 'in_progress');

            // Check if completed based on last message or any COMPLETE message
            const lastMessage = msgs[msgs.length - 1];

            // Check for any COMPLETE message in this workstream
            const hasCompleteMessage = msgs.some(
                (msg) =>
                    msg.type === AgentMessageType.COMPLETE &&
                    (msg.workstream_id === workstreamId || (!msg.workstream_id && workstreamId === 'main')),
            );

            if (hasCompleteMessage || DONE_STATES.includes(lastMessage.type)) {
                statusMap.set(workstreamId, 'completed');
            } else {
                statusMap.set(workstreamId, 'in_progress');
            }
        }
    }

    return statusMap;
}

// Helper function to get conversation URL - used by other components
export async function getConversationUrl(vertesia: VertesiaClient, agentRunId: string): Promise<string> {
    return vertesia.agents.getArtifactUrl(agentRunId, 'conversation.json').then((r) => r.url);
}

/**
 * Represents a group of messages for display purposes
 * Either a single message or a group of consecutive tool calls
 */
export type MessageGroup =
    | { type: 'single'; message: AgentMessage }
    | { type: 'tool_group'; messages: AgentMessage[]; firstTimestamp: number | string };

/**
 * Streaming message data structure
 */
export interface StreamingData {
    /** What the model wrote for the user. Without typed chunks, its reasoning is mixed in. */
    text: string;
    /** The model's reasoning, when the server separates it from the text. */
    reasoning?: string;
    /** The server types its chunks: `text` never holds reasoning. */
    isTyped?: boolean;
    workstreamId?: string;
    isComplete?: boolean;
    startTimestamp: number;
    activityId?: string;
    streamingId?: string;
}

/**
 * Match live stream ownership to the persisted-message timeline filter. The `all` conversation
 * view is the main-agent timeline (plus workstream lifecycle markers), not a merged transcript of
 * every child workstream.
 */
export function isStreamingDataVisibleInWorkstream(streaming: StreamingData, activeWorkstream?: string): boolean {
    if (!activeWorkstream) return true;

    const streamWorkstream = streaming.workstreamId || 'main';
    return activeWorkstream === 'all' ? streamWorkstream === 'main' : activeWorkstream === streamWorkstream;
}

function normalizeComparableText(text: unknown): string | undefined {
    if (typeof text !== 'string') return undefined;
    // Citation markers are left out: the finaliser rewrites them, and the text is the same answer either way.
    const normalized = withoutCitationMarkers(text.replace(/\r\n/g, '\n')).trim();
    return normalized || undefined;
}

function getMessageComparableText(message: AgentMessage): string | undefined {
    return normalizeComparableText(message.message);
}

/** Whether a stored message holds the reasoning of the model, which is never part of its answer. */
export function isReasoningMessage(message: AgentMessage): boolean {
    return message.type === AgentMessageType.THOUGHT && message.details?.display_role === 'reasoning';
}

/** `streaming_id` of the stream a stored or live reasoning message was shown in. */
export function getReasoningStreamingId(message: AgentMessage): string | undefined {
    return message.details?.reasoning_streaming_id ?? message.details?.streaming_id;
}

export function isStreamReplacedByMessage(streaming: StreamingData, messages: AgentMessage[]): boolean {
    const streamingText = normalizeComparableText(streaming.text);
    if (!streamingText) return false;

    const streamWorkstreamId = streaming.workstreamId || 'main';

    return messages.some((message) => {
        const messageTimestamp = getTimestampMs(message.timestamp);
        if (messageTimestamp < streaming.startTimestamp) return false;
        if (getWorkstreamId(message) !== streamWorkstreamId) return false;
        if (streaming.isTyped && isReasoningMessage(message)) return false;

        const messageStreamingId =
            typeof message.details?.streaming_id === 'string' ? message.details.streaming_id : undefined;
        if (streaming.streamingId && messageStreamingId) {
            if (messageStreamingId !== streaming.streamingId) return false;
            if (message.details?.display_role === 'thinking') {
                return getMessageComparableText(message) === streamingText;
            }
            return !(isToolCallMessage(message) || message.details?.tool_status);
        }

        if (streaming.activityId && message.details?.activity_id === streaming.activityId) {
            if (message.details?.display_role === 'thinking') {
                return getMessageComparableText(message) === streamingText;
            }
            return !(isToolCallMessage(message) || message.details?.tool_status);
        }

        if (
            message.type !== AgentMessageType.THOUGHT &&
            message.type !== AgentMessageType.ANSWER &&
            message.type !== AgentMessageType.COMPLETE &&
            message.type !== AgentMessageType.IDLE
        ) {
            return false;
        }

        // Exact persisted prose is authoritative even when an older or alternate producer omitted
        // streaming correlation metadata. This comparison spans the whole timeline so intervening
        // tool/workstream activity cannot leave the completed preview rendered a second time.
        return getMessageComparableText(message) === streamingText;
    });
}

export function shouldCollapseAdjacentRenderedMessage(previous: AgentMessage, current: AgentMessage): boolean {
    if (getWorkstreamId(previous) !== getWorkstreamId(current)) return false;
    // An answer that repeats the reasoning is still the answer, and the reasoning is folded away.
    if (isReasoningMessage(previous) !== isReasoningMessage(current)) return false;

    const previousText = getMessageComparableText(previous);
    const currentText = getMessageComparableText(current);
    if (!previousText || previousText !== currentText) return false;

    const previousTimestamp = getTimestampMs(previous.timestamp);
    const currentTimestamp = getTimestampMs(current.timestamp);
    if (currentTimestamp - previousTimestamp > 10_000) return false;

    if (
        previous.type === AgentMessageType.ANSWER &&
        (current.type === AgentMessageType.COMPLETE || current.type === AgentMessageType.IDLE)
    ) {
        return true;
    }

    if (
        previous.type === AgentMessageType.THOUGHT &&
        (current.type === AgentMessageType.ANSWER ||
            current.type === AgentMessageType.COMPLETE ||
            current.type === AgentMessageType.IDLE) &&
        (previous.details?.streamed || current.details?.streamed)
    ) {
        return true;
    }

    if (
        previous.type === current.type &&
        (previous.details?.streamed || current.details?.streamed) &&
        (current.type === AgentMessageType.THOUGHT ||
            current.type === AgentMessageType.ANSWER ||
            current.type === AgentMessageType.COMPLETE ||
            current.type === AgentMessageType.IDLE)
    ) {
        return true;
    }

    return false;
}

/**
 * Tool execution status for display purposes
 */
export type ToolExecutionStatus = 'running' | 'completed' | 'error' | 'warning';

/**
 * Extended group type that includes streaming messages for interleaved rendering
 */
export type RenderableGroup =
    | { type: 'single'; message: AgentMessage }
    | {
          type: 'tool_group';
          messages: AgentMessage[];
          firstTimestamp: number;
          toolRunId?: string;
          toolStatus?: ToolExecutionStatus;
          preambleText?: string;
          preambleMessage?: AgentMessage;
      }
    | {
          type: 'streaming';
          streamingId: string;
          text: string;
          reasoning?: string;
          workstreamId?: string;
          startTimestamp: number;
          isComplete?: boolean;
      };

/**
 * Check if a message is a tool call (THOUGHT with tool details)
 */
export function isToolCallMessage(message: AgentMessage): boolean {
    return message.type === AgentMessageType.THOUGHT && !!message.details?.tool;
}

export function isToolPreambleMessage(message: AgentMessage): boolean {
    const details = message.details as { display_role?: string; tool?: string } | undefined;
    return (
        message.type === AgentMessageType.THOUGHT &&
        (details?.display_role === 'tool_preamble' || details?.tool === 'think')
    );
}

/**
 * Check if a message should be rendered as part of tool activity.
 * Includes concrete tool calls. Explicit tool preambles are turn prose and
 * render as standalone thought content.
 */
export function isToolActivityMessage(message: AgentMessage): boolean {
    if (isToolPreambleMessage(message)) return false;
    if (isToolCallMessage(message)) return true;
    if (message.type !== AgentMessageType.THOUGHT) return false;

    const details = message.details as { display_role?: string; tools?: unknown } | undefined;
    return Array.isArray(details?.tools) && details.tools.length > 0;
}

/**
 * Get the tool_run_id from a message's details, if present
 */
export function getToolRunId(message: AgentMessage): string | undefined {
    return message.details?.tool_run_id;
}

/**
 * Get the tool_iteration from a message's details, if present
 * This is used to group parallel tool calls from the same iteration
 */
export function getToolIteration(message: AgentMessage): number | undefined {
    return message.details?.tool_iteration;
}

/**
 * Get the tool execution status from a message's details
 */
export function getToolStatus(message: AgentMessage): ToolExecutionStatus | undefined {
    return message.details?.tool_status;
}

/**
 * Get the activity_group_id from message details, if present.
 * This groups all internal activity updates for one tool-execution cycle.
 */
export function getActivityGroupId(message: AgentMessage): string | undefined {
    const value = message.details?.activity_group_id;
    if (typeof value !== 'string' || value.trim() === '') return undefined;
    return value;
}

/**
 * Group consecutive tool call messages together for a cleaner display
 * Non-tool messages remain as single items
 *
 * @param messages Sorted array of messages
 * @returns Array of message groups
 */
export function groupConsecutiveToolCalls(messages: AgentMessage[]): MessageGroup[] {
    const groups: MessageGroup[] = [];
    let currentToolGroup: AgentMessage[] = [];

    const flushToolGroup = () => {
        if (currentToolGroup.length > 0) {
            if (currentToolGroup.length === 1 && !isToolPreambleMessage(currentToolGroup[0])) {
                // Single tool call - no need to group
                groups.push({ type: 'single', message: currentToolGroup[0] });
            } else {
                // Multiple consecutive tool calls - group them
                groups.push({
                    type: 'tool_group',
                    messages: currentToolGroup,
                    firstTimestamp: currentToolGroup[0].timestamp,
                });
            }
            currentToolGroup = [];
        }
    };

    for (const message of messages) {
        if (isToolActivityMessage(message)) {
            currentToolGroup.push(message);
        } else {
            // Flush any pending tool group before adding non-tool message
            flushToolGroup();
            groups.push({ type: 'single', message });
        }
    }

    // Flush any remaining tool group
    flushToolGroup();

    return groups;
}

/**
 * Group messages with streaming messages interleaved in chronological order
 * Messages with the same tool_iteration are grouped together (parallel tool calls)
 * Messages with the same tool_run_id are grouped together (same tool execution)
 * Messages without either fall back to consecutive grouping
 *
 * @param messages Sorted array of messages
 * @param streamingMessages Map of streaming messages by ID
 * @param activeWorkstream Optional workstream filter
 * @returns Array of renderable groups with streaming interleaved
 */
export function groupMessagesWithStreaming(
    messages: AgentMessage[],
    streamingMessages: Map<string, StreamingData>,
    activeWorkstream?: string,
): RenderableGroup[] {
    // First pass: collect messages by activity_group_id (core grouping signal)
    const activityGroups = new Map<
        string,
        {
            messages: AgentMessage[];
            firstTimestamp: number;
        }
    >();

    // First pass: collect messages by tool_iteration (for parallel tool calls in same iteration)
    const iterationGroups = new Map<
        number,
        {
            messages: AgentMessage[];
            firstTimestamp: number;
        }
    >();

    // Also collect messages by tool_run_id (for sub-messages within same tool)
    const toolRunGroups = new Map<
        string,
        {
            messages: AgentMessage[];
            firstTimestamp: number;
        }
    >();

    // Messages without tool_iteration or tool_run_id will be processed separately
    const standaloneMessages: AgentMessage[] = [];

    for (const message of messages) {
        const activityGroupId = getActivityGroupId(message);

        // Certain message types have dedicated renderers (AskUserWidget for
        // REQUEST_INPUT, BatchProgressPanel for BATCH_PROGRESS) and must stay
        // standalone so MessageItem / AllMessagesMixed can route them correctly.
        if (message.type === AgentMessageType.REQUEST_INPUT || message.type === AgentMessageType.BATCH_PROGRESS) {
            standaloneMessages.push(message);
        } else if (isToolPreambleMessage(message) || isReasoningMessage(message)) {
            standaloneMessages.push(message);
        } else if (activityGroupId) {
            if (!activityGroups.has(activityGroupId)) {
                activityGroups.set(activityGroupId, {
                    messages: [],
                    firstTimestamp: getTimestampMs(message.timestamp),
                });
            }
            activityGroups.get(activityGroupId)?.messages.push(message);
        } else if (isToolActivityMessage(message)) {
            const toolIteration = getToolIteration(message);
            const toolRunId = getToolRunId(message);

            if (toolIteration !== undefined) {
                // Group by tool_iteration - this groups parallel tool calls together
                if (!iterationGroups.has(toolIteration)) {
                    iterationGroups.set(toolIteration, {
                        messages: [],
                        firstTimestamp: getTimestampMs(message.timestamp),
                    });
                }
                iterationGroups.get(toolIteration)?.messages.push(message);
            } else if (toolRunId) {
                // Fallback: group by tool_run_id if no iteration
                if (!toolRunGroups.has(toolRunId)) {
                    toolRunGroups.set(toolRunId, {
                        messages: [],
                        firstTimestamp: getTimestampMs(message.timestamp),
                    });
                }
                toolRunGroups.get(toolRunId)?.messages.push(message);
            } else {
                // No tool_iteration or tool_run_id - will use consecutive grouping
                standaloneMessages.push(message);
            }
        } else {
            standaloneMessages.push(message);
        }
    }

    // Create unified list of items with timestamps
    type GroupedItem =
        | { kind: 'message'; message: AgentMessage; timestamp: number }
        | { kind: 'streaming'; streamingId: string; data: StreamingData; timestamp: number }
        | { kind: 'activity_group'; activityGroupId: string; messages: AgentMessage[]; timestamp: number }
        | { kind: 'iteration_group'; iteration: number; messages: AgentMessage[]; timestamp: number }
        | { kind: 'tool_run'; toolRunId: string; messages: AgentMessage[]; timestamp: number };

    const items: GroupedItem[] = [];

    // Add activity groups first (strongest grouping signal from core)
    activityGroups.forEach((group, activityGroupId) => {
        items.push({
            kind: 'activity_group',
            activityGroupId,
            messages: group.messages,
            timestamp: group.firstTimestamp,
        });
    });

    // Add iteration groups (parallel tool calls from same iteration)
    iterationGroups.forEach((group, iteration) => {
        items.push({
            kind: 'iteration_group',
            iteration,
            messages: group.messages,
            timestamp: group.firstTimestamp,
        });
    });

    // Add tool_run groups as single items
    toolRunGroups.forEach((group, toolRunId) => {
        items.push({
            kind: 'tool_run',
            toolRunId,
            messages: group.messages,
            timestamp: group.firstTimestamp,
        });
    });

    // Add standalone messages
    for (const message of standaloneMessages) {
        items.push({
            kind: 'message',
            message,
            timestamp: getTimestampMs(message.timestamp),
        });
    }

    // Add streaming messages (filter by workstream if specified)
    streamingMessages.forEach((data, streamingId) => {
        // Skip empty streaming messages
        if (!data.text && !data.reasoning) return;
        if (isStreamReplacedByMessage(data, messages)) return;

        if (!isStreamingDataVisibleInWorkstream(data, activeWorkstream)) return;

        items.push({
            kind: 'streaming',
            streamingId,
            data,
            timestamp: data.startTimestamp,
        });
    });

    // Sort by timestamp, but incomplete streaming goes at the end
    // Complete/final streaming messages stay at their chronological position
    items.sort((a, b) => {
        const aIsIncompleteStreaming = a.kind === 'streaming' && !a.data.isComplete;
        const bIsIncompleteStreaming = b.kind === 'streaming' && !b.data.isComplete;

        // Only incomplete streaming messages go last
        if (aIsIncompleteStreaming && !bIsIncompleteStreaming) return 1;
        if (bIsIncompleteStreaming && !aIsIncompleteStreaming) return -1;

        // Both are same type (both incomplete streaming, both complete, or both non-streaming): sort by timestamp
        return a.timestamp - b.timestamp;
    });

    // Build final groups with consecutive grouping for standalone tool messages
    const groups: RenderableGroup[] = [];
    let currentToolGroup: AgentMessage[] = [];

    const flushToolGroup = () => {
        if (currentToolGroup.length > 0) {
            if (currentToolGroup.length === 1 && !isToolPreambleMessage(currentToolGroup[0])) {
                groups.push({ type: 'single', message: currentToolGroup[0] });
            } else {
                groups.push({
                    type: 'tool_group',
                    messages: currentToolGroup,
                    firstTimestamp: getTimestampMs(currentToolGroup[0].timestamp),
                });
            }
            currentToolGroup = [];
        }
    };

    for (const item of items) {
        if (item.kind === 'streaming') {
            // Streaming breaks consecutive tool grouping
            flushToolGroup();
            groups.push({
                type: 'streaming',
                streamingId: item.streamingId,
                text: item.data.text,
                reasoning: item.data.reasoning,
                workstreamId: item.data.workstreamId,
                startTimestamp: item.data.startTimestamp,
                isComplete: item.data.isComplete,
            });
        } else if (item.kind === 'activity_group') {
            // Core activity group - includes tool calls and related progress updates
            flushToolGroup();
            const sortedMessages = [...item.messages].sort(
                (a, b) => getTimestampMs(a.timestamp) - getTimestampMs(b.timestamp),
            );
            const latestStatus = sortedMessages.reduce<ToolExecutionStatus | undefined>(
                (status, msg) => getToolStatus(msg) || status,
                undefined,
            );
            groups.push({
                type: 'tool_group',
                messages: sortedMessages,
                firstTimestamp: item.timestamp,
                toolRunId: item.activityGroupId,
                toolStatus: latestStatus,
            });
        } else if (item.kind === 'iteration_group') {
            // Iteration group - parallel tool calls from same iteration
            flushToolGroup();
            // Sort messages within the group by timestamp
            const sortedMessages = [...item.messages].sort(
                (a, b) => getTimestampMs(a.timestamp) - getTimestampMs(b.timestamp),
            );
            // Get the latest status from the group
            const latestStatus = sortedMessages.reduce<ToolExecutionStatus | undefined>(
                (status, msg) => getToolStatus(msg) || status,
                undefined,
            );
            groups.push({
                type: 'tool_group',
                messages: sortedMessages,
                firstTimestamp: item.timestamp,
                toolStatus: latestStatus,
            });
        } else if (item.kind === 'tool_run') {
            // Tool run group - already grouped by tool_run_id
            flushToolGroup();
            // Sort messages within the group by timestamp
            const sortedMessages = [...item.messages].sort(
                (a, b) => getTimestampMs(a.timestamp) - getTimestampMs(b.timestamp),
            );
            // Get the latest status from the group
            const latestStatus = sortedMessages.reduce<ToolExecutionStatus | undefined>(
                (status, msg) => getToolStatus(msg) || status,
                undefined,
            );
            groups.push({
                type: 'tool_group',
                messages: sortedMessages,
                firstTimestamp: item.timestamp,
                toolRunId: item.toolRunId,
                toolStatus: latestStatus,
            });
        } else if (isToolActivityMessage(item.message)) {
            // Standalone tool message - use consecutive grouping
            currentToolGroup.push(item.message);
        } else {
            // Non-tool message breaks grouping
            flushToolGroup();
            groups.push({ type: 'single', message: item.message });
        }
    }

    // Flush any remaining tool group
    flushToolGroup();

    return groups;
}

/**
 * Merge visual group status using the newest available status.
 * Individual rows still show their own failure badges; the group chrome should
 * represent the current/latest activity rather than staying red forever after
 * one failed attempt in a long sequence.
 */
export function mergeToolStatus(
    a: ToolExecutionStatus | undefined,
    b: ToolExecutionStatus | undefined,
): ToolExecutionStatus | undefined {
    return b ?? a;
}

/**
 * Post-processing step: merge consecutive tool_group entries into a single
 * larger group so the UI shows one block instead of many.
 * Non-tool-group entries (single, streaming) act as separators and are
 * passed through unchanged.
 */
export function mergeConsecutiveToolGroups(groups: RenderableGroup[]): RenderableGroup[] {
    const merged: RenderableGroup[] = [];
    let pendingToolGroup: {
        messages: AgentMessage[];
        firstTimestamp: number;
        toolRunId?: string;
        toolStatus?: ToolExecutionStatus;
        preambleText?: string;
        preambleMessage?: AgentMessage;
    } | null = null;

    const flushPending = () => {
        if (pendingToolGroup) {
            merged.push({
                type: 'tool_group',
                messages: pendingToolGroup.messages,
                firstTimestamp: pendingToolGroup.firstTimestamp,
                toolRunId: pendingToolGroup.toolRunId,
                toolStatus: pendingToolGroup.toolStatus,
                preambleText: pendingToolGroup.preambleText,
                preambleMessage: pendingToolGroup.preambleMessage,
            });
            pendingToolGroup = null;
        }
    };

    for (const group of groups) {
        if (group.type === 'tool_group') {
            if (pendingToolGroup) {
                // Merge into the pending group
                pendingToolGroup.messages = [...pendingToolGroup.messages, ...group.messages];
                pendingToolGroup.toolStatus = mergeToolStatus(pendingToolGroup.toolStatus, group.toolStatus);
                // Keep the first toolRunId if any, otherwise take the new one
                if (!pendingToolGroup.toolRunId && group.toolRunId) {
                    pendingToolGroup.toolRunId = group.toolRunId;
                }
                if (!pendingToolGroup.preambleMessage && group.preambleMessage) {
                    pendingToolGroup.preambleMessage = group.preambleMessage;
                    pendingToolGroup.preambleText = group.preambleText;
                }
            } else {
                pendingToolGroup = {
                    messages: [...group.messages],
                    firstTimestamp: group.firstTimestamp,
                    toolRunId: group.toolRunId,
                    toolStatus: group.toolStatus,
                    preambleText: group.preambleText,
                    preambleMessage: group.preambleMessage,
                };
            }
        } else {
            flushPending();
            merged.push(group);
        }
    }
    flushPending();

    return merged;
}
