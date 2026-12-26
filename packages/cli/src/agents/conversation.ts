import { setTimeout as delay } from 'node:timers/promises';
import {
    type AgentConversationEntry,
    type AgentConversationState,
    type AgentConversationTracker,
    type AgentMessage,
    AgentMessageType,
    type AgentRunStatus,
    agentConversationEntry,
    isEndedAgentRunStatus,
    isMainAgentWorkstream,
    lastAgentActivity,
} from '@vertesia/common';

/** The part of the agents API the conversation reads. */
export interface ConversationAgentsApi {
    retrieveMessages(id: string, since?: number, options?: { timeoutMs?: number }): Promise<AgentMessage[]>;
    retrieve(id: string, options?: { timeoutMs?: number }): Promise<{ status: AgentRunStatus }>;
}

/**
 * The messages of a run's feed after `since` (epoch ms), oldest first. The feed is not always in order (a restarted
 * run merges its archive with its live messages), and where the conversation stands is read from the order.
 */
export async function readConversationMessages(
    agents: Pick<ConversationAgentsApi, 'retrieveMessages'>,
    runId: string,
    since?: number,
    options?: { timeoutMs?: number },
): Promise<AgentMessage[]> {
    const messages = await agents.retrieveMessages(runId, since || undefined, options);
    return [...messages].sort((a, b) => a.timestamp - b.timestamp);
}

/** How long one read of a followed conversation may take, so a read that never answers cannot hold the command. */
const FOLLOW_READ_TIMEOUT_MS = 30_000;

/** Two messages of one millisecond are told apart by what they say. */
function messageKey(message: AgentMessage): string {
    return JSON.stringify([message.timestamp, message.type, message.workstream_id ?? '', message.message]);
}

function clock(timestamp: number): string {
    return `${new Date(timestamp).toISOString().slice(0, 19)}Z`;
}

export function formatConversationEntry(entry: AgentConversationEntry): string {
    return `${clock(entry.timestamp)} ${entry.speaker}: ${entry.text}`;
}

/** One line on where the conversation stands and what the user can do next. */
export function conversationStateLine(
    runId: string,
    state: AgentConversationState,
    runStatus: string,
    activity: AgentMessage | undefined,
): string {
    switch (state) {
        case 'waiting_for_message':
            return `The agent is waiting for your next message: agents message ${runId} "<message>"`;
        case 'waiting_for_answer':
            return `The agent is waiting for your answer to its question: agents message ${runId} "<answer>"`;
        case 'waiting_for_budget':
            return (
                "The run's budget ran out: it is paused and its work is saved. Your messages wait until budget is " +
                `added: agents add-budget ${runId} --tokens <tokens> (or --usd <dollars> for a USD budget)`
            );
        case 'ended':
            return `The run has ended (${runStatus}).`;
        default: {
            const doing = activity
                ? ` Last activity at ${clock(activity.timestamp)}: ${oneLine(activity.message)}`
                : '';
            return `The agent is still working.${doing}`;
        }
    }
}

