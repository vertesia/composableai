import {
    type AgentMessage,
    type AgentMessageEvent,
    AgentMessageType,
    approvalDecidedEvent,
    inputAnsweredEvent,
    inputClosedEvent,
} from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import { withoutRepeatedClosingEvents } from './closingEventRows';
import {
    clearRequestInputIdAnsweredForSession,
    getAnsweredRequestInputKeys,
    getAnsweredToolApprovalRequestInputKeys,
    getHiddenToolApprovalAnswerKeys,
    getPendingRequestInputMessage,
    getRequestInputMessageKey,
    getRequestInputResponseIdFromMetadata,
    getRequestInputResponseMetadata,
    getRequestInputSessionId,
    getResolvedToolApprovalKeys,
    getToolApprovalEditConfig,
    getToolApprovalEditResponseMetadata,
    getToolApprovalResponseMetadata,
    isRequestInputAnsweredForSession,
    isRequestInputResolvedByToolApprovalEvent,
    markRequestInputIdAnsweredForSession,
    TOOL_APPROVAL_REDACTED_PLACEHOLDER,
    validateToolApprovalEdit,
} from './requestInputMessages';

const APPROVAL_KEY = 'create_interaction:name:JDE AR Payment Processing Agent';

function makeApprovalRequest(): AgentMessage {
    return {
        timestamp: 1,
        type: AgentMessageType.REQUEST_INPUT,
        message: 'Approve Create a new draft interaction: JDE AR Payment Processing Agent?',
        workstream_id: 'main',
        details: {
            tool_approval: { tool_name: 'create_interaction', approval_key: APPROVAL_KEY },
            ux: { options: [{ id: 'allow_once' }, { id: 'allow_for_run' }, { id: 'deny' }] },
        },
    } as unknown as AgentMessage;
}

function makeApprovalRequestForToolUse(toolUseId: string): AgentMessage {
    const request = makeApprovalRequest();
    return {
        ...request,
        details: { ...(request.details as Record<string, unknown>), request_id: toolUseId },
    } as unknown as AgentMessage;
}

function makeApprovalReleasedMessage(toolUseId: string, timestamp: number): AgentMessage {
    return {
        timestamp,
        type: AgentMessageType.UPDATE,
        message: 'Approval reviewer allowed Create a new draft interaction.',
        workstream_id: 'main',
        details: {
            request_id: toolUseId,
            approval_decision: 'auto_approved',
            approval_release_reason: 'reviewer_allowed',
            approval_request: { tool_name: 'create_interaction', approval_key: APPROVAL_KEY },
        },
    } as unknown as AgentMessage;
}

function makeApprovalDeniedMessage(toolUseId: string, decision: string, timestamp: number): AgentMessage {
    return {
        timestamp,
        type: AgentMessageType.THOUGHT,
        message: 'User declined to use Create a new draft interaction.',
        workstream_id: 'main',
        details: {
            tool_use_id: toolUseId,
            tool_status: 'error',
            tool_event: 'failed',
            approval_decision: decision,
            approval_request: { tool_name: 'create_interaction', approval_key: APPROVAL_KEY },
        },
    } as unknown as AgentMessage;
}

function makeUserAnswer(message: string, metadata?: Record<string, unknown>): AgentMessage {
    return {
        timestamp: 2,
        type: AgentMessageType.QUESTION,
        message,
        workstream_id: 'main',
        details: metadata ? { metadata } : undefined,
    } as unknown as AgentMessage;
}

describe('getToolApprovalResponseMetadata', () => {
    it('builds structured response metadata for approval options', () => {
        expect(getToolApprovalResponseMetadata(makeApprovalRequest(), 'allow_for_run')).toEqual({
            tool_approval_response: { decision: 'allow_for_run', approval_key: APPROVAL_KEY },
        });
    });

    it('returns undefined for prompts that are not tool approvals', () => {
        const plainPrompt = {
            timestamp: 1,
            type: AgentMessageType.REQUEST_INPUT,
            message: 'Which environment?',
            workstream_id: 'main',
            details: { ux: { options: [{ id: 'staging' }, { id: 'production' }] } },
        } as unknown as AgentMessage;
        expect(getToolApprovalResponseMetadata(plainPrompt, 'staging')).toBeUndefined();
    });

    it('returns undefined for unknown option ids', () => {
        expect(getToolApprovalResponseMetadata(makeApprovalRequest(), 'staging')).toBeUndefined();
    });
});

