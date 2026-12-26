import { AgentConversationTracker, type AgentMessage, AgentMessageType } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { conversationStateLine, followConversation, readConversationMessages } from './conversation.js';

const RUN = '0123456789abcdef01234567';

function message(type: AgentMessageType, timestamp: number, text: string): AgentMessage {
    return { type, timestamp, message: text } as AgentMessage;
}

/** A feed that grows: each read returns what has been posted by then, after `since`, as the server does. */
function feed(posts: AgentMessage[][]) {
    let read = 0;
    const retrieveMessages = vi.fn(async (_id: string, since?: number) => {
        const posted = posts.slice(0, ++read).flat();
        return posted.filter((entry) => since === undefined || entry.timestamp > since);
    });
    return { retrieveMessages, retrieve: vi.fn(async () => ({ status: 'running' as const })) };
}

describe('readConversationMessages', () => {
    it('returns the feed oldest first, whatever order it came in', async () => {
        const agents = {
            retrieveMessages: vi.fn(async () => [
                message(AgentMessageType.IDLE, 3000, 'Waiting'),
                message(AgentMessageType.ANSWER, 2000, 'Done'),
            ]),
        };
        expect((await readConversationMessages(agents, RUN)).map((entry) => entry.timestamp)).toEqual([2000, 3000]);
    });
});

describe('followConversation', () => {
    // Two messages of one millisecond, the second posted after the first was read.
    it('keeps a message posted in the same millisecond as one already read', async () => {
        const agents = feed([
            [message(AgentMessageType.ANSWER, 5000, 'First part')],
            [message(AgentMessageType.ANSWER, 5000, 'Second part')],
            [message(AgentMessageType.IDLE, 6000, 'Waiting for your command...')],
        ]);
        const said: string[] = [];
        const result = await followConversation(agents, RUN, {
            since: 4000,
            conversation: new AgentConversationTracker('working'),
            deadline: Date.now() + 10_000,
            pollIntervalMs: 0,
            onEntry: (entry) => said.push(entry.text),
        });
        expect(said).toEqual(['First part', 'Second part']);
        expect(result.state).toBe('waiting_for_message');
    });

    // A run paused on its budget queues the message: the follow returns at once instead of waiting for a reply.
    it('returns at once when the message reaches a run paused on its budget, and says how to go on', async () => {
        const echo = {
            ...message(AgentMessageType.QUESTION, 7000, 'Please continue.'),
            details: { ack: 'client-1' },
        } as AgentMessage;
        const agents = feed([[echo]]);
        const result = await followConversation(agents, RUN, {
            since: 6000,
            conversation: new AgentConversationTracker('waiting_for_budget'),
            sent: { clientMessageId: 'client-1', text: 'Please continue.' },
            deadline: Date.now() + 10_000,
            pollIntervalMs: 0,
            onEntry: () => {},
        });
        expect(result).toMatchObject({ delivered: true, state: 'waiting_for_budget' });
        expect(agents.retrieve).not.toHaveBeenCalled();
        expect(conversationStateLine(RUN, result.state, 'running', undefined)).toContain(
            `agents add-budget ${RUN} --tokens <tokens>`,
        );
    });

    it('sees a pause posted just before the echo of the message', async () => {
        const paused = {
            ...message(AgentMessageType.IDLE, 6500, 'Run budget exhausted.'),
            details: { status_reason: 'awaiting_budget' },
        } as AgentMessage;
        const echo = {
            ...message(AgentMessageType.QUESTION, 7000, 'Please continue.'),
            details: { ack: 'client-1' },
        } as AgentMessage;
        const result = await followConversation(feed([[paused, echo]]), RUN, {
            since: 6000,
            conversation: new AgentConversationTracker('working'),
            sent: { clientMessageId: 'client-1', text: 'Please continue.' },
            deadline: Date.now() + 10_000,
            pollIntervalMs: 0,
            onEntry: () => {},
        });
        expect(result).toMatchObject({ delivered: true, state: 'waiting_for_budget' });
    });

    it('does not read again what was posted in the millisecond of `since`', async () => {
        const agents = feed([
            [message(AgentMessageType.ANSWER, 4000, 'Earlier turn'), message(AgentMessageType.IDLE, 4500, 'Waiting')],
        ]);
        const said: string[] = [];
        await followConversation(agents, RUN, {
            since: 4000,
            conversation: new AgentConversationTracker('working'),
            deadline: Date.now() + 10_000,
            pollIntervalMs: 0,
            onEntry: (entry) => said.push(entry.text),
        });
        expect(said).toEqual([]);
        expect(agents.retrieveMessages).toHaveBeenCalledWith(RUN, 4000, { timeoutMs: 30_000 });
    });

    it('returns by the deadline when a read never answers in time', async () => {
        const timeout = Object.assign(new Error('Failed to connect to server: The operation timed out'), {
            payload: { name: 'TimeoutError' },
        });
        const agents = {
            retrieveMessages: vi.fn(async () => {
                throw timeout;
            }),
            retrieve: vi.fn(async () => ({ status: 'running' as const })),
        };
        const result = await followConversation(agents, RUN, {
            since: 4000,
            conversation: new AgentConversationTracker('working'),
            deadline: Date.now() - 1,
            onEntry: () => undefined,
        });
        expect(result.state).toBe('working');
        expect(agents.retrieveMessages).toHaveBeenCalledTimes(1);
    });
});
