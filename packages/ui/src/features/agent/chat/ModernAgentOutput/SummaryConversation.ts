import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import {
    getWorkstreamActivityDetails,
    getWorkstreamLaunchDetails,
    isWorkstreamActivityFailureMessage,
    isWorkstreamInternalResultMessage,
    isWorkstreamInternalResultText,
} from '../workstreams.js';
import { isToolApprovalRequestInput } from './requestInputMessages';
import {
    isReasoningMessage,
    isStreamReplacedByMessage,
    isToolActivityMessage,
    isToolPreambleMessage,
    isUserStoppedMessage,
    type StreamingData,
    type ToolExecutionStatus,
} from './utils';

export type SummaryConversationItem =
    | { type: 'message'; message: AgentMessage }
    | {
          type: 'stopped';
          message: AgentMessage;
          startTimestamp: number | string;
          endTimestamp: number | string;
      }
    | {
          type: 'work';
          id: string;
          messages: AgentMessage[];
          isActive: boolean;
          status: ToolExecutionStatus;
          startTimestamp: number | string;
          endTimestamp?: number | string;
      };

function getMessageText(message: AgentMessage): string {
    if (!message.message) return '';
    if (typeof message.message === 'object') return JSON.stringify(message.message, null, 2);
    return String(message.message).trim();
}

function isLowSignalSummaryText(text: string): boolean {
    const normalized = text.replace(/\s+/g, ' ').trim().toLowerCase();
    return (
        normalized === 'thinking' ||
        normalized === 'thinking...' ||
        normalized === 'working' ||
        normalized === 'working...' ||
        normalized === 'waiting' ||
        normalized === 'waiting...'
    );
}

export function isTransientThinkingMessage(message: AgentMessage): boolean {
    return message.type === AgentMessageType.THOUGHT && message.details?.display_role === 'thinking';
}

export function isTransientWorkStatusMessage(message: AgentMessage): boolean {
    if (isTransientThinkingMessage(message)) return true;
    if (message.type !== AgentMessageType.WARNING) return false;

    const details = message.details;
    const normalizedText = getMessageText(message)
        .replace(/^[^A-Za-z0-9]+/, '')
        .toLowerCase();

    return (
        typeof details?.attempt === 'number' &&
        typeof details?.maxAttempts === 'number' &&
        typeof details?.estimatedBackoffSeconds === 'number' &&
        typeof details?.activityId === 'string' &&
        (normalizedText.startsWith('retrying operation') || normalizedText.startsWith('retrying checkpoint operation'))
    );
}

function getTimestampMs(timestamp: number | string | undefined): number {
    if (typeof timestamp === 'number') return timestamp;
    if (!timestamp) return -Infinity;
    const parsed = new Date(timestamp).getTime();
    return Number.isFinite(parsed) ? parsed : -Infinity;
}

function getLatestMessageTimestamp(messages: AgentMessage[]): number {
    return messages.reduce((latest, message) => Math.max(latest, getTimestampMs(message.timestamp)), -Infinity);
}

const TOOL_PREAMBLE_MATCH_WINDOW_MS = 60_000;

function getStringDetail(message: AgentMessage, key: 'activity_id' | 'activity_group_id'): string | undefined {
    const value = message.details?.[key];
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
}

function filterTransientWorkStatusMessages(
    messages: AgentMessage[],
    isActive: boolean,
    latestObservedTimestamp: number,
): AgentMessage[] {
    if (!messages.some(isTransientWorkStatusMessage)) return messages;
    if (!isActive) return messages.filter((message) => !isTransientWorkStatusMessage(message));

    let lastNonTransientIndex = -1;
    let lastTransientIndex = -1;

    messages.forEach((message, index) => {
        if (isTransientWorkStatusMessage(message)) {
            lastTransientIndex = index;
        } else {
            lastNonTransientIndex = index;
        }
    });

    return messages.filter((message, index) => {
        if (!isTransientWorkStatusMessage(message)) return true;

        // Keep only the current trailing transient state. Any later observed
        // persisted or streaming message makes the marker stale.
        return (
            index === lastTransientIndex &&
            index > lastNonTransientIndex &&
            getTimestampMs(message.timestamp) >= latestObservedTimestamp
        );
    });
}