describe('getAnsweredToolApprovalRequestInputKeys', () => {
    it('treats a bare option answer as answered', () => {
        const request = makeApprovalRequest();
        const answer = makeUserAnswer('allow_for_run');
        const answered = getAnsweredToolApprovalRequestInputKeys([request, answer]);
        expect(answered.has(getRequestInputMessageKey(request))).toBe(true);
    });

    it('treats a metadata-carrying answer as answered regardless of its text', () => {
        const request = makeApprovalRequest();
        const answer = makeUserAnswer('Allow this action for this run\n\nUploaded artifacts:\n[a.png](artifact:a)', {
            tool_approval_response: { decision: 'allow_for_run', approval_key: APPROVAL_KEY },
        });
        const answered = getAnsweredToolApprovalRequestInputKeys([request, answer]);
        expect(answered.has(getRequestInputMessageKey(request))).toBe(true);
    });

    it('does not treat unrelated prose as an approval answer', () => {
        const request = makeApprovalRequest();
        const answer = makeUserAnswer('please proceed\n\nUploaded artifacts:\n[a.png](artifact:a)');
        const answered = getAnsweredToolApprovalRequestInputKeys([request, answer]);
        expect(answered.size).toBe(0);
    });
});

describe('request input correlation', () => {
    it('does not apply session acknowledgement to non-request-input messages with the same id', () => {
        const agentRunId = 'agent-run-1';
        const requestId = 'request-1';
        const request = {
            ...makeApprovalRequest(),
            details: { request_id: requestId, ux: { options: [{ id: 'allow_once' }] } },
        };
        const unrelatedMessage = {
            ...makeUserAnswer('Still working'),
            details: { request_id: requestId },
        };

        markRequestInputIdAnsweredForSession(agentRunId, requestId);

        expect(isRequestInputAnsweredForSession(agentRunId, request)).toBe(true);
        expect(isRequestInputAnsweredForSession(agentRunId, unrelatedMessage)).toBe(false);

        clearRequestInputIdAnsweredForSession(agentRunId, requestId);
    });

    it('correlates a persisted response to the matching request id', () => {
        const firstRequest = {
            ...makeApprovalRequest(),
            details: { request_id: 'request-1', ux: { options: [{ id: 'red', label: 'Red' }] } },
        };
        const secondRequest = {
            ...makeApprovalRequest(),
            timestamp: 2,
            details: { request_id: 'request-2', ux: { options: [{ id: 'blue', label: 'Blue' }] } },
        };
        const answer = {
            ...makeUserAnswer('red'),
            timestamp: 3,
            details: { request_input_response: { request_id: 'request-1' } },
        };

        const answered = getAnsweredRequestInputKeys([firstRequest, secondRequest, answer]);

        expect(answered.has(getRequestInputMessageKey(firstRequest))).toBe(true);
        expect(answered.has(getRequestInputMessageKey(secondRequest))).toBe(false);
        expect(getPendingRequestInputMessage([firstRequest, secondRequest, answer])).toBe(secondRequest);
    });

    it.each([
        ['names the question', { request_input_response: { request_id: 'request-1' } }],
        ['is only the next message', {}],
    ])('still asks a question whose answer was not sent, when the answer %s', (_label, details) => {
        const request = {
            ...makeApprovalRequest(),
            details: { request_id: 'request-1', ux: { options: [{ id: 'red', label: 'Red' }] } },
        };
        const answer = { ...makeUserAnswer('red'), timestamp: 2, details };
        const unsent = { ...answer, details: { ...details, _optimistic: true, _deliveryStatus: 'failed' as const } };

        expect(getPendingRequestInputMessage([request, answer])).toBeUndefined();
        expect(getPendingRequestInputMessage([request, unsent])).toBe(request);
    });

    it('does not count a denial that was not sent as the answer to an approval', () => {
        const request = makeApprovalRequest();
        const denial = makeUserAnswer('deny');
        const unsent = { ...denial, details: { _optimistic: true, _deliveryStatus: 'failed' as const } };

        expect(getAnsweredToolApprovalRequestInputKeys([request, denial]).size).toBe(1);
        expect(getAnsweredToolApprovalRequestInputKeys([request, unsent]).size).toBe(0);
        expect(getHiddenToolApprovalAnswerKeys([request, denial]).size).toBe(1);
        expect(getHiddenToolApprovalAnswerKeys([request, unsent]).size).toBe(0);
    });

    it('adds the request id without discarding existing response metadata', () => {
        const request = {
            ...makeApprovalRequest(),
            details: { request_id: 'request-1', ux: { options: [{ id: 'red', label: 'Red' }] } },
        };

        expect(getRequestInputResponseMetadata(request, { source: 'free-response' })).toEqual({
            source: 'free-response',
            request_input_response: { request_id: 'request-1' },
        });
    });

    it('does not let an earlier response resolve a later prompt that reused its request id', () => {
        const firstRequest = {
            ...makeApprovalRequest(),
            details: { request_id: 'reused-request', ux: { options: [{ id: 'allow_once' }] } },
        };
        const firstAnswer = {
            ...makeUserAnswer('allow_once'),
            details: { request_input_response: { request_id: 'reused-request' } },
        };
        const secondRequest = {
            ...makeApprovalRequest(),
            timestamp: 3,
            details: { request_id: 'reused-request', ux: { options: [{ id: 'allow_once' }] } },
        };

        const answered = getAnsweredRequestInputKeys([firstRequest, firstAnswer, secondRequest]);

        expect(answered.has(getRequestInputMessageKey(firstRequest))).toBe(true);
        expect(answered.has(getRequestInputMessageKey(secondRequest))).toBe(false);
        expect(getPendingRequestInputMessage([firstRequest, firstAnswer, secondRequest])).toBe(secondRequest);
    });

    it('stops asking once the workflow releases the approval without a user answer', () => {
        const request = makeApprovalRequestForToolUse('write-1');
        const released = makeApprovalReleasedMessage('write-1', 3);

        expect(getPendingRequestInputMessage([request])).toBe(request);
        expect(getPendingRequestInputMessage([request, released])).toBeUndefined();
    });

    it('keeps asking for a later request that reuses a released approval key', () => {
        // Approval keys are `tool_name:target`, so the same action repeats across turns: a release
        // must resolve the request it answered, not every prompt that shares its key.
        const firstRequest = makeApprovalRequestForToolUse('write-1');
        const released = makeApprovalReleasedMessage('write-1', 3);
        const laterRequest = { ...makeApprovalRequestForToolUse('write-2'), timestamp: 4 };

        expect(getPendingRequestInputMessage([firstRequest, released, laterRequest])).toBe(laterRequest);
    });

    it('keeps asking for the retried call after a decline with feedback', () => {
        // The denial resolves the prompt it answered; the agent then retries the same tool on the same
        // target, which posts a new prompt with the same approval key that must still be shown.
        const firstRequest = makeApprovalRequestForToolUse('write-1');
        const feedback = makeUserAnswer('Use a different name', {
            request_input_response: { request_id: 'write-1' },
            tool_approval_response: {
                decision: 'deny_with_feedback',
                approval_key: APPROVAL_KEY,
                request_id: 'write-1',
            },
        });
        const denied = makeApprovalDeniedMessage('write-1', 'denied_with_feedback', 3);
        const retriedRequest = { ...makeApprovalRequestForToolUse('write-2'), timestamp: 4 };

        expect(getPendingRequestInputMessage([firstRequest, feedback, denied])).toBeUndefined();
        expect(getPendingRequestInputMessage([firstRequest, feedback, denied, retriedRequest])).toBe(retriedRequest);
    });

    it('closes earlier prompts for a denied approval key that carry no request id', () => {
        const legacyRequest = makeApprovalRequest();
        const denied = makeApprovalDeniedMessage('write-1', 'denied', 3);
        const laterLegacyRequest = { ...makeApprovalRequest(), timestamp: 4 };

        const resolved = getResolvedToolApprovalKeys([legacyRequest, denied, laterLegacyRequest]);
        expect(isRequestInputResolvedByToolApprovalEvent(legacyRequest, resolved)).toBe(true);
        expect(isRequestInputResolvedByToolApprovalEvent(laterLegacyRequest, resolved)).toBe(false);
    });

    it('reads a request id from response metadata', () => {
        expect(
            getRequestInputResponseIdFromMetadata({
                request_input_response: { request_id: 'request-1' },
            }),
        ).toBe('request-1');
        expect(getRequestInputResponseIdFromMetadata({ request_input_response: {} })).toBeUndefined();
    });
});

