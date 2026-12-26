import { closedAgentRequestId, readAgentMessageEvent } from './agent-message-events.js';
import { AGENT_BUDGET_STATUS_ALLOCATED, AGENT_BUDGET_STATUS_AWAITING } from './signals.js';
import { type AgentMessage, AgentMessageType } from './workflow.js';

/**
 * The conversation of an agent run as a person reads it: what was said to the agent and what it answered, without
 * the tool events, thoughts and plan updates of the run feed. Only the main workstream is the conversation; a
 * sub-agent posts its own messages on the same feed under its own workstream id.
 */

/**
 * Where a conversation stands, read from its messages and its run's status. `waiting_for_budget`: the run's budget ran
 * out and it is paused until budget is added; messages sent meanwhile wait for it.
 */
export type AgentConversationState =
    'working' | 'waiting_for_message' | 'waiting_for_answer' | 'waiting_for_budget' | 'ended';

export interface AgentConversationEntry {
    timestamp: number;
    /** Who said it, as printed. */
    speaker: 'User' | 'Agent' | 'Agent asks' | 'Error' | 'Ended';
    text: string;
}

/** Run statuses after which nothing more is said. */
const ENDED_RUN_STATUSES = new Set<string>(['completed', 'failed', 'cancelled']);

export function isEndedAgentRunStatus(status: string): boolean {
    return ENDED_RUN_STATUSES.has(status);
}

export function isMainAgentWorkstream(message: AgentMessage): boolean {
    return !message.workstream_id || message.workstream_id === 'main';
}

const SPEAKERS: Partial<Record<AgentMessageType, AgentConversationEntry['speaker']>> = {
    [AgentMessageType.QUESTION]: 'User',
    [AgentMessageType.ANSWER]: 'Agent',
    // A run that is not interactive ends with its result in the COMPLETE message.
    [AgentMessageType.COMPLETE]: 'Agent',
    [AgentMessageType.REQUEST_INPUT]: 'Agent asks',
    [AgentMessageType.ERROR]: 'Error',
    [AgentMessageType.TERMINATED]: 'Ended',
};

/** How the run asked a message to be shown (`details.display_role`). */
export function agentMessageDisplayRole(message: AgentMessage): unknown {
    return (message.details as { display_role?: unknown } | undefined)?.display_role;
}

/**
 * What the agent wrote with a tool call (`display_role: 'tool_preamble'`): its own words, posted as a THOUGHT while
 * it goes on working. An agent that answers a question in the middle of its work answers this way, so it is part of
 * the conversation, as the Studio chat shows it.
 */
function isToolPreamble(message: AgentMessage): boolean {
    return message.type === AgentMessageType.THOUGHT && agentMessageDisplayRole(message) === 'tool_preamble';
}

/** The message as a line of the conversation, or undefined when it is progress rather than conversation. */
export function agentConversationEntry(message: AgentMessage): AgentConversationEntry | undefined {
    if (!isMainAgentWorkstream(message)) return undefined;
    const speaker = isToolPreamble(message) ? 'Agent' : SPEAKERS[message.type];
    const text = typeof message.message === 'string' ? message.message.trim() : '';
    if (!speaker || !text) return undefined;
    return { timestamp: message.timestamp, speaker, text };
}

/**
 * The state after this message, from the state before it. The user's message starts the agent's work, and the work
 * ends when the agent waits (IDLE), asks (REQUEST_INPUT) or the run ends; progress messages in between change nothing.
 *
 * One message does not say which prompts are still open, so a prompt that closes without an answer in the
 * conversation leaves this state waiting: follow a conversation with {@link AgentConversationTracker}.
 */
export function nextAgentConversationState(
    state: AgentConversationState,
    message: AgentMessage,
): AgentConversationState {
    if (!isMainAgentWorkstream(message)) return state;
    const budgetStatus = (message.details as { status_reason?: unknown } | undefined)?.status_reason;
    switch (message.type) {
        case AgentMessageType.QUESTION:
            // A message to a run paused on its budget waits with it: only added budget starts the work again.
            return state === 'waiting_for_budget' ? state : 'working';
        case AgentMessageType.RESTARTING:
            return 'working';
        case AgentMessageType.REQUEST_INPUT:
            return 'waiting_for_answer';
        case AgentMessageType.IDLE:
            if (budgetStatus === AGENT_BUDGET_STATUS_AWAITING) return 'waiting_for_budget';
            // A question the agent asked stays open while it idles: only the answer starts its work again.
            return state === 'waiting_for_answer' ? state : 'waiting_for_message';
        case AgentMessageType.UPDATE:
            return state === 'waiting_for_budget' && budgetStatus === AGENT_BUDGET_STATUS_ALLOCATED ? 'working' : state;
        case AgentMessageType.COMPLETE:
        case AgentMessageType.TERMINATED:
            return 'ended';
        default:
            return state;
    }
}

interface OpenRequest {
    toolUseId?: string;
    /** An approval and the connection prompt that follows it can share an id: a decision closes the approval only. */
    approval: boolean;
    /** False for a connection prompt: its tool returns at once, and the prompt stays. */
    blocking: boolean;
}

/**
 * Follows where a conversation stands, one message after the other. It keeps the prompts that are open, so the state
 * goes back to `working` when the last one closes, whether the user answered, a decision was made elsewhere or it
 * expired.
 */