export function isSummaryAssistantProseMessage(message: AgentMessage): boolean {
    if (isWorkstreamInternalResultMessage(message)) return false;
    if (isReasoningMessage(message)) return false;

    const text = getMessageText(message);
    if (!text || isLowSignalSummaryText(text)) return false;

    if (message.type === AgentMessageType.ANSWER) return true;

    if (message.details?.process_event === 'progress' && message.details?.kind === 'process') return true;

    if (isToolPreambleMessage(message)) {
        // Text accompanying ask_user can be the draft the question asks the user to review.
        // Keep it visible for both persisted messages and reconstructed streaming messages.
        return (
            message.details?.display_role === 'tool_preamble' &&
            (message.details.tool === 'ask_user' ||
                (Array.isArray(message.details.tools) &&
                    message.details.tools.some((tool: unknown) => {
                        if (typeof tool === 'string') return tool === 'ask_user';
                        if (!tool || typeof tool !== 'object') return false;
                        return (
                            ('name' in tool && tool.name === 'ask_user') || ('tool' in tool && tool.tool === 'ask_user')
                        );
                    })))
        );
    }

    // Streamed thoughts without tool metadata are model-visible prose. They remain
    // in the conversation unless buildSummaryDisplayMessages classifies them as
    // tool preambles by matching nearby tool activity.
    return message.type === AgentMessageType.THOUGHT && Boolean(message.details?.streamed);
}

function isToolScopedStatusMessage(message: AgentMessage): boolean {
    if (message.type !== AgentMessageType.ERROR && message.type !== AgentMessageType.WARNING) return false;

    const details = message.details as
        | {
              activity_group_id?: unknown;
              tool?: unknown;
              tool_event?: unknown;
              tool_run_id?: unknown;
              tool_status?: unknown;
          }
        | undefined;

    return Boolean(
        details?.tool ||
            details?.tool_status ||
            details?.tool_run_id ||
            details?.activity_group_id ||
            details?.tool_event,
    );
}

function isLegacyAnalyzeConversationErrorMessage(message: AgentMessage): boolean {
    if (message.type !== AgentMessageType.ERROR || isToolScopedStatusMessage(message)) return false;

    const details = message.details as { error?: unknown } | undefined;
    return getMessageText(message).startsWith('Error analyzing conversation:') && typeof details?.error === 'string';
}

function isSummaryPrimaryMessage(message: AgentMessage): boolean {
    if (isWorkstreamInternalResultMessage(message)) return false;
    if (isWorkstreamActivityFailureMessage(message)) return false;

    return (
        message.type === AgentMessageType.QUESTION ||
        Boolean(getWorkstreamLaunchDetails(message)) ||
        isSummaryAssistantProseMessage(message) ||
        (message.type === AgentMessageType.REQUEST_INPUT && !isToolApprovalRequestInput(message)) ||
        message.type === AgentMessageType.TERMINATED ||
        ((message.type === AgentMessageType.ERROR || message.type === AgentMessageType.WARNING) &&
            !isToolScopedStatusMessage(message) &&
            !isTransientWorkStatusMessage(message))
    );
}

function getMessageExecutionStatus(message: AgentMessage): ToolExecutionStatus | undefined {
    const status = message.details?.tool_status;
    if (status === 'running' || status === 'completed' || status === 'error' || status === 'warning') return status;
    if (message.type === AgentMessageType.ERROR) return 'error';
    if (message.type === AgentMessageType.WARNING) return 'warning';
    return undefined;
}

function getSummaryWorkStatus(messages: AgentMessage[], isActive: boolean): ToolExecutionStatus {
    for (let index = messages.length - 1; index >= 0; index--) {
        const status = getMessageExecutionStatus(messages[index]);
        if (status === 'error' || status === 'warning') return status;
        if (status) return isActive ? 'running' : 'completed';
    }

    return isActive ? 'running' : 'completed';
}

function shouldResumeCompletedWorkForTool(message: AgentMessage, pendingWork: AgentMessage[]): boolean {
    return (
        isToolActivityMessage(message) &&
        !isTransientThinkingMessage(message) &&
        pendingWork.length > 0 &&
        pendingWork.every(isTransientThinkingMessage)
    );
}

