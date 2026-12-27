import { describe, expect, it } from 'vitest';
import {
    approvalDecidedEvent,
    closedAgentRequestId,
    inputAnsweredEvent,
    inputClosedEvent,
    readAgentMessageEvent,
} from './agent-message-events.js';
import { type AgentMessage, AgentMessageType, toAgentMessage, toCompactMessage } from './workflow.js';

const message = (type: AgentMessageType, details?: Record<string, unknown>): AgentMessage => ({
    timestamp: 1,
    workflow_run_id: 'run',
    type,
    message: 'text',
    details: details as AgentMessage['details'],
});
const read = (type: AgentMessageType, details?: Record<string, unknown>) =>
    readAgentMessageEvent(message(type, details));

const approvalPrompt = {
    request_id: 'call-1',
    tool_approval: {
        tool_name: 'execute_shell',
        tool_title: 'Execute shell',
        action_summary: 'Run a command',
        target: 'ls',
        approval_key: 'execute_shell:ls',
        input: { command: 'ls' },
        annotations: {},
        supports_edit: true,
    },
    ux: { variant: 'warning' },
};
const plan = [{ id: 1, goal: 'Read the file' }];
const batch = {
    batch_id: 'b',
    tool_name: 'fetch_document',
    total: 1,
    completed: 0,
    succeeded: 0,
    failed: 0,
    items: [{ id: 'a', status: 'running' }],
    started_at: 1,
};
const files = { batch_id: 'b', files: [], pending_count: 1, ready_count: 0, error_count: 0 };

describe('readAgentMessageEvent', () => {
    // Each older message, and the event it must read as. A message that carries the event itself reads the same.
    const cases: [string, AgentMessageType, Record<string, unknown>, Record<string, unknown>][] = [
        [
            'an approval prompt',
            AgentMessageType.REQUEST_INPUT,
            approvalPrompt,
            {
                type: 'approval.requested',
                request_id: 'call-1',
                tool_use_id: 'call-1',
                tool_name: 'execute_shell',
                tool_title: 'Execute shell',
                approval_key: 'execute_shell:ls',
                summary: 'Run a command',
                target: 'ls',
                input: { command: 'ls' },
                supports_edit: true,
                ux: { variant: 'warning' },
            },
        ],
        [
            'a question, though a tool asked it',
            AgentMessageType.REQUEST_INPUT,
            { request_id: 'call-2', tool: 'ask_user', tool_event: 'progress', tool_use_id: 'call-2', ux: {} },
            { type: 'input.requested', request_id: 'call-2', kind: 'question', tool_use_id: 'call-2', ux: {} },
        ],
        [
            'a connection prompt',
            AgentMessageType.REQUEST_INPUT,
            { request_id: 'call-3', ux: { mcp_connect: { name: 'mail' } } },
            {
                type: 'input.requested',
                request_id: 'call-3',
                kind: 'mcp_connect',
                ux: { mcp_connect: { name: 'mail' } },
            },
        ],
        [
            'a prompt the reviewer allowed',
            AgentMessageType.UPDATE,
            {
                request_id: 'call-1',
                approval_decision: 'auto_approved',
                approval_release_reason: 'reviewer_allowed',
                approval_request: { approval_key: 'execute_shell:ls' },
            },
            {
                type: 'approval.decided',
                request_id: 'call-1',
                tool_use_id: 'call-1',
                outcome: 'allowed',
                origin: 'reviewer_allowed',
            },
        ],
        [
            'a prompt released by a mode change',
            AgentMessageType.UPDATE,
            {
                request_id: 'call-1',
                approval_decision: 'auto_approved',
                approval_release_reason: 'approval_mode_change',
                approval_request: { approval_key: 'execute_shell:ls' },
            },
            {
                type: 'approval.decided',
                request_id: 'call-1',
                tool_use_id: 'call-1',
                outcome: 'allowed',
                origin: 'mode_change',
            },
        ],
        [
            'a tool that ended',
            AgentMessageType.UPDATE,
            { tool: 'web_fetch', tool_event: 'completed', tool_use_id: 'c', tool_run_id: 'r', tool_iteration: 2 },
            { type: 'tool.completed', tool_name: 'web_fetch', tool_use_id: 'c', tool_run_id: 'r', iteration: 2 },
        ],
        [
            'a tool that failed, from its status alone',
            AgentMessageType.ERROR,
            { tool: 'web_fetch', tool_status: 'error', duration_ms: 5 },
            { type: 'tool.failed', tool_name: 'web_fetch', duration_ms: 5 },
        ],
        [
            'a warning of a running tool',
            AgentMessageType.WARNING,
            { tool: 'web_fetch', tool_status: 'warning' },
            { type: 'tool.progress', tool_name: 'web_fetch' },
        ],
        ['a plan', AgentMessageType.PLAN, { plan }, { type: 'plan.updated', plan }],
        ['a batch', AgentMessageType.BATCH_PROGRESS, batch, { type: 'batch.progress', ...batch }],
        [
            'the attached files',
            AgentMessageType.SYSTEM,
            { system_type: 'file_processing', ...files },
            { type: 'files.updated', ...files },
        ],
    ];

    it.each(cases)('reads %s the same from an older message and from its event', (_name, type, details, event) => {
        expect(read(type, details)).toEqual(event);
        expect(read(type, { event })).toEqual(event);
        // As stored and streamed.
        expect(readAgentMessageEvent(toAgentMessage(toCompactMessage(message(type, { event }))))).toEqual(event);
    });

    it('reads nothing from plain text, a preamble or a prompt without an id', () => {
        expect(read(AgentMessageType.ANSWER)).toBeUndefined();
        expect(read(AgentMessageType.THOUGHT, { tool: 'web_fetch', display_role: 'tool_preamble' })).toBeUndefined();
        expect(read(AgentMessageType.REQUEST_INPUT, {})).toBeUndefined();
    });

    it('falls back to the older fields for an event it does not know or cannot use', () => {
        const tool = { tool: 'web_fetch', tool_event: 'started' };
        const started = { type: 'tool.started', tool_name: 'web_fetch' };
        expect(read(AgentMessageType.UPDATE, { event: { type: 'future.thing' } })).toBeUndefined();
        expect(read(AgentMessageType.UPDATE, { event: { type: 'constructor' } })).toBeUndefined();
        expect(read(AgentMessageType.UPDATE, { event: { type: 'input.answered' } })).toBeUndefined();
        expect(read(AgentMessageType.UPDATE, { ...tool, event: { type: 'future.thing' } })).toEqual(started);
    });

    it('reads the cancellation of a sub-agent only from its event, not from the status beside it', () => {
        const event = { type: 'workstream.canceling', launch_id: 'launch-1', workstream_id: 'pricing' };
        expect(read(AgentMessageType.UPDATE, { event, status: 'canceling', launch_id: 'launch-1' })).toEqual(event);
        expect(read(AgentMessageType.UPDATE, { status: 'canceling', launch_id: 'launch-1' })).toBeUndefined();
        expect(read(AgentMessageType.UPDATE, { event: { ...event, launch_id: undefined } })).toBeUndefined();
    });

    it('keeps the fields that a later version added to a known event', () => {
        const event = { type: 'input.closed', request_id: 'r', reason: 'timeout', later: 1 };
        expect(read(AgentMessageType.UPDATE, { event })).toEqual(event);
    });
});

