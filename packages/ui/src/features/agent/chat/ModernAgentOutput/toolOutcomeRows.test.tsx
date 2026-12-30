import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { VertesiaClient } from '@vertesia/client';
import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../../i18n/index.js';
import { UserSession, UserSessionContext } from '../../../../session/index.js';
import AllMessagesMixed, { type AgentConversationViewMode } from './AllMessagesMixed';

const UNKNOWN_HELP = 'This action may have taken effect. Check before running it again.';

function call(timestamp: number, message: string, details: Record<string, unknown>): AgentMessage {
    return {
        timestamp,
        workflow_run_id: 'run-1',
        type: AgentMessageType.THOUGHT,
        message,
        workstream_id: 'main',
        details: {
            event_class: 'activity',
            activity_group_id: 'activity-1',
            tool: 'send_invoice',
            tool_run_id: 'call-1',
            tool_use_id: 'call-1',
            ...details,
        },
    };
}

/** Renders a finished run in the sliding view, with its work open. */
function renderSliding(messages: AgentMessage[]) {
    render(
        <I18nProvider lng="en">
            <UserSessionContext.Provider value={new UserSession({ files: {} } as unknown as VertesiaClient)}>
                <AllMessagesMixed
                    messages={messages}
                    bottomRef={React.createRef<HTMLDivElement>() as React.RefObject<HTMLDivElement>}
                    viewMode="sliding"
                    isCompleted
                    artifactRunId="run-1"
                />
            </UserSessionContext.Provider>
        </I18nProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^(Worked|Work needs attention)/ }));
}

/** Renders one call, then opens its row's surroundings: the sliding view folds the work of a finished run. */
function renderCall(
    viewMode: AgentConversationViewMode,
    final: Record<string, unknown>,
    started: Record<string, unknown> = {},
    between: AgentMessage[] = [],
) {
    const bottomRef = React.createRef<HTMLDivElement>() as React.RefObject<HTMLDivElement>;
    const session = new UserSession({ files: {} } as unknown as VertesiaClient);
    render(
        <I18nProvider lng="en">
            <UserSessionContext.Provider value={session}>
                <AllMessagesMixed
                    messages={[
                        call(1_000, 'Sending the invoice', {
                            tool_status: 'running',
                            tool_event: 'started',
                            message_to_human: 'Sending the invoice',
                            ...started,
                        }),
                        ...between,
                        call(2_000, '', { tool_status: 'error', tool_event: 'failed', ...final }),
                    ]}
                    bottomRef={bottomRef}
                    viewMode={viewMode}
                    isCompleted
                    artifactRunId="run-1"
                />
            </UserSessionContext.Provider>
        </I18nProvider>,
    );
    if (viewMode === 'sliding') {
        fireEvent.click(screen.getByRole('button', { name: /^(Worked|Work needs attention)/ }));
    }
}

beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
});

describe('a call whose reply was lost', () => {
    const lost = { observation: 'tool_outcome_unknown: The send_invoice call was sent, but no reply came back.' };

    it('may have taken effect, in the sliding view', () => {
        renderCall('sliding', lost);

        expect(screen.getByRole('button', { name: /Outcome unknown/ })).not.toBeNull();
        expect(screen.getByText(UNKNOWN_HELP)).not.toBeNull();
    });

    it('may have taken effect, in the stacked view, instead of "error"', () => {
        renderCall('stacked', lost);
        expect(screen.getByText('Outcome unknown')).not.toBeNull();

        fireEvent.click(screen.getByText('Sending the invoice'));

        expect(screen.getByText('Outcome unknown')).not.toBeNull();
        expect(screen.getByText(UNKNOWN_HELP)).not.toBeNull();
        expect(screen.queryByText('error')).toBeNull();
    });

    it.each(['sliding', 'stacked'] as const)('is not claimed for a plain failure, in the %s view', (viewMode) => {
        renderCall(viewMode, { observation: 'HTTP 422' });

        expect(screen.queryByText('Outcome unknown')).toBeNull();
        expect(screen.queryByText(UNKNOWN_HELP)).toBeNull();
    });
});