function isSummaryWorkMessage(message: AgentMessage): boolean {
    if (isWorkstreamInternalResultMessage(message)) return false;
    if (isSummaryAssistantProseMessage(message)) return false;
    if (getWorkstreamLaunchDetails(message)) return false;
    if (isWorkstreamActivityFailureMessage(message)) return true;
    if (isTransientWorkStatusMessage(message)) return true;
    if (isToolApprovalRequestInput(message)) return true;
    if (isToolScopedStatusMessage(message)) return true;
    if (isToolPreambleMessage(message)) return true;
    if (isToolActivityMessage(message)) return true;
    if (isReasoningMessage(message)) return true;
    if (message.type === AgentMessageType.UPDATE || message.type === AgentMessageType.PLAN) return true;

    return message.type === AgentMessageType.THOUGHT && !message.details?.streamed;
}

function isEmptyAnswerMessage(message: AgentMessage): boolean {
    return message.type === AgentMessageType.ANSWER && !getMessageText(message);
}

function isToolPreambleProse(message: AgentMessage): boolean {
    const text = getMessageText(message);
    return message.details?.display_role === 'tool_preamble' && Boolean(text) && !isLowSignalSummaryText(text);
}

// Tools a model tends to call last, with its answer written as that call's preamble.
const ANSWER_CARRYING_TOOLS = new Set(['update_plan']);

// Tools whose call ends the conversation; the text written with them is the agent's answer.
const CLOSING_TOOLS = new Set(['end_conversation', 'browser_finish']);

function getPreambleToolNames(message: AgentMessage): string[] {
    const details = message.details;
    return details?.tools?.length ? details.tools : details?.tool ? [details.tool] : [];
}

function getFinalToolPreambleProseIndex(messages: AgentMessage[]): number {
    // Check the latest preamble before filtering its text, so an empty or low-signal
    // final preamble cannot make us fall back to prose from an earlier call.
    const index = messages.findLastIndex(isToolPreambleMessage);
    if (index < 0 || !isToolPreambleProse(messages[index])) return -1;

    const details = messages[index].details;
    const tools = getPreambleToolNames(messages[index]);
    if (tools.length === 0 || !tools.every((tool) => ANSWER_CARRYING_TOOLS.has(tool))) return -1;

    let iteration = details?.tool_iteration;
    let hasMatchingTool = false;
    const toolRuns = new Map<string, Set<string>>();
    for (const message of messages.slice(index + 1)) {
        const tool = message.details?.tool;
        if (!tool) continue;
        // A later call without a preamble must not reuse an earlier call's prose.
        if (!tools.includes(tool)) return -1;
        const runId = message.details?.tool_run_id ?? message.details?.tool_use_id;
        if (runId) {
            const runs = toolRuns.get(tool) ?? new Set<string>();
            runs.add(runId);
            toolRuns.set(tool, runs);
            if (runs.size > tools.filter((name) => name === tool).length) return -1;
        }
        const toolIteration = message.details?.tool_iteration;
        if (toolIteration !== undefined) {
            if (iteration !== undefined && iteration !== toolIteration) return -1;
            iteration = toolIteration;
        }
        hasMatchingTool = true;
    }

    return hasMatchingTool ? index : -1;
}

/**
 * Whether a COMPLETE message carries a conversation result the turn has not shown yet. Only a
 * conversation that was ended, by end_conversation, a closing tool, or a limit, can post new text in
 * its COMPLETE, and that COMPLETE carries `end_conversation_status`. Every COMPLETE is marked
 * `user_content`, so that marker does not tell a result from a status line such as a process
 * run's "Process completed at …".
 *
 * The text usually repeats a message the turn shows: the final ANSWER, or the ERROR a stopped run
 * posts with its summary. Only an ANSWER with no work after it is final: a run nudged to finish its
 * plan answers, keeps working, and may then end through end_conversation with a new result.
 *
 * A run that ends mid-task repeats its last tool preamble instead, which is progress, not a result.
 * Work rows render collapsed, so a preamble counts only for that reason: the text an agent writes
 * with a closing call (CLOSING_TOOLS) is its answer, and it is shown here even when the result
 * repeats it. Reasoning never counts: it is folded away, and a result that repeats it is still the result.
 */