describe('approvalDecidedEvent', () => {
    it.each([
        ['user_allowed', 'allowed', 'once'],
        ['user_allowed_for_run', 'allowed', 'run'],
        ['reviewer_allowed', 'allowed', undefined],
        ['mode_change', 'allowed', undefined],
        ['user_denied', 'denied', undefined],
        ['user_denied_with_feedback', 'denied', undefined],
        ['user_interrupted', 'interrupted', undefined],
        ['timeout', 'expired', undefined],
    ] as const)('reads %s as %s', (origin, outcome, scope) => {
        const event = approvalDecidedEvent({ request_id: 'r', tool_use_id: 'r', origin });
        expect(event).toEqual({
            type: 'approval.decided',
            request_id: 'r',
            tool_use_id: 'r',
            origin,
            outcome,
            ...(scope && { scope }),
        });
    });
});

describe('closedAgentRequestId', () => {
    it('names the prompt that a decision, a reply or an expiry closes', () => {
        const events = [
            approvalDecidedEvent({ request_id: 'r', tool_use_id: 'r', origin: 'timeout' }),
            inputAnsweredEvent({ request_id: 'r', outcome: 'answered' }),
            inputClosedEvent({ request_id: 'r', reason: 'timeout' }),
        ];
        for (const event of events) {
            expect(closedAgentRequestId(message(AgentMessageType.UPDATE, { event }))).toBe('r');
        }
        expect(closedAgentRequestId(message(AgentMessageType.REQUEST_INPUT, approvalPrompt))).toBeUndefined();
        expect(closedAgentRequestId(message(AgentMessageType.UPDATE, { tool: 'x', tool_event: 'failed' }))).toBe(
            undefined,
        );
    });
});
