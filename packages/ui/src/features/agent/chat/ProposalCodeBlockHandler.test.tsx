// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import type { VertesiaClient } from '@vertesia/client';
import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../i18n/index.js';
import { ReactRouterContext, type RouterContext } from '../../../router/index.js';
import { UserSession, UserSessionContext } from '../../../session/index.js';
import { CodeBlockHandlerProvider } from '../../../widgets/markdown/CodeBlockContext';
import AllMessagesMixed from './ModernAgentOutput/AllMessagesMixed';
import { getProposalRequestId } from './ModernAgentOutput/requestInputMessages';
import { ProposalCodeBlockHandler } from './ProposalCodeBlockHandler';
import { SkillWidgetProvider } from './SkillWidgetProvider';

// jsdom has no layout, so nothing to scroll.
Element.prototype.scrollIntoView = () => {};

const session = new UserSession({
    apps: { getInstalledApps: async () => [] },
    files: {},
} as unknown as VertesiaClient);

type SendMessage = (message: string, metadata?: Record<string, unknown>) => void;

const color = {
    question: 'Which color?',
    options: [
        { id: 'red', label: 'Red', description: 'Warm' },
        { id: 'blue', label: 'Blue' },
    ],
};
const size = { question: 'Which size?', options: [{ id: 'small', label: 'Small' }] };
const fence = (spec: object, language = 'askuser') => `\`\`\`${language}\n${JSON.stringify(spec)}\n\`\`\``;

function message(timestamp: number, type: AgentMessageType, text: string, details?: AgentMessage['details']) {
    return { timestamp, type, message: text, details, workflow_run_id: 'run-1', workstream_id: 'main' } as AgentMessage;
}

const asked = message(1000, AgentMessageType.ANSWER, `${fence(color)}\n\n${fence(size, 'proposal')}`);
const answerTo = (requestId: string) => ({ request_input_response: { request_id: requestId } });

function conversation(
    messages: AgentMessage[],
    onSendMessage: SendMessage | undefined,
    viewMode: 'sliding' | 'stacked',
) {
    const router = { getTopRouter: () => ({ navigator: { addStickyParams: (href: string) => href } }) };
    return (
        <I18nProvider lng="en">
            <ReactRouterContext.Provider value={{ location: window.location, router } as unknown as RouterContext}>
                <UserSessionContext.Provider value={session}>
                    <SkillWidgetProvider>
                        <AllMessagesMixed
                            messages={messages}
                            bottomRef={{ current: null } as unknown as React.RefObject<HTMLDivElement>}
                            viewMode={viewMode}
                            onSendMessage={onSendMessage}
                        />
                    </SkillWidgetProvider>
                </UserSessionContext.Provider>
            </ReactRouterContext.Provider>
        </I18nProvider>
    );
}

const option = (name: string) => screen.queryByRole('button', { name: new RegExp(`^${name}`) });

describe.each(['sliding', 'stacked'] as const)('a question in the text of the agent (%s view)', (viewMode) => {
    const show = (messages: AgentMessage[], onSendMessage: SendMessage | undefined = vi.fn()) =>
        render(conversation(messages, onSendMessage, viewMode));

    it('names the question it answers, so that a waiting prompt does not take the answer', () => {
        const onSendMessage = vi.fn();
        show([asked], onSendMessage);
        fireEvent.click(option('Red') as HTMLElement);

        expect(onSendMessage).toHaveBeenCalledExactlyOnceWith(
            'red',
            answerTo(getProposalRequestId(asked, JSON.stringify(color))),
        );
    });

    it('closes the answered question only, and keeps it readable', () => {
        const sent = answerTo(getProposalRequestId(asked, JSON.stringify(color)));
        show([asked, message(2000, AgentMessageType.QUESTION, 'red', sent)]);

        expect(option('Red')).toBeNull();
        expect(screen.getByText('Which color?')).toBeTruthy();
        expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['RedWarm', 'Blue']);
        expect(option('Small')).not.toBeNull();
    });

    it.each([
        ['another message of the user', message(2000, AgentMessageType.QUESTION, 'Do something else')],
        ['a new prompt', message(2000, AgentMessageType.REQUEST_INPUT, 'Ready?', { request_id: 'ask-1' })],
        ['the answer to a later question', message(3000, AgentMessageType.QUESTION, 'x', answerTo('proposal:2000:a'))],
    ])('closes after %s', (_name, later) => {
        show([asked, later]);
        expect(option('Red')).toBeNull();
        expect(option('Small')).toBeNull();
        expect(screen.getByText('Which color?')).toBeTruthy();
    });

    it.each([
        ['an earlier message', message(500, AgentMessageType.QUESTION, 'Paint it')],
        [
            'an answer that was not delivered',
            message(2000, AgentMessageType.QUESTION, 'red', { _deliveryStatus: 'failed' }),
        ],
        [
            'a tool approval',
            message(2000, AgentMessageType.REQUEST_INPUT, 'Allow?', { tool_approval: { approval_key: 'write:a' } }),
        ],
        ['the answer to a tool approval', message(2000, AgentMessageType.QUESTION, 'allow_once', answerTo('call-1'))],
        [
            'the connection prompt of an approved call',
            message(2000, AgentMessageType.REQUEST_INPUT, 'Please connect', {
                request_id: 'call-1',
                ux: { mcp_connect: { app_install_id: 'app', collection_id: 'demo', name: 'Demo' } },
            }),
        ],
    ])('stays open after %s', (_name, other) => {
        show([other, asked].sort((a, b) => Number(a.timestamp) - Number(b.timestamp)));
        expect(option('Red')).not.toBeNull();
    });

    it('takes no answer in a conversation that cannot send one', () => {
        render(conversation([asked], undefined, viewMode));
        expect(option('Red')).toBeNull();
        expect(screen.getByText('Which color?')).toBeTruthy();
    });
});

describe('ProposalCodeBlockHandler outside a conversation', () => {
    const show = (spec: object, callbacks: Partial<React.ComponentProps<typeof CodeBlockHandlerProvider>>) =>
        render(
            <I18nProvider lng="en">
                <CodeBlockHandlerProvider {...callbacks}>
                    <ProposalCodeBlockHandler code={JSON.stringify(spec)} language="askuser" />
                </CodeBlockHandlerProvider>
            </I18nProvider>,
        );

    it('gives the answer to the host', () => {
        const onProposalSelect = vi.fn();
        show(color, { onProposalSelect });
        fireEvent.click(option('Blue') as HTMLElement);
        expect(onProposalSelect).toHaveBeenCalledExactlyOnceWith('blue');
    });

    it('lets the user choose several options with "multiple"', () => {
        const onProposalSubmit = vi.fn();
        show({ ...color, multiple: true }, { onProposalSubmit });
        expect(screen.queryByRole('textbox')).toBeNull();
        for (const checkbox of screen.getAllByRole('checkbox')) fireEvent.click(checkbox);
        fireEvent.click(screen.getByRole('button'));
        expect(onProposalSubmit).toHaveBeenCalledExactlyOnceWith('red, blue');
    });

    it('takes a free answer when the question allows one', () => {
        const onProposalSubmit = vi.fn();
        show({ ...color, allowFreeResponse: true }, { onProposalSubmit });
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'green' } });
        fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
        expect(onProposalSubmit).toHaveBeenCalledExactlyOnceWith('green');
    });
});
