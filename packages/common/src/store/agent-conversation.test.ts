import { describe, expect, it } from 'vitest';
import { agentConversationEntry, lastAgentActivity, readAgentConversationState } from './agent-conversation.js';
import { approvalDecidedEvent, inputAnsweredEvent, inputClosedEvent } from './agent-message-events.js';
import { AGENT_BUDGET_STATUS_ALLOCATED, AGENT_BUDGET_STATUS_AWAITING } from './signals.js';
import { type AgentMessage, AgentMessageType } from './workflow.js';

const message = (type: AgentMessageType, text: string, extra: Partial<AgentMessage> = {}): AgentMessage =>
    ({ timestamp: 1, workflow_run_id: 'run', type, message: text, ...extra }) as AgentMessage;

describe('agentConversationEntry', () => {
    it("reads the user's message and the agent's answer", () => {
        expect(agentConversationEntry(message(AgentMessageType.QUESTION, 'Where is the work?'))).toMatchObject({
            speaker: 'User',
        });
        expect(agentConversationEntry(message(AgentMessageType.ANSWER, 'Done.'))).toMatchObject({ speaker: 'Agent' });
        expect(agentConversationEntry(message(AgentMessageType.REQUEST_INPUT, 'Which colour?'))).toMatchObject({
            speaker: 'Agent asks',
        });
    });

    // An agent that answers a message while it goes on working says so with its next tool call: a THOUGHT whose
    // display role is the tool preamble. That is its reply, not a thought of its own.
    it('reads what the agent says with a tool call as its reply, and leaves its reasoning out', () => {
        const preamble = message(AgentMessageType.THOUGHT, 'Les pages sont écrites ; je lance les contrôles.', {
            details: { display_role: 'tool_preamble' },
        });
        expect(agentConversationEntry(preamble)).toEqual({
            timestamp: 1,
            speaker: 'Agent',
            text: 'Les pages sont écrites ; je lance les contrôles.',
        });
        for (const role of ['reasoning', 'thinking', undefined]) {
            const thought = message(AgentMessageType.THOUGHT, 'Let me look at the routes.', {
                details: role ? { display_role: role } : {},
            });
            expect(agentConversationEntry(thought), String(role)).toBeUndefined();
        }
    });

    it("leaves out a sub-agent's messages and progress", () => {
        expect(
            agentConversationEntry(message(AgentMessageType.ANSWER, 'Sub-agent result', { workstream_id: 'ws-1' })),
        ).toBeUndefined();
        expect(
            agentConversationEntry(message(AgentMessageType.UPDATE, 'Updating 3 tasks of our plan.')),
        ).toBeUndefined();
    });
});

describe('readAgentConversationState', () => {
    it('is working after the user wrote, and waits once the agent idles or asks', () => {
        const asked = message(AgentMessageType.QUESTION, 'Where is the work?');
        expect(readAgentConversationState([asked], 'running')).toBe('working');
        expect(readAgentConversationState([asked, message(AgentMessageType.IDLE, '')], 'running')).toBe(
            'waiting_for_message',
        );
        expect(
            readAgentConversationState(
                [asked, message(AgentMessageType.REQUEST_INPUT, 'Which colour?'), message(AgentMessageType.IDLE, '')],
                'running',
            ),
        ).toBe('waiting_for_answer');
        expect(readAgentConversationState([asked], 'completed')).toBe('ended');
    });

    it('waits for budget while the run is paused on it, whatever the user writes, until budget is added', () => {
        const asked = message(AgentMessageType.QUESTION, 'Migrate my app.');
        const paused = message(AgentMessageType.IDLE, 'Run budget exhausted.', {
            details: { status_reason: AGENT_BUDGET_STATUS_AWAITING },
        });
        const nudge = message(AgentMessageType.QUESTION, 'Please continue.');
        const progress = message(AgentMessageType.UPDATE, 'Run budget usage updated.');
        expect(readAgentConversationState([asked, paused], 'running')).toBe('waiting_for_budget');
        expect(readAgentConversationState([asked, paused, nudge, progress], 'running')).toBe('waiting_for_budget');
        const resumed = message(AgentMessageType.UPDATE, 'Budget increased. Resuming.', {
            details: { status_reason: AGENT_BUDGET_STATUS_ALLOCATED },
        });
        expect(readAgentConversationState([asked, paused, nudge, resumed], 'running')).toBe('working');
        expect(readAgentConversationState([asked, paused], 'completed')).toBe('ended');
    });
});

