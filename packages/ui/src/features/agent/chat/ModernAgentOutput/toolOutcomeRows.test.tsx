import { fireEvent, render, screen } from '@testing-library/react';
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