function isUnansweredCompletionResult(message: AgentMessage, items: SummaryConversationItem[]): boolean {
    if (message.type !== AgentMessageType.COMPLETE) return false;
    if (typeof message.details?.end_conversation_status !== 'string') return false;
    if (isWorkstreamInternalResultMessage(message)) return false;

    const text = getMessageText(message);
    if (!text || isLowSignalSummaryText(text)) return false;

    let workedSince = false;
    for (let index = items.length - 1; index >= 0; index--) {
        const item = items[index];
        if (item.type === 'work') {
            const repeatsProgress = item.messages.some(
                (work) =>
                    !isReasoningMessage(work) &&
                    getMessageText(work) === text &&
                    !getPreambleToolNames(work).some((tool) => CLOSING_TOOLS.has(tool)),
            );
            if (repeatsProgress) return false;
            workedSince = true;
            continue;
        }
        if (item.message.type === AgentMessageType.QUESTION) return true;
        if (!isReasoningMessage(item.message) && getMessageText(item.message) === text) return false;
        if (item.message.type === AgentMessageType.ANSWER && !workedSince) return false;
    }
    return true;
}

/**
 * Takes the earlier messages of a call out of the work before the user's answer, when that answer edited the call: the
 * work after it shows the call once, with the arguments it ran with.
 */
function takeEditedCallMessages(message: AgentMessage, items: SummaryConversationItem[]): AgentMessage[] {
    const toolRunId = message.details?.tool_run_id;
    if (message.details?.approval_decision !== 'edited' || !toolRunId) return [];
    const isSameCall = (other: AgentMessage) => other.details?.tool_run_id === toolRunId;

    const index = items.findLastIndex((item) => item.type === 'work' && item.messages.some(isSameCall));
    const item = items[index];
    if (item?.type !== 'work') return [];
    const otherMessages = item.messages.filter((other) => !isSameCall(other));
    if (otherMessages.length === 0) {
        items.splice(index, 1);
    } else {
        items[index] = {
            ...item,
            messages: otherMessages,
            status: getSummaryWorkStatus(otherMessages, item.isActive),
            startTimestamp: otherMessages[0].timestamp,
        };
    }
    return item.messages.filter(isSameCall);
}

