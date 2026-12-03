import { describe, expect, it } from 'vitest';
import { agentConversationEntry, lastAgentActivity, readAgentConversationState } from './agent-conversation.js';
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

describe('lastAgentActivity', () => {
    it('skips the transient thinking marker', () => {
        const step = message(AgentMessageType.UPDATE, 'Running the checks');
        const thinking = message(AgentMessageType.THOUGHT, 'Thinking...', { details: { display_role: 'thinking' } });
        expect(lastAgentActivity([step, thinking])).toBe(step);
    });
});