describe('a prompt that closes', () => {
    const ask = (request_id: string, details: Record<string, unknown> = {}) =>
        message(AgentMessageType.REQUEST_INPUT, 'Which colour?', { details: { request_id, ...details } });
    const approve = (request_id: string) =>
        ask(request_id, { tool_approval: { tool_name: 'execute_shell', approval_key: 'k' } });
    const allowed = approvalDecidedEvent({ request_id: 'a', tool_use_id: 'a', origin: 'user_allowed' });
    const update = (details: Record<string, unknown>) => message(AgentMessageType.UPDATE, 'Update', { details });
    const answer = (request_id?: string) =>
        message(AgentMessageType.QUESTION, 'Blue', {
            details: request_id ? { request_input_response: { request_id } } : {},
        });
    const idle = message(AgentMessageType.IDLE, 'Waiting');
    const state = (...messages: AgentMessage[]) => readAgentConversationState(messages, 'running');

    it('puts the agent back to work when it expired, was answered or was decided', () => {
        const events = [
            inputClosedEvent({ request_id: 'a', reason: 'timeout' }),
            inputAnsweredEvent({ request_id: 'a', outcome: 'answered' }),
            allowed,
        ];
        for (const event of events) {
            const prompt = event === allowed ? approve('a') : ask('a');
            expect(state(prompt, update({ event })), event.type).toBe('working');
            expect(state(prompt, update({ event }), idle), event.type).toBe('waiting_for_message');
        }
    });

    it('puts the agent back to work in a run recorded before the events, when the call that asked ended', () => {
        const ended = { tool: 'ask_user', tool_event: 'completed' };
        expect(state(ask('a'), update({ ...ended, tool_use_id: 'a' }))).toBe('working');
        expect(state(ask('a'), update({ ...ended, tool_event: 'failed', tool_use_id: 'a' }))).toBe('working');
        expect(state(ask('a'), update({ ...ended, tool_use_id: 'other' }))).toBe('waiting_for_answer');
        expect(
            state(
                approve('a'),
                update({
                    request_id: 'a',
                    approval_decision: 'auto_approved',
                    approval_request: { approval_key: 'k' },
                }),
            ),
        ).toBe('working');
    });

    it('keeps waiting while another prompt is open', () => {
        const closed = update({ event: inputClosedEvent({ request_id: 'a', reason: 'timeout' }) });
        expect(state(ask('a'), ask('b'), closed)).toBe('waiting_for_answer');
        expect(state(ask('a'), ask('b'), answer('a'))).toBe('waiting_for_answer');
        expect(state(ask('a'), ask('b'), answer('a'), answer('b'))).toBe('working');
        // An answer that names no prompt goes to the call that waits first.
        expect(state(ask('a'), ask('b'), answer())).toBe('waiting_for_answer');
        expect(state(ask('a'), ask('b'), answer(), answer())).toBe('working');
        // Once the agent waits for a message, no call waits for an answer: the message starts it again.
        expect(state(ask('a'), ask('b'), idle, answer())).toBe('working');
    });

    it('closes one prompt for an answer whose event comes before its message', () => {
        const reply = (ack?: string) => message(AgentMessageType.QUESTION, 'Blue', { details: ack ? { ack } : {} });
        const answered = (request_id: string, ...answer_acks: string[]) =>
            update({
                event: inputAnsweredEvent({
                    request_id,
                    outcome: 'answered',
                    ...(answer_acks.length > 0 ? { answer_acks } : {}),
                }),
            });
        const asked = [ask('a'), ask('b')];
        expect(state(...asked, answered('a', 'x'), reply('x'))).toBe('waiting_for_answer');
        expect(state(...asked, answered('a', 'x', 'y'), reply('x'), reply('y'))).toBe('waiting_for_answer');
        expect(state(...asked, answered('a'), reply())).toBe('waiting_for_answer');
        expect(state(...asked, answered('a'), answer('a'))).toBe('waiting_for_answer');
        // The next answer is for the other prompt.
        expect(state(...asked, answered('a', 'x'), reply('x'), reply('z'))).toBe('working');
        expect(state(...asked, answered('a'), reply(), reply())).toBe('working');
    });

    it('keeps a connection prompt open after its tool returned', () => {
        const connect = ask('a', { ux: { mcp_connect: { name: 'mail' } } });
        const returned = update({ tool: 'connect', tool_event: 'completed', tool_use_id: 'a' });
        expect(state(connect, returned, idle)).toBe('waiting_for_answer');
        expect(state(connect, returned, idle, answer('a'))).toBe('working');
        expect(state(connect, returned, ask('b'), answer('b'))).toBe('working');
        // The decision on the call that asked to connect has the same id, and can come after the prompt.
        expect(state(approve('a'), connect, update({ event: allowed }))).toBe('waiting_for_answer');
    });

    it('leaves the state alone when the prompt it closes is not open', () => {
        const closed = update({ event: inputClosedEvent({ request_id: 'a', reason: 'timeout' }) });
        expect(state(idle, closed)).toBe('waiting_for_message');
    });
});

describe('lastAgentActivity', () => {
    it('skips the transient thinking marker', () => {
        const step = message(AgentMessageType.UPDATE, 'Running the checks');
        const thinking = message(AgentMessageType.THOUGHT, 'Thinking...', { details: { display_role: 'thinking' } });
        expect(lastAgentActivity([step, thinking])).toBe(step);
    });
});