export function buildSummaryConversationItems(
    messages: AgentMessage[],
    isCompleted: boolean,
    latestObservedTimestamp = getLatestMessageTimestamp(messages),
): SummaryConversationItem[] {
    const items: SummaryConversationItem[] = [];
    let pendingWork: AgentMessage[] = [];
    const seenWorkstreamStartIds = new Set<string>();

    const flushWork = (isActive: boolean, endMessage?: AgentMessage) => {
        if (pendingWork.length === 0) return;

        const visibleWork = filterTransientWorkStatusMessages(pendingWork, isActive, latestObservedTimestamp);
        if (visibleWork.length === 0) {
            pendingWork = [];
            return;
        }

        // Reasoning alone is not work to disclose: a turn answered without tools shows it above the answer.
        if (visibleWork.every(isReasoningMessage)) {
            items.push(...visibleWork.map((message) => ({ type: 'message' as const, message })));
            pendingWork = [];
            return;
        }

        const firstMessage = visibleWork[0];
        const lastMessage = visibleWork[visibleWork.length - 1];
        const status = getSummaryWorkStatus(visibleWork, isActive);
        items.push({
            type: 'work',
            id: isActive
                ? `${firstMessage.timestamp}-active`
                : `${firstMessage.timestamp}-${lastMessage.timestamp}-${visibleWork.length}`,
            messages: visibleWork,
            isActive,
            status,
            startTimestamp: firstMessage.timestamp,
            endTimestamp: endMessage?.timestamp ?? lastMessage.timestamp,
        });
        pendingWork = [];
    };

    for (const message of messages) {
        const launchDetails = getWorkstreamLaunchDetails(message);
        const activityStartDetails = launchDetails ? null : getWorkstreamActivityDetails(message);
        const workstreamStartDetails = launchDetails ?? activityStartDetails;

        if (workstreamStartDetails) {
            const hasSeenWorkstream = seenWorkstreamStartIds.has(workstreamStartDetails.workstreamId);
            seenWorkstreamStartIds.add(workstreamStartDetails.workstreamId);

            if (launchDetails || !hasSeenWorkstream) {
                flushWork(false, message);
                items.push({ type: 'message', message });
                continue;
            }
        }

        if (isEmptyAnswerMessage(message)) {
            // A model that writes its answer alongside a last tool call leaves that prose as a
            // tool preamble and ends the turn on an empty answer; show the prose as the answer.
            const proseIndex = getFinalToolPreambleProseIndex(pendingWork);
            if (proseIndex >= 0) {
                const [prose] = pendingWork.splice(proseIndex, 1);
                flushWork(false, message);
                items.push({ type: 'message', message: { ...message, message: prose.message } });
            }
            continue;
        }

        if (message.type === AgentMessageType.COMPLETE || message.type === AgentMessageType.IDLE) {
            if (isUserStoppedMessage(message)) {
                const pendingWorkStartTimestamp = pendingWork[0]?.timestamp;
                flushWork(false, message);
                const previousItem = items[items.length - 1];
                items.push({
                    type: 'stopped',
                    message,
                    startTimestamp:
                        pendingWorkStartTimestamp !== undefined && previousItem?.type === 'work'
                            ? previousItem.startTimestamp
                            : (pendingWorkStartTimestamp ?? message.timestamp),
                    endTimestamp: message.timestamp,
                });
                continue;
            }
            flushWork(false, message);
            if (isUnansweredCompletionResult(message, items)) {
                items.push({ type: 'message', message });
            }
            continue;
        }

        if (
            isSummaryWorkMessage(message) ||
            (pendingWork.length > 0 && isLegacyAnalyzeConversationErrorMessage(message))
        ) {
            if (shouldResumeCompletedWorkForTool(message, pendingWork)) {
                const previousItem = items[items.length - 1];
                if (previousItem?.type === 'work' && !previousItem.isActive) {
                    items.pop();
                    pendingWork = [...previousItem.messages, message];
                    continue;
                }
            }

            const editedCallMessages = takeEditedCallMessages(message, items);
            if (editedCallMessages.length > 0) pendingWork = [...editedCallMessages, ...pendingWork];
            pendingWork.push(message);
            continue;
        }

        if (isSummaryPrimaryMessage(message)) {
            flushWork(false, message);
            items.push({ type: 'message', message });
        }
    }

    flushWork(!isCompleted);
    return items;
}

function findMatchingToolActivity(data: StreamingData, messages: AgentMessage[]): AgentMessage | undefined {
    if (data.activityId) {
        const exactMatch = messages.find(
            (message) =>
                isToolActivityMessage(message) &&
                (getStringDetail(message, 'activity_id') === data.activityId ||
                    getStringDetail(message, 'activity_group_id') === data.activityId),
        );
        if (exactMatch) return exactMatch;

        const bridgedActivityGroupId = messages.find(
            (message) =>
                getStringDetail(message, 'activity_id') === data.activityId &&
                getStringDetail(message, 'activity_group_id'),
        )?.details?.activity_group_id;
        if (typeof bridgedActivityGroupId === 'string') {
            const bridgedMatch = messages.find(
                (message) =>
                    isToolActivityMessage(message) &&
                    getStringDetail(message, 'activity_group_id') === bridgedActivityGroupId,
            );
            if (bridgedMatch) return bridgedMatch;
        }
    }

    if (data.isComplete) {
        return undefined;
    }

    const streamStartMs = getTimestampMs(data.startTimestamp);
    if (!Number.isFinite(streamStartMs)) return undefined;

    const followingMessages = [...messages]
        .filter((message) => getTimestampMs(message.timestamp) >= streamStartMs)
        .sort((a, b) => getTimestampMs(a.timestamp) - getTimestampMs(b.timestamp));

    for (const message of followingMessages) {
        const messageMs = getTimestampMs(message.timestamp);
        if (messageMs - streamStartMs > TOOL_PREAMBLE_MATCH_WINDOW_MS) return undefined;
        if (isToolActivityMessage(message)) return message;
        if (isSummaryPrimaryMessage(message)) return undefined;
    }

    return undefined;
}