describe('prompts closed by an event', () => {
    const update = (details: Record<string, unknown>, timestamp = 2): AgentMessage => ({
        timestamp,
        workflow_run_id: 'run',
        type: AgentMessageType.UPDATE,
        message: 'text',
        workstream_id: 'main',
        details,
    });
    const closing = (event: AgentMessageEvent) => update({ event });
    const question = (ux: Record<string, unknown> = { options: [] }): AgentMessage => ({
        ...update({ request_id: 'q', ux }, 1),
        type: AgentMessageType.REQUEST_INPUT,
    });
    const decided = (origin: Parameters<typeof approvalDecidedEvent>[0]['origin']) =>
        closing(approvalDecidedEvent({ request_id: 'call', tool_use_id: 'call', origin }));
    const failed = update({ tool: 'create_interaction', tool_event: 'failed', tool_use_id: 'call' }, 3);

    it('stops asking a question that was answered elsewhere or expired', () => {
        expect(getPendingRequestInputMessage([question()])).toBeDefined();
        const answered = closing(inputAnsweredEvent({ request_id: 'q', outcome: 'answered' }));
        const expired = closing(inputClosedEvent({ request_id: 'q', reason: 'timeout' }));
        const other = closing(inputClosedEvent({ request_id: 'other', reason: 'timeout' }));
        expect(getPendingRequestInputMessage([question(), answered])).toBeUndefined();
        expect(getPendingRequestInputMessage([question(), expired])).toBeUndefined();
        expect(getPendingRequestInputMessage([question(), other])).toBeDefined();
    });

    it('stops asking a question of an older run whose call ended, but not a connection prompt', () => {
        const ended = update({ tool: 'ask_user', tool_event: 'completed', tool_use_id: 'q' });
        const connect = question({ mcp_connect: { name: 'mail' } });
        expect(getPendingRequestInputMessage([question(), ended])).toBeUndefined();
        expect(getPendingRequestInputMessage([connect, ended])).toBeDefined();
    });

    it('stops asking for a decided approval, and still asks for a later one of the same action', () => {
        const prompt = makeApprovalRequestForToolUse('call');
        const later = makeApprovalRequestForToolUse('call-2');
        for (const origin of ['user_allowed', 'timeout', 'user_interrupted'] as const) {
            expect(getPendingRequestInputMessage([prompt, decided(origin)]), origin).toBeUndefined();
        }
        expect(getPendingRequestInputMessage([prompt, decided('timeout'), later])).toBe(later);
    });

    it('keeps asking to connect after the call that asks for it was approved under the same id', () => {
        const approval = makeApprovalRequestForToolUse('q');
        const allowed = closing(approvalDecidedEvent({ request_id: 'q', tool_use_id: 'q', origin: 'user_allowed' }));
        const connect = { ...question({ mcp_connect: { name: 'mail' } }), timestamp: 3 };
        expect(getPendingRequestInputMessage([approval, allowed, connect])).toBe(connect);
        // The decision does not wait for its post, so it can come after the next prompt.
        expect(getPendingRequestInputMessage([approval, connect, allowed])).toBe(connect);
    });

    it('still asks to connect in the tab that answered the approval', () => {
        const approval = makeApprovalRequestForToolUse('q');
        const connect = { ...question({ mcp_connect: { name: 'mail' } }), timestamp: 3 };
        const messages = [approval, connect];
        const pending = () => {
            const answered = messages.filter((message) => isRequestInputAnsweredForSession('run-connect', message));
            return getPendingRequestInputMessage(messages, 'main', new Set(answered.map(getRequestInputMessageKey)));
        };
        const markAnswered = (message: AgentMessage) =>
            markRequestInputIdAnsweredForSession('run-connect', getRequestInputSessionId(message) ?? '');
        markAnswered(approval);
        expect(pending()).toBe(connect);
        markAnswered(connect);
        expect(pending()).toBeUndefined();
    });

    it('closes one of two open questions when neither the answer nor its event has an ack', () => {
        const first = question();
        const second = { ...question(), timestamp: 2, details: { ...question().details, request_id: 'r2' } };
        const reply = { ...question(), type: AgentMessageType.QUESTION, timestamp: 3, details: {} };
        const answered = closing(inputAnsweredEvent({ request_id: 'q', outcome: 'answered' }));
        expect(getPendingRequestInputMessage([first, second, reply, answered])).toBe(second);
        expect(getPendingRequestInputMessage([first, second, answered, reply])).toBe(second);
    });

    it('closes one of two open questions when the answer names none and the event says which', () => {
        const other = { ...question(), details: { request_id: 'other', ux: { options: [] } } };
        const reply = {
            ...makeUserAnswer('Blue'),
            details: { ack: 'ack-1' },
        };
        const answered = closing(inputAnsweredEvent({ request_id: 'q', outcome: 'answered', answer_acks: ['ack-1'] }));
        expect(getPendingRequestInputMessage([question(), other, reply, answered])).toBe(other);
    });

    it('gives a closing event a row only while nothing else says it', () => {
        const rows = (...messages: AgentMessage[]) => withoutRepeatedClosingEvents(messages).length;
        expect(rows(closing(inputAnsweredEvent({ request_id: 'q', outcome: 'answered' })))).toBe(0);
        expect(rows(closing(inputClosedEvent({ request_id: 'q', reason: 'timeout' })))).toBe(1);
        expect(rows(decided('user_allowed'))).toBe(0);
        expect(rows(decided('user_interrupted'))).toBe(0);
        expect(rows(decided('mode_change'), failed)).toBe(2);
        expect(rows(decided('user_denied'))).toBe(1);
        expect(rows(decided('user_denied'), failed)).toBe(1);
        expect(rows(decided('timeout'), failed)).toBe(1);
    });
});

