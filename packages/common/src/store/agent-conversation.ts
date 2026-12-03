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
    | 'working'
    | 'waiting_for_message'
    | 'waiting_for_answer'
    | 'waiting_for_budget'
    | 'ended';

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
    return messages.reduce<AgentConversationState>(nextAgentConversationState, 'working');
}