function oneLine(text: string): string {
    const line = text.replace(/\s+/g, ' ').trim();
    return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

export interface FollowConversationOptions {
    /** Read only messages newer than this timestamp (epoch ms). */
    since?: number;
    /** The conversation up to the first message read; the follow goes on with it. */
    conversation: AgentConversationTracker;
    /** When set, the messages before the echo of this message are skipped: they are not a reply to it. */
    sent?: { clientMessageId: string; text: string };
    /** Stop at this time (epoch ms) even when the agent is still working. */
    deadline: number;
    onEntry: (entry: AgentConversationEntry) => void;
    pollIntervalMs?: number;
}

export interface FollowConversationResult {
    state: AgentConversationState;
    runStatus: string;
    /** The newest message timestamp read: `--since` for the next read. */
    cursor?: number;
    /** False when a sent message was never seen in the feed. */
    delivered: boolean;
    activity?: AgentMessage;
}

/** Whether this message is the run's echo of the message that was sent. */
function isEcho(message: AgentMessage, sent: { clientMessageId: string; text: string }): boolean {
    if (message.type !== AgentMessageType.QUESTION || !isMainAgentWorkstream(message)) return false;
    const ack = (message.details as { ack?: unknown } | undefined)?.ack;
    // A run that does not track acknowledgements echoes the text alone.
    return ack === undefined ? message.message === sent.text : ack === sent.clientMessageId;
}

/**
 * Read the conversation as it goes on, until the agent stops working (it waits for a message or an answer, or the
 * run ends) or the deadline passes. Polls the stored messages, so it needs no open stream and stops by itself: each
 * read is bounded, and a read that times out is retried until the deadline.
 */
export async function followConversation(
    agents: ConversationAgentsApi,
    runId: string,
    options: FollowConversationOptions,
): Promise<FollowConversationResult> {
    const pollIntervalMs = options.pollIntervalMs ?? 1500;
    let cursor = options.since;
    const { conversation } = options;
    let delivered = !options.sent;
    let activity: AgentMessage | undefined;
    let runStatus = 'running';
    // The messages this follow has read at the cursor's millisecond. A message of the same millisecond can arrive
    // after a read, so once one is read the feed is read from that millisecond again. Before that, the cursor is the
    // caller's `since`, whose millisecond was read already.
    let readAtCursor: Set<string> | undefined;
    const read = async () => {
        const messages = await readConversationMessages(
            agents,
            runId,
            cursor !== undefined && readAtCursor ? cursor - 1 : cursor,
            { timeoutMs: FOLLOW_READ_TIMEOUT_MS },
        );
        for (const message of messages) {
            if (cursor !== undefined) {
                if (message.timestamp < cursor) continue;
                if (message.timestamp === cursor && (!readAtCursor || readAtCursor.has(messageKey(message)))) continue;
            }
            if (message.timestamp !== cursor || !readAtCursor) readAtCursor = new Set();
            readAtCursor.add(messageKey(message));
            cursor = message.timestamp;
            if (!delivered) {
                // Not a reply to the message, but it moves the conversation: the run may pause on its budget just before
                // the message arrives. The message then starts the work, unless the run is paused: it waits with it.
                conversation.read(message);
                if (options.sent && isEcho(message, options.sent)) delivered = true;
                continue;
            }
            const entry = agentConversationEntry(message);
            if (entry) options.onEntry(entry);
            activity = lastAgentActivity([message]) ?? activity;
            conversation.read(message);
        }
    };
    for (;;) {
        if (await timedOut(read())) {
            if (options.deadline <= Date.now()) break;
            continue;
        }
        if (delivered && conversation.state !== 'working') break;
        const run = await timedOut(agents.retrieve(runId, { timeoutMs: FOLLOW_READ_TIMEOUT_MS }));
        if (run !== true) runStatus = run.status;
        if (run !== true && isEndedAgentRunStatus(runStatus)) {
            // What the run posted before it ended, then nothing more will come, closing message or not.
            await read();
            return { state: 'ended', runStatus, cursor, delivered, activity };
        }
        const left = options.deadline - Date.now();
        if (left <= 0) break;
        await delay(Math.min(pollIntervalMs, left));
    }
    return { state: conversation.state, runStatus, cursor, delivered, activity };
}

/**
 * The value of a read, or true when it timed out (`timeoutMs`, which the client reports as a connection error
 * carrying the `TimeoutError`); any other failure is thrown.
 */
async function timedOut<T>(read: Promise<T>): Promise<T | true> {
    try {
        return await read;
    } catch (error: unknown) {
        const { name, payload } = (error ?? {}) as { name?: unknown; payload?: { name?: unknown } };
        if (name === 'TimeoutError' || payload?.name === 'TimeoutError') return true;
        throw error;
    }
}