describe('"Edit and run" on a tool approval prompt', () => {
    const SHOWN_INPUT = {
        name: 'Quarterly plan',
        api_key: TOOL_APPROVAL_REDACTED_PLACEHOLDER,
        headers: { authorization: TOOL_APPROVAL_REDACTED_PLACEHOLDER, trace: 'one' },
    };

    function makeEditableRequest(supportsEdit: unknown = true, input: unknown = SHOWN_INPUT): AgentMessage {
        const request = makeApprovalRequestForToolUse('tool-1');
        const details = request.details as Record<string, unknown>;
        return {
            ...request,
            details: {
                ...details,
                tool_approval: {
                    ...(details.tool_approval as Record<string, unknown>),
                    input,
                    supports_edit: supportsEdit,
                },
            },
        } as unknown as AgentMessage;
    }

    it('is offered only when the worker says the call can be edited', () => {
        expect(getToolApprovalEditConfig(makeApprovalRequest())).toBeUndefined();
        expect(getToolApprovalEditConfig(makeEditableRequest(false))).toBeUndefined();
        expect(getToolApprovalEditConfig(makeEditableRequest('true'))).toBeUndefined();
        expect(getToolApprovalEditConfig(makeEditableRequest())).toEqual({
            input: SHOWN_INPUT,
            redactedPaths: ['api_key', 'headers.authorization'],
        });
    });

    it('sends the decision, the prompt it answers and the edited arguments', () => {
        const input = { ...SHOWN_INPUT, name: 'Q4 plan' };
        expect(getToolApprovalEditResponseMetadata(makeEditableRequest(), input)).toEqual({
            tool_approval_response: {
                decision: 'allow_edited',
                approval_key: APPROVAL_KEY,
                request_id: 'tool-1',
                input,
            },
        });
    });

    it('accepts an edit that keeps or removes the locked fields', () => {
        const config = getToolApprovalEditConfig(makeEditableRequest());
        if (!config) throw new Error('expected an edit config');
        const edited = { ...SHOWN_INPUT, name: 'Q4 plan' };
        expect(validateToolApprovalEdit(config, JSON.stringify(edited))).toEqual({ input: edited });
        const { api_key: _removed, ...withoutKey } = SHOWN_INPUT;
        expect(validateToolApprovalEdit(config, JSON.stringify(withoutKey))).toEqual({ input: withoutKey });
    });

    it('reports each problem with an edit', () => {
        const config = getToolApprovalEditConfig(makeEditableRequest());
        if (!config) throw new Error('expected an edit config');
        const check = (value: unknown) => validateToolApprovalEdit(config, JSON.stringify(value));

        expect(validateToolApprovalEdit(config, '{ name: ')).toEqual({ problem: { code: 'invalid_json' } });
        expect(check(['a'])).toEqual({ problem: { code: 'not_object' } });
        expect(check({ ...SHOWN_INPUT, api_key: 'sk-typed' })).toEqual({
            problem: { code: 'redacted_changed', path: 'api_key' },
        });
        expect(check({ ...SHOWN_INPUT, headers: { authorization: 'Bearer x', trace: 'one' } })).toEqual({
            problem: { code: 'redacted_changed', path: 'headers.authorization' },
        });
        expect(check({ ...SHOWN_INPUT, name: TOOL_APPROVAL_REDACTED_PLACEHOLDER })).toEqual({
            problem: { code: 'placeholder_added', path: 'name' },
        });
        expect(check({ ...SHOWN_INPUT, tags: [TOOL_APPROVAL_REDACTED_PLACEHOLDER] })).toEqual({
            problem: { code: 'placeholder_added', path: 'tags[0]' },
        });
    });

    it('locks an array that holds a redacted value, as the workflow does', () => {
        const shown = {
            name: 'batch',
            calls: [
                { token: TOOL_APPROVAL_REDACTED_PLACEHOLDER, id: 'a' },
                { token: TOOL_APPROVAL_REDACTED_PLACEHOLDER, id: 'b' },
            ],
            tags: ['x'],
        };
        const config = getToolApprovalEditConfig(makeEditableRequest(true, shown));
        if (!config) throw new Error('expected an edit config');
        const check = (value: unknown) => validateToolApprovalEdit(config, JSON.stringify(value));

        const changedId = structuredClone(shown);
        changedId.calls[0].id = 'z';
        expect(check(changedId)).toEqual({ problem: { code: 'locked_array_changed', path: 'calls' } });
        expect(check({ ...shown, calls: [shown.calls[1], shown.calls[0]] })).toEqual({
            problem: { code: 'locked_array_changed', path: 'calls' },
        });
        expect(check({ ...shown, calls: shown.calls.slice(0, 1) })).toEqual({
            problem: { code: 'locked_array_changed', path: 'calls' },
        });

        const { calls: _removed, ...withoutCalls } = shown;
        expect(check(withoutCalls)).toEqual({ input: withoutCalls });
        expect(check({ ...shown, name: 'other', tags: ['x', 'y'] })).toHaveProperty('input');
    });

    it('checks JSON text the way the workflow decodes it', () => {
        const config = getToolApprovalEditConfig(makeEditableRequest());
        if (!config) throw new Error('expected an edit config');
        const check = (value: unknown) => validateToolApprovalEdit(config, JSON.stringify(value));

        expect(check({ ...SHOWN_INPUT, headers: '{"authorization":"Bearer typed","trace":"one"}' })).toEqual({
            problem: { code: 'redacted_changed', path: 'headers.authorization' },
        });
        expect(check({ ...SHOWN_INPUT, note: '{"x":"\\u005BREDACTED]"}' })).toEqual({
            problem: { code: 'placeholder_added', path: 'note.x' },
        });
        expect(check({ ...SHOWN_INPUT, headers: '{"trace":"two"}' })).toHaveProperty('input');
    });

    it('rejects added credentials before sending them, including nested JSON text', () => {
        const config = getToolApprovalEditConfig(makeEditableRequest());
        if (!config) throw new Error('expected an edit config');
        const check = (value: unknown) => validateToolApprovalEdit(config, JSON.stringify(value));

        expect(check({ ...SHOWN_INPUT, password: 'synthetic-password' })).toEqual({
            problem: { code: 'secret_added', path: 'password' },
        });
        expect(
            check({
                ...SHOWN_INPUT,
                options: JSON.stringify({ request: JSON.stringify({ api_key: 'synthetic-key' }) }),
            }),
        ).toEqual({ problem: { code: 'secret_added', path: 'options.request.api_key' } });
        expect(check({ ...SHOWN_INPUT, options: JSON.stringify({ request: '{"x":"\\u005BREDACTED]"}' }) })).toEqual({
            problem: { code: 'placeholder_added', path: 'options.request.x' },
        });
        expect(check({ ...SHOWN_INPUT, options: JSON.stringify({ request: '{"trace":"two"}' }) })).toHaveProperty(
            'input',
        );
    });

    it('locks literal keys containing dots and brackets', () => {
        const shown = {
            'headers.v1': { 'access[token]': TOOL_APPROVAL_REDACTED_PLACEHOLDER },
            'calls[0]': [{ token: TOOL_APPROVAL_REDACTED_PLACEHOLDER, id: 'a' }],
        };
        const config = getToolApprovalEditConfig(makeEditableRequest(true, shown));
        if (!config) throw new Error('expected an edit config');
        const check = (value: unknown) => validateToolApprovalEdit(config, JSON.stringify(value));

        expect(check({ ...shown, 'headers.v1': { 'access[token]': 'synthetic-key' } })).toEqual({
            problem: { code: 'redacted_changed', path: 'headers.v1.access[token]' },
        });
        expect(check({ ...shown, 'calls[0]': [{ token: TOOL_APPROVAL_REDACTED_PLACEHOLDER, id: 'b' }] })).toEqual({
            problem: { code: 'locked_array_changed', path: 'calls[0]' },
        });
        expect(check(shown)).toHaveProperty('input');
    });

    it('refuses a changed credential inside JSON text, which reaches the client unredacted', () => {
        const shown = { name: 'call', headers: '{"authorization":"Bearer original","trace":"one"}' };
        const config = getToolApprovalEditConfig(makeEditableRequest(true, shown));
        if (!config) throw new Error('expected an edit config');
        expect(config.redactedPaths).toEqual([]);
        const check = (value: unknown) => validateToolApprovalEdit(config, JSON.stringify(value));

        expect(check({ ...shown, headers: '{"authorization":"Bearer replaced","trace":"one"}' })).toEqual({
            problem: { code: 'secret_changed', path: 'headers.authorization' },
        });
        expect(check({ ...shown, headers: { authorization: 'Bearer replaced', trace: 'one' } })).toEqual({
            problem: { code: 'secret_changed', path: 'headers.authorization' },
        });
        // Keeping the credential, or removing it, is allowed.
        expect(check({ ...shown, headers: '{"authorization":"Bearer original","trace":"two"}' })).toHaveProperty(
            'input',
        );
        expect(check({ ...shown, headers: '{"trace":"two"}' })).toHaveProperty('input');
    });

    it('locks the redacted values inside JSON text the workflow redacted', () => {
        const shown = {
            name: 'call',
            headers: '{"authorization":"[REDACTED]","trace":"one"}',
            calls: '[{"token":"[REDACTED]","id":"a"}]',
        };
        const config = getToolApprovalEditConfig(makeEditableRequest(true, shown));
        if (!config) throw new Error('expected an edit config');
        expect(config.redactedPaths).toEqual(['headers.authorization', 'calls[0].token']);
        const check = (value: unknown) => validateToolApprovalEdit(config, JSON.stringify(value));

        expect(check({ ...shown, headers: '{"authorization":"[REDACTED]","trace":"two"}' })).toHaveProperty('input');
        expect(check({ ...shown, headers: { authorization: '[REDACTED]', trace: 'two' } })).toHaveProperty('input');
        expect(check({ ...shown, headers: '{"authorization":"Bearer typed","trace":"one"}' })).toEqual({
            problem: { code: 'redacted_changed', path: 'headers.authorization' },
        });
        expect(check({ ...shown, headers: '{"authorization":"[REDACTED]","note":"[REDACTED]"}' })).toEqual({
            problem: { code: 'placeholder_added', path: 'headers.note' },
        });
        expect(check({ ...shown, calls: '[{"token":"[REDACTED]","id":"b"}]' })).toEqual({
            problem: { code: 'locked_array_changed', path: 'calls' },
        });
    });

    it('marks the prompt answered once the edit is sent', () => {
        const request = makeEditableRequest();
        const metadata = getToolApprovalEditResponseMetadata(request, SHOWN_INPUT);
        const answer = makeUserAnswer('Run this action with my edited arguments.', metadata);
        const answered = getAnsweredToolApprovalRequestInputKeys([request, answer]);
        expect(answered.has(getRequestInputMessageKey(request))).toBe(true);
    });
});
