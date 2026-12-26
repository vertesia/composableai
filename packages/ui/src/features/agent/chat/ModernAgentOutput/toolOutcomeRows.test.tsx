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
function renderCall(viewMode: AgentConversationViewMode, final: Record<string, unknown>, started = {}) {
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
                        call(2_000, 'The final message', { tool_status: 'error', tool_event: 'failed', ...final }),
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
    it.each([
        ['stated by the message', { tool_outcome: 'unknown' }],
        ['stored before the field existed', { observation: 'tool_outcome_unknown: The call was sent.' }],
    ])('may have taken effect, in the sliding view: %s', (_, final) => {
        renderCall('sliding', final);

        expect(screen.getByRole('button', { name: /Outcome unknown/ })).not.toBeNull();
        expect(screen.getByText(UNKNOWN_HELP)).not.toBeNull();
    });

    it('may have taken effect, in the stacked view, instead of "error"', () => {
        renderCall('stacked', { tool_outcome: 'unknown' });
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