describe('a call that did not run', () => {
    const REASONS: [label: string, details: Record<string, unknown>][] = [
        ['Declined by user', { approval_decision: 'denied', approval_origin: 'user_denied' }],
        ['Declined by user', { approval_decision: 'denied_with_feedback', approval_origin: 'user_denied' }],
        ['Denied by reviewer', { approval_decision: 'reviewer_denied', approval_origin: 'reviewer_denied' }],
        ['Approval timed out', { approval_decision: 'timeout', approval_origin: 'timeout' }],
        ['Interrupted by a new message', { approval_decision: 'denied', approval_origin: 'user_interrupted' }],
        ['Not allowed in this run', { approval_origin: 'unattended_denied' }],
        ['Cancelled: another action was not approved', { approval_decision: 'cancelled_after_denial' }],
    ];

    it.each(REASONS)('says why in the sliding view: %s', (label, details) => {
        renderCall('sliding', details);

        expect(screen.getByText(label)).not.toBeNull();
    });

    it.each(REASONS)('says why in the stacked view, open or closed, instead of "error": %s', (label, details) => {
        renderCall('stacked', details);
        expect(screen.getByText(label)).not.toBeNull();

        fireEvent.click(screen.getByText('Sending the invoice'));

        expect(screen.getByText(label)).not.toBeNull();
        expect(screen.queryByText('error')).toBeNull();
    });
});

it('does not show an approval that was no longer needed as a refusal', () => {
    renderCall('sliding', { tool_status: 'completed', tool_event: 'completed' }, {}, [
        {
            ...call(1_500, 'Approval is no longer required for Send Invoice.', {}),
            type: AgentMessageType.UPDATE,
            details: {
                request_id: 'call-1',
                approval_decision: 'auto_approved',
                approval_release_reason: 'approval_mode_change',
                approval_request: { tool_name: 'send_invoice', tool_title: 'Send Invoice' },
            },
        },
    ]);

    expect(screen.getByText('Approved without asking').className).not.toContain('destructive');
});

it('keeps a call that ran apart from a call of the same turn that was not allowed', () => {
    const refused = { tool: 'delete_invoice', tool_run_id: 'call-2', tool_use_id: 'call-2' };
    renderCall('sliding', { tool_status: 'completed', tool_event: 'completed' }, {}, [
        call(1_500, 'Delete Invoice needs an approval.', {
            ...refused,
            tool_status: 'error',
            tool_event: 'failed',
            approval_origin: 'unattended_denied',
        }),
    ]);

    expect(screen.getByRole('button', { name: /Not allowed in this run/ }).textContent).not.toContain('Sending');
    expect(screen.getByText('Sending the invoice')).not.toBeNull();
});

// A call without a progress text shows no start: its text is empty.
describe('calls of one turn without a progress text', () => {
    it('keeps an unknown outcome apart from a call that ran', () => {
        const created = { tool: 'create_document', tool_run_id: 'call-2', tool_use_id: 'call-2' };
        renderSliding([
            call(1_000, '', {
                tool_status: 'error',
                tool_event: 'failed',
                observation: 'tool_outcome_unknown: The send_invoice call was sent, but no reply came back.',
            }),
            call(1_100, '', {
                ...created,
                tool_status: 'completed',
                tool_event: 'completed',
                resources: [{ type: 'document', id: 'doc-1', label: 'Report', action: 'created' }],
            }),
        ]);

        expect(screen.getByText('Outcome unknown')).not.toBeNull();
    });

    it('keeps two calls of the same tool apart when they did not run for different reasons', () => {
        const refused = { tool_status: 'error', tool_event: 'failed' };
        renderSliding([
            call(1_000, 'User declined to use Send Invoice.', { ...refused, approval_decision: 'denied' }),
            call(1_100, 'Cancelled Send Invoice: another action was not approved.', {
                ...refused,
                approval_decision: 'cancelled_after_denial',
                tool_run_id: 'call-2',
                tool_use_id: 'call-2',
            }),
        ]);

        expect(screen.getByText('Declined by user')).not.toBeNull();
        expect(screen.getByText('Cancelled: another action was not approved')).not.toBeNull();
    });
});

