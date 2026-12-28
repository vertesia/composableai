// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { VertesiaClient } from '@vertesia/client';
import { type AgentMessage, type AgentMessageOutcome, AgentMessageType } from '@vertesia/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../../i18n/index.js';
import { ReactRouterContext, type RouterContext } from '../../../../router/index.js';
import { UserSession, UserSessionContext } from '../../../../session/index.js';
import MessageItem from './MessageItem';

afterEach(cleanup);

function renderEnd(outcome: AgentMessageOutcome) {
    return renderMessage({
        timestamp: 1,
        workflow_run_id: 'run-1',
        type: AgentMessageType.COMPLETE,
        message: 'The end',
        workstream_id: 'main',
        details: { outcome },
    });
}

function renderMessage(message: AgentMessage, onSendMessage?: (message: string) => void) {
    const router = { router: { getTopRouter: vi.fn() } } as unknown as RouterContext;
    return render(
        <I18nProvider lng="en">
            <UserSessionContext.Provider value={new UserSession({} as VertesiaClient)}>
                <ReactRouterContext.Provider value={router}>
                    <MessageItem message={message} onSendMessage={onSendMessage} />
                </ReactRouterContext.Provider>
            </UserSessionContext.Provider>
        </I18nProvider>,
    ).container;
}

describe('the message that ends a run', () => {
    it('is not shown as a success when the run failed', () => {
        const container = renderEnd('failed');
        expect(screen.getByText('Failed')).not.toBeNull();
        expect(screen.queryByText('Completed')).toBeNull();
        expect(container.querySelector('.border-s-destructive')).not.toBeNull();
        expect(container.querySelector('.border-s-success')).toBeNull();
    });

    it('is shown as a success otherwise', () => {
        const container = renderEnd('success');
        expect(screen.getByText('Completed')).not.toBeNull();
        expect(container.querySelector('.border-s-success')).not.toBeNull();
    });
});

describe('a question that has a form', () => {
    const question: AgentMessage = {
        timestamp: 1,
        workflow_run_id: 'run-1',
        type: AgentMessageType.REQUEST_INPUT,
        message: 'Where should it run?\n\n- Region (required)',
        workstream_id: 'main',
        details: {
            request_id: 'request-1',
            prompt: 'Where should it run?',
            response_schema: { type: 'object', properties: { region: { type: 'string', title: 'Region' } } },
        },
    };

    it('shows the form where an answer can be sent', () => {
        renderMessage(question, vi.fn());
        expect(screen.getByRole('textbox', { name: 'Region' })).not.toBeNull();
        expect(screen.queryByText(/Region \(required\)/)).toBeNull();
    });

    it('shows its whole text, and nothing to fill in, elsewhere', () => {
        renderMessage(question);
        expect(screen.getByText(/Region \(required\)/)).not.toBeNull();
        expect(screen.queryByRole('button', { name: /Submit|Decline|Send/ })).toBeNull();
        expect(screen.queryByRole('textbox')).toBeNull();
    });
});