export class AgentConversationTracker {
    /** By request id; a prompt without one is kept under the empty id. */
    private readonly open = new Map<string, OpenRequest>();
    /** Whether the agent stopped to wait for a message after it asked: no call waits for an answer any more. */
    private idled = false;
    /** Answers whose event came before the copy of the user's message, which must not close another prompt. */
    private earlyAnswers: { requestId: string; acks: string[] }[] = [];

    constructor(private current: AgentConversationState = 'working') {}

    get state(): AgentConversationState {
        return this.current;
    }

    read(message: AgentMessage): AgentConversationState {
        if (!isMainAgentWorkstream(message)) return this.current;
        const closed = this.trackRequests(message);
        this.current = nextAgentConversationState(this.current, message);
        if (closed && this.open.size === 0 && this.current === 'waiting_for_answer') this.current = 'working';
        // The answer to one prompt leaves the others open.
        if (message.type === AgentMessageType.QUESTION && this.open.size > 0 && this.current === 'working') {
            this.current = 'waiting_for_answer';
        }
        return this.current;
    }

    /** Whether the message closed an open prompt. */
    private trackRequests(message: AgentMessage): boolean {
        const event = readAgentMessageEvent(message);
        switch (message.type) {
            case AgentMessageType.REQUEST_INPUT: {
                const asked = event?.type === 'input.requested' || event?.type === 'approval.requested';
                this.open.set(asked ? event.request_id : '', {
                    toolUseId: asked ? event.tool_use_id : undefined,
                    approval: event?.type === 'approval.requested',
                    blocking: !(event?.type === 'input.requested' && event.kind === 'mcp_connect'),
                });
                this.idled = false;
                return false;
            }
            case AgentMessageType.IDLE:
                this.idled = true;
                return false;
            case AgentMessageType.QUESTION: {
                // A message that names no prompt answers the first call that waits; the others wait on.
                const named = answeredRequestId(message);
                const answered = this.takeEarlyAnswer(message, named)
                    ? named
                    : (named ?? this.firstBlockingRequestId());
                for (const [id, request] of this.open) {
                    if (id === answered || !request.blocking || this.idled) this.open.delete(id);
                }
                return true;
            }
            case AgentMessageType.RESTARTING:
            case AgentMessageType.COMPLETE:
            case AgentMessageType.TERMINATED:
                this.open.clear();
                return true;
        }
        const closedId = closedAgentRequestId(message);
        if (closedId) {
            const closesApproval = event?.type === 'approval.decided';
            if (this.open.get(closedId)?.approval !== closesApproval) return false;
            if (event?.type === 'input.answered') {
                this.earlyAnswers.push({ requestId: closedId, acks: [...(event.answer_acks ?? [])] });
            }
            return this.open.delete(closedId);
        }
        // Runs recorded before the closing events: the call that asked has ended, so its prompt has too.
        if ((event?.type === 'tool.completed' || event?.type === 'tool.failed') && event.tool_use_id) {
            for (const [id, request] of this.open) {
                if (!request.blocking) continue;
                if (id === event.tool_use_id || request.toolUseId === event.tool_use_id) return this.open.delete(id);
            }
        }
        return false;
    }

    /** Whether the message is an answer that its event has already accounted for. */
    private takeEarlyAnswer(message: AgentMessage, named: string | undefined): boolean {
        const ack = typeof message.details?.ack === 'string' ? message.details.ack : undefined;
        const index = this.earlyAnswers.findIndex(({ requestId, acks }) => {
            if (named !== undefined) return requestId === named;
            return ack === undefined ? acks.length === 0 : acks.includes(ack);
        });
        if (index < 0) return false;
        const { acks } = this.earlyAnswers[index];
        // One event can account for several messages.
        if (ack !== undefined && acks.includes(ack)) acks.splice(acks.indexOf(ack), 1);
        if (acks.length === 0) this.earlyAnswers.splice(index, 1);
        return true;
    }

    private firstBlockingRequestId(): string | undefined {
        for (const [id, request] of this.open) if (request.blocking) return id;
        return undefined;
    }
}

/** The prompt that the user's message says it answers. */
function answeredRequestId(message: AgentMessage): string | undefined {
    const response = message.details?.request_input_response as { request_id?: unknown } | undefined;
    return typeof response?.request_id === 'string' && response.request_id ? response.request_id : undefined;
}

/** A tracker that has read these messages, to go on with the next ones. */
export function trackAgentConversation(messages: readonly AgentMessage[]): AgentConversationTracker {
    const tracker = new AgentConversationTracker();
    for (const message of messages) tracker.read(message);
    return tracker;
}

const PROGRESS_TYPES = new Set<AgentMessageType>([
    AgentMessageType.THOUGHT,
    AgentMessageType.PLAN,
    AgentMessageType.UPDATE,
    AgentMessageType.WARNING,
]);

/**
 * The latest progress message of the main workstream with text, to say roughly what a working agent is doing. The
 * transient "Thinking..." marker (`display_role: 'thinking'`) says nothing about that, so an earlier step is shown.
 */
export function lastAgentActivity(messages: readonly AgentMessage[]): AgentMessage | undefined {
    for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index];
        if (!isMainAgentWorkstream(message) || !PROGRESS_TYPES.has(message.type)) continue;
        if (agentMessageDisplayRole(message) === 'thinking') continue;
        if (typeof message.message === 'string' && message.message.trim()) return message;
    }
    return undefined;
}

export function readAgentConversationState(
    messages: readonly AgentMessage[],
    runStatus: string,
): AgentConversationState {
    if (isEndedAgentRunStatus(runStatus)) return 'ended';
    return trackAgentConversation(messages).state;
}