export function buildSummaryDisplayMessages(
    messages: AgentMessage[],
    completeStreaming: Map<string, StreamingData>,
): AgentMessage[] {
    if (completeStreaming.size === 0) return messages;

    const workflowRunId = messages.find((message) => message.workflow_run_id)?.workflow_run_id ?? '';
    const streamingMessages: AgentMessage[] = [];

    completeStreaming.forEach((data, streamingId) => {
        const reasoning = data.reasoning?.trim();
        if (reasoning) {
            streamingMessages.push({
                timestamp: data.startTimestamp,
                workflow_run_id: workflowRunId,
                type: AgentMessageType.THOUGHT,
                message: reasoning,
                workstream_id: data.workstreamId,
                details: {
                    activity_id: data.activityId,
                    display_role: 'reasoning',
                    source: 'streaming_summary',
                    streamed: true,
                    streaming_id: streamingId,
                },
            });
        }

        const text = data.text.trim();
        if (!text || isStreamReplacedByMessage(data, messages)) return;
        if (isWorkstreamInternalResultText(text, data.workstreamId)) return;
        const matchingToolMessage = findMatchingToolActivity(data, messages);
        const matchingActivityGroupId = matchingToolMessage
            ? getStringDetail(matchingToolMessage, 'activity_group_id')
            : undefined;

        streamingMessages.push({
            timestamp: data.startTimestamp,
            workflow_run_id: workflowRunId,
            type: matchingToolMessage ? AgentMessageType.THOUGHT : AgentMessageType.ANSWER,
            message: text,
            workstream_id: data.workstreamId,
            details: {
                activity_id: data.activityId,
                activity_group_id: matchingActivityGroupId,
                display_role: matchingToolMessage ? 'tool_preamble' : undefined,
                source: 'streaming_summary',
                streamed: true,
                streaming_id: streamingId,
                tools: matchingToolMessage?.details?.tool ? [matchingToolMessage.details.tool] : undefined,
            },
        });
    });

    if (streamingMessages.length === 0) return messages;

    return [...messages, ...streamingMessages].sort(
        (a, b) => getTimestampMs(a.timestamp) - getTimestampMs(b.timestamp),
    );
}

export function getSummaryConversationLatestTimestamp(
    items: SummaryConversationItem[],
    fallbackTimestamp: number | string,
): number | string {
    const latestItem = items[items.length - 1];
    if (!latestItem) return fallbackTimestamp;
    if (latestItem.type === 'work') return latestItem.endTimestamp ?? latestItem.startTimestamp;
    return latestItem.message.timestamp ?? fallbackTimestamp;
}

export function getSummaryActivityAnchorTimestamp(
    items: SummaryConversationItem[],
    messages: AgentMessage[],
    fallbackTimestamp: number | string,
): number | string {
    const latestItem = items[items.length - 1];
    if (latestItem) {
        return latestItem.type === 'work'
            ? (latestItem.endTimestamp ?? latestItem.startTimestamp)
            : (latestItem.message.timestamp ?? fallbackTimestamp);
    }

    const earliestMessage = messages.reduce<{ timestamp?: number | string; ms: number }>(
        (earliest, message) => {
            const ms = getTimestampMs(message.timestamp);
            if (!Number.isFinite(ms) || ms >= earliest.ms) return earliest;
            return { timestamp: message.timestamp, ms };
        },
        { ms: Number.POSITIVE_INFINITY },
    );

    return earliestMessage.timestamp ?? fallbackTimestamp;
}

export function shouldShowSummaryActivityFallback(
    items: SummaryConversationItem[],
    isAgentWorking: boolean,
    hasIncompleteStreaming: boolean,
): boolean {
    if (!isAgentWorking || hasIncompleteStreaming) return false;
    if (items.some((item) => item.type === 'work' && item.isActive)) return false;

    const latestItem = items[items.length - 1];
    if (!latestItem) return false;
    if (latestItem.type === 'work') return true;

    // A user/request message means the client is waiting for the first
    // persisted activity, and reasoning that its answer or tool calls are still
    // to come. Assistant or terminal messages mean the user-visible result
    // already arrived; a delayed idle marker should not flash activity.
    return latestItem.message.type === AgentMessageType.QUESTION || isReasoningMessage(latestItem.message);
}

export function isInitialSummaryActivityFallback(items: SummaryConversationItem[]): boolean {
    const latestItem = items[items.length - 1];
    if (!latestItem) return false;
    return latestItem.type === 'message' && latestItem.message.type === AgentMessageType.QUESTION && items.length === 1;
}