describe('the arguments of a call', () => {
    const NOTE = 'Some arguments are shortened or left out.';

    function openRow(viewMode: AgentConversationViewMode) {
        fireEvent.click(viewMode === 'sliding' ? getSlidingRow() : screen.getByText('Sending the invoice'));
    }
    const getSlidingRow = () => screen.getByRole('button', { name: /Sending the invoice/ });
    const done = { tool_status: 'completed', tool_event: 'completed' };

    it.each(['sliding', 'stacked'] as const)('says that some are missing, in the %s view', (viewMode) => {
        renderCall(viewMode, done, { input: { to: 'finance' }, input_truncated: true });
        openRow(viewMode);

        expect(screen.getByText(NOTE)).not.toBeNull();
    });

    it.each(['sliding', 'stacked'] as const)('are those of the edited call, in the %s view', (viewMode) => {
        const edited = { ...done, approval_decision: 'edited', input: { to: 'legal' } };
        renderCall(viewMode, edited, { input: { to: 'finance' }, input_truncated: true });
        openRow(viewMode);

        expect(screen.getAllByText(/legal/).length).toBeGreaterThan(0);
        expect(screen.queryByText(/finance/)).toBeNull();
        expect(screen.queryByText(NOTE)).toBeNull();
    });

    // The messages of a real run: the answer that edits the call comes between the start and the end of that call, and
    // does not carry the decision.
    it('are those of the edited call, when the answer that edits it is in the conversation', () => {
        const shell = {
            tool: 'execute_shell',
            tool_run_id: 'shell-1',
            tool_use_id: 'shell-1',
            tool_iteration: 1,
            activity_group_id: 'activity-group-1',
        };
        const message = (
            timestamp: number,
            type: AgentMessageType,
            text: string,
            details: Record<string, unknown>,
        ): AgentMessage => ({
            timestamp,
            workflow_run_id: 'run-1',
            type,
            message: text,
            workstream_id: 'main',
            details,
        });
        renderSliding([
            call(1_000, '', {
                ...shell,
                tool_status: 'running',
                tool_event: 'started',
                input: { command: 'pnpm test' },
            }),
            message(1_100, AgentMessageType.REQUEST_INPUT, 'Approve Execute Shell: pnpm test?', {
                event_class: 'user_content',
                request_id: 'shell-1',
                outcome: 'interrupted',
                tool_approval: {
                    tool_name: 'execute_shell',
                    approval_key: 'execute_shell:command:pnpm test#1',
                    input: { command: 'pnpm test' },
                    supports_edit: true,
                },
            }),
            message(1_200, AgentMessageType.QUESTION, 'Run this action with my edited arguments.', {
                event_class: 'user_content',
                ack: 'msg-shell-1',
                request_input_response: { request_id: 'shell-1' },
            }),
            message(1_300, AgentMessageType.UPDATE, 'Approved Execute Shell.', {
                event_class: 'activity',
                event: {
                    type: 'approval.decided',
                    request_id: 'shell-1',
                    tool_use_id: 'shell-1',
                    origin: 'user_allowed',
                    edit: { accepted: true, changed_keys: ['command'], added_keys: [], removed_keys: [] },
                    outcome: 'allowed',
                    scope: 'once',
                },
            }),
            call(1_400, '', {
                ...shell,
                ...done,
                approval_origin: 'user_allowed',
                approval_decision: 'edited',
                approval_edit: { changed_keys: ['command'], added_keys: [], removed_keys: [] },
                input: { command: 'pnpm lint' },
            }),
        ]);

        // One work group, with one row: both throw when there are two.
        fireEvent.click(screen.getByRole('button', { name: /Execute Shell/ }));
        expect(screen.getByText(/pnpm lint/)).not.toBeNull();
        expect(screen.queryByText(/pnpm test/)).toBeNull();
    });

    it('stay with each of two calls that end together without a text', () => {
        const batch = (id: string) => ({ tool: 'batch_execute', tool_run_id: id, tool_use_id: id });
        renderSliding([
            call(1_000, '', {
                ...batch('call-1'),
                tool_status: 'running',
                tool_event: 'started',
                input: { row: 'one' },
            }),
            call(1_001, '', {
                ...batch('call-2'),
                tool_status: 'running',
                tool_event: 'started',
                input: { row: 'two' },
            }),
            call(1_500, '', { ...batch('call-1'), ...done }),
            call(1_600, '', { ...batch('call-2'), ...done }),
        ]);

        const rows = screen.getAllByRole('button', { name: /Batch Execute/ });
        expect(rows).toHaveLength(2);
        for (const row of rows) fireEvent.click(row);
        expect(screen.getByText(/"one"/)).not.toBeNull();
        expect(screen.getByText(/"two"/)).not.toBeNull();
        // Both ended: the row of a call whose end was dropped has no end time.
        expect(screen.getAllByText('Ended')).toHaveLength(2);
    });

    it('are shown and copied whole in the sliding view', async () => {
        const writeText = vi.fn(async () => undefined);
        vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
        renderCall('sliding', done, { input: { body: `${'a'.repeat(5_000)}END` } });
        openRow('sliding');

        expect(screen.getByText(/aEND/)).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /copy/i }));
        await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('aEND')));
        vi.unstubAllGlobals();
    });

    it('do not hide what the call did, when only the fields of its message say it', () => {
        renderCall('sliding', { ...done, schedule_id: 'schedule-7' }, { input: { to: 'finance' } });
        openRow('sliding');

        expect(screen.getByText(/finance/)).not.toBeNull();
        expect(screen.getByText(/schedule-7/)).not.toBeNull();
    });

    describe('repeated by a refusal', () => {
        const refused = {
            approval_decision: 'denied',
            approval_request: { tool_name: 'send_invoice', approval_key: 'send_invoice:finance' },
        };

        it.each(['sliding', 'stacked'] as const)('still say that some are missing, in the %s view', (viewMode) => {
            const input = { to: 'finance' };
            renderCall(viewMode, { ...refused, input }, { input, input_truncated: true });
            openRow(viewMode);

            expect(screen.getByText(NOTE)).not.toBeNull();
        });

        it('are whole when the project shows them', () => {
            const input = { body: `${'a'.repeat(5_000)}END` };
            renderCall('sliding', { ...refused, input }, { input });
            openRow('sliding');

            expect(screen.getByText(/aEND/)).not.toBeNull();
        });

        it('are cut when the project does not show them: nothing bounds these', () => {
            renderCall('sliding', { ...refused, input: { body: `${'a'.repeat(5_000)}END` } });
            openRow('sliding');

            expect(screen.getByText(/aaa\s+\.\.\.$/)).not.toBeNull();
            expect(screen.queryByText(/aEND/)).toBeNull();
        });

        it('share a row when the project does not show them', () => {
            const end = { ...refused, tool_status: 'error', tool_event: 'failed' };
            renderSliding([
                call(1_000, 'User declined to use Send Invoice.', { ...end, input: { to: 'finance' } }),
                call(1_100, 'User declined to use Send Invoice.', {
                    ...end,
                    tool_run_id: 'call-2',
                    tool_use_id: 'call-2',
                    input: { to: 'legal' },
                }),
            ]);

            expect(screen.getAllByText('Declined by user')).toHaveLength(1);
        });
    });
});

it('labels the details of a call in the language of the user, and still shows its output without a label', async () => {
    render(
        <I18nProvider lng="de">
            <UserSessionContext.Provider value={new UserSession({ files: {} } as unknown as VertesiaClient)}>
                <AllMessagesMixed
                    messages={[
                        call(1_000, 'Sending the invoice', {
                            tool_status: 'completed',
                            query: 'invoice 42',
                            output: 'sent',
                        }),
                    ]}
                    bottomRef={React.createRef<HTMLDivElement>() as React.RefObject<HTMLDivElement>}
                    viewMode="sliding"
                    isCompleted
                    artifactRunId="run-1"
                />
            </UserSessionContext.Provider>
        </I18nProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Hat gearbeitet/ }));
    fireEvent.click(screen.getByRole('button', { name: /Sending the invoice|invoice 42/ }));

    expect(screen.getByText('Abfrage')).not.toBeNull();
    expect(screen.getByText('sent')).not.toBeNull();
    expect(screen.queryByText('Ausgabe')).toBeNull();
});
