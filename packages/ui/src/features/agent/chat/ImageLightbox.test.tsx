import { fireEvent, render, screen } from '@testing-library/react';
import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../i18n/index.js';
import { ReactRouterContext, type RouterContext } from '../../../router/index.js';
import { type UserSession, UserSessionContext } from '../../../session/index.js';
import { ImageLightboxProvider, LightboxImage } from './ImageLightbox';
import MessageItem from './ModernAgentOutput/MessageItem';

const markdownRender = vi.hoisted(() => vi.fn());

vi.mock('@vertesia/ui/widgets', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@vertesia/ui/widgets')>()),
    MarkdownRenderer: ({ children }: { children: string }) => {
        markdownRender();
        return <div>{children}</div>;
    },
}));

const messages: AgentMessage[] = [1, 2, 3].map((n) => ({
    timestamp: n,
    workflow_run_id: 'run-1',
    type: AgentMessageType.ANSWER,
    message: `Answer ${n}`,
    workstream_id: 'main',
}));

const session = { client: {} } as unknown as UserSession;
const routerContext = { router: {} } as unknown as RouterContext;

// A new element tree on each call with the same props, as when the composer text changes in the conversation.
function conversation(draft: string) {
    return (
        <I18nProvider lng="en">
            <UserSessionContext.Provider value={session}>
                <ReactRouterContext.Provider value={routerContext}>
                    <ImageLightboxProvider>
                        {messages.map((message) => (
                            <MessageItem key={message.timestamp} message={message} />
                        ))}
                        <LightboxImage src="https://example.com/chart.png" alt="Chart" />
                        <span>{draft}</span>
                    </ImageLightboxProvider>
                </ReactRouterContext.Provider>
            </UserSessionContext.Provider>
        </I18nProvider>
    );
}

describe('ImageLightboxProvider', () => {
    it('does not re-render the messages when its parent re-renders', () => {
        const view = render(conversation(''));
        expect(markdownRender).toHaveBeenCalled();
        markdownRender.mockClear();

        view.rerender(conversation('h'));
        view.rerender(conversation('hi'));

        expect(screen.getByText('hi')).toBeTruthy();
        expect(markdownRender).not.toHaveBeenCalled();
    });

    it('opens and closes an image without re-rendering the messages', () => {
        render(conversation(''));
        markdownRender.mockClear();

        fireEvent.click(screen.getByRole('button', { name: 'Chart' }));
        expect(screen.getAllByRole('img', { name: 'Chart' })).toHaveLength(2);

        // Both the backdrop and the close button are named "Close"; the backdrop comes first.
        fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
        expect(screen.getAllByRole('img', { name: 'Chart' })).toHaveLength(1);

        expect(markdownRender).not.toHaveBeenCalled();
    });
});
