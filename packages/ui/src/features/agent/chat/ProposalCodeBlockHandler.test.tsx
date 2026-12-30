// @vitest-environment jsdom

import { act, fireEvent, render, screen } from '@testing-library/react';
import type { VertesiaClient } from '@vertesia/client';
import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider, i18nInstance } from '../../../i18n/index.js';
import { ReactRouterContext, type RouterContext } from '../../../router/index.js';
import { UserSession, UserSessionContext } from '../../../session/index.js';
import { CodeBlockHandlerProvider } from '../../../widgets/markdown/CodeBlockContext';
import AllMessagesMixed from './ModernAgentOutput/AllMessagesMixed';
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

const option = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name: new RegExp(`^${name}`) });
const approval = message(2000, AgentMessageType.REQUEST_INPUT, 'Allow?', {
    request_id: 'call-1',
    tool_approval: { approval_key: 'write:a' },
    ux: { options: [{ id: 'deny', label: 'Deny' }] },
});

describe.each(['sliding', 'stacked'] as const)('a question in the text of the agent (%s view)', (viewMode) => {
    const show = (messages: AgentMessage[], onSendMessage: SendMessage | undefined = vi.fn()) =>
        render(conversation(messages, onSendMessage, viewMode));

    it('names its message in the answer, so that a waiting prompt does not take it', () => {
        const onSendMessage = vi.fn();
        show([asked], onSendMessage);
        fireEvent.click(option('Red'));
        expect(onSendMessage).toHaveBeenCalledExactlyOnceWith('red', answerTo('proposal:1000'));
    });

    it('answers the prompt whose text it is in', () => {
        const onSendMessage = vi.fn();
        show([message(1000, AgentMessageType.REQUEST_INPUT, fence(color), { request_id: 'ask-1' })], onSendMessage);
        fireEvent.click(option('Red'));
        expect(onSendMessage).toHaveBeenCalledExactlyOnceWith('red', answerTo('ask-1'));
    });

    it.each([
        ['an approval', approval],
        [
            'a question without choices',
            message(2000, AgentMessageType.REQUEST_INPUT, 'Name?', { request_id: 'call-1' }),
        ],
    ])('takes no answer while %s is waiting, and takes one again after it', (_name, prompt) => {
        const { rerender } = show([asked, prompt]);
        expect(option('Red').disabled).toBe(true);

        const answer = message(3000, AgentMessageType.QUESTION, 'allow_once', answerTo('call-1'));
        rerender(conversation([asked, prompt, answer], vi.fn(), viewMode));
        expect(option('Red').disabled).toBe(false);
    });

    it('takes an answer when it was asked after a prompt that nobody answered', () => {
        show([approval, { ...asked, timestamp: 3000 }]);
        expect(option('Red').disabled).toBe(false);
    });

    it('keeps the answer being written when the language changes', async () => {
        const question = fence({ ...color, allowFreeResponse: true });
        const { rerender } = show([message(1000, AgentMessageType.ANSWER, question)]);
        const field = screen.getByRole<HTMLInputElement>('textbox');
        fireEvent.change(field, { target: { value: 'green' } });
        await act(async () => {
            await i18nInstance.changeLanguage('fr');
        });
        expect(screen.getByRole('textbox')).toBe(field);
        expect(field.value).toBe('green');
        await act(async () => {
            await i18nInstance.changeLanguage('en');
        });
        rerender(<div />);
    });

    it('takes no answer in a conversation that cannot send one', () => {
        render(conversation([asked], undefined, viewMode));
        expect(option('Red').disabled).toBe(true);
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
        fireEvent.click(option('Blue'));
        expect(onProposalSelect).toHaveBeenCalledExactlyOnceWith('blue');
    });

    it.each(['onProposalSubmit', 'onProposalSelect'])('sends several options with "multiple" to %s', (callback) => {
        const respond = vi.fn();
        show({ ...color, multiple: true }, { [callback]: respond });
        expect(screen.queryByRole('textbox')).toBeNull();
        for (const checkbox of screen.getAllByRole('checkbox')) fireEvent.click(checkbox);
        fireEvent.click(screen.getByRole('button'));
        expect(respond).toHaveBeenCalledExactlyOnceWith('red, blue');
    });

    it('takes a free answer when the question allows one', () => {
        const onProposalSubmit = vi.fn();
        show({ ...color, allowFreeResponse: true }, { onProposalSubmit });
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'green' } });
        fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
        expect(onProposalSubmit).toHaveBeenCalledExactlyOnceWith('green');
    });
});
