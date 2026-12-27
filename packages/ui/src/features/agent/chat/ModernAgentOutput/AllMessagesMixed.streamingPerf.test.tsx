import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { AgentRunStreamMessageInfo, AgentRunStreamMessagesOptions, VertesiaClient } from '@vertesia/client';
import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../../i18n/index.js';
import { ReactRouterContext, type RouterContext } from '../../../../router/index.js';
import { AgentResourceResolverProvider } from '../../../../widgets/markdown/AgentResourceResolver';
import * as CodeBlockRendering from '../../../../widgets/markdown/CodeBlockRendering';
import { useAgentStream } from '../hooks/useAgentStream';
import AllMessagesMixed from './AllMessagesMixed';
import type { StreamingData } from './utils';

function makeRouterContext(): RouterContext {
    return {
        location: window.location,
        route: { path: '/', Component: () => null },
        params: {},
        state: null,
        matchedRoutePath: '/',
        navigate: vi.fn(),
        router: {
            navigate: vi.fn(),
            resolvePath: (path: string) => path,
            getTopRouter: () => ({
                navigator: {
                    addStickyParams: (href: string) => href,
                },
            }),
        },
    } as unknown as RouterContext;
}

const routerContext = makeRouterContext();
const testResourceResolver = (resource: { type: string; id: string }) => ({
    kind: 'navigate' as const,
    href: `/resources/${resource.type}/${encodeURIComponent(resource.id)}`,
});

function buildHistoricalTurns(turns: number): AgentMessage[] {
    const messages: AgentMessage[] = [];
    let ts = 1_700_000_000_000;
    for (let i = 1; i <= turns; i++) {
        messages.push({
            timestamp: ts,
            workflow_run_id: 'run-1',
            type: AgentMessageType.QUESTION,
            message: `Question ${i}`,
            workstream_id: 'main',
        });
        ts += 100;
        messages.push({
            timestamp: ts,
            workflow_run_id: 'run-1',
            type: AgentMessageType.UPDATE,
            message: `Searching turn ${i}`,
            workstream_id: 'main',
            details: {
                event_class: 'activity',
                tool: 'search_documents',
                tool_run_id: `tool-${i}`,
                tool_status: 'completed',
                activity_group_id: `grp-${i}`,
            },
        });
        ts += 100;
        messages.push({
            timestamp: ts,
            workflow_run_id: 'run-1',
            type: AgentMessageType.ANSWER,
            message: `### Answer ${i}\n\nSummary for **turn ${i}** with \`code_${i}\`.`,
            workstream_id: 'main',
            details: { streamed: true },
        });
        ts += 1000;
    }
    messages.push({
        timestamp: ts,
        workflow_run_id: 'run-1',
        type: AgentMessageType.QUESTION,
        message: 'Final follow-up question',
        workstream_id: 'main',
    });
    return messages;
}

describe('AllMessagesMixed streaming render isolation', () => {
    beforeEach(() => {
        Element.prototype.scrollIntoView = vi.fn();
    });

    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
    });

    it('does not re-render historical MarkdownRenderer instances across streaming chunks in summary view', () => {
        const messages = buildHistoricalTurns(12);
        const bottomRef = React.createRef<HTMLDivElement>() as React.RefObject<HTMLDivElement>;
        const onSendMessage = vi.fn();
        const onOpenArtifact = vi.fn();
        const streamStart = Number(messages[messages.length - 1].timestamp) + 50;

        const renderSummary = (streamingMessages: Map<string, StreamingData>) => (
            <I18nProvider lng="en">
                <ReactRouterContext.Provider value={routerContext}>
                    <AgentResourceResolverProvider value={testResourceResolver}>
                        <AllMessagesMixed
                            messages={messages}
                            bottomRef={bottomRef}
                            viewMode="sliding"
                            isCompleted={false}
                            artifactRunId="run-1"
                            streamingMessages={streamingMessages}
                            onSendMessage={onSendMessage}
                            onOpenArtifact={onOpenArtifact}
                        />
                    </AgentResourceResolverProvider>
                </ReactRouterContext.Provider>
            </I18nProvider>
        );

        const spy = vi.spyOn(CodeBlockRendering, 'useCodeBlockRendererRegistry');
        const { rerender, container } = render(renderSummary(new Map()));
        expect(spy).toHaveBeenCalledTimes(12);
        spy.mockClear();

        let text = '';
        const chunkCount = 20;
        for (let i = 0; i < chunkCount; i++) {
            text += `Token ${i} `;
            rerender(
                renderSummary(
                    new Map<string, StreamingData>([
                        [
                            'stream-live',
                            {
                                text,
                                workstreamId: 'main',
                                startTimestamp: streamStart,
                                streamingId: 'stream-live',
                            },
                        ],
                    ]),
                ),
            );
        }

        // Only the single active streaming block should render per chunk — never the 12 historical answers.
        expect(spy).toHaveBeenCalledTimes(chunkCount);
        expect(container.textContent).toContain('Token 19');
    });

    it('keeps completeStreaming reference stable when a stale stream exists alongside an active live stream', () => {
        const messages = buildHistoricalTurns(4);
        const bottomRef = React.createRef<HTMLDivElement>() as React.RefObject<HTMLDivElement>;
        const staleEntry: StreamingData = {
            text: 'Stale orphaned stream content',
            workstreamId: 'main',
            startTimestamp: Number(messages[0].timestamp) + 10,
            streamingId: 'stream-stale',
        };
        const liveStart = Number(messages[messages.length - 1].timestamp) + 50;

        const renderSummary = (streamingMessages: Map<string, StreamingData>) => (
            <I18nProvider lng="en">
                <ReactRouterContext.Provider value={routerContext}>
                    <AgentResourceResolverProvider value={testResourceResolver}>
                        <AllMessagesMixed
                            messages={messages}
                            bottomRef={bottomRef}
                            viewMode="sliding"
                            isCompleted={false}
                            artifactRunId="run-1"
                            streamingMessages={streamingMessages}
                        />
                    </AgentResourceResolverProvider>
                </ReactRouterContext.Provider>
            </I18nProvider>
        );

        const spy = vi.spyOn(CodeBlockRendering, 'useCodeBlockRendererRegistry');
        const { rerender } = render(
            renderSummary(
                new Map<string, StreamingData>([
                    ['stream-stale', staleEntry],
                    [
                        'stream-live',
                        {
                            text: 'First chunk ',
                            workstreamId: 'main',
                            startTimestamp: liveStart,
                            streamingId: 'stream-live',
                        },
                    ],
                ]),
            ),
        );
        spy.mockClear();

        for (let i = 1; i <= 5; i++) {
            rerender(
                renderSummary(
                    new Map<string, StreamingData>([
                        ['stream-stale', staleEntry],
                        [
                            'stream-live',
                            {
                                text: `First chunk ${'word '.repeat(i)}`,
                                workstreamId: 'main',
                                startTimestamp: liveStart,
                                streamingId: 'stream-live',
                            },
                        ],
                    ]),
                ),
            );
        }

        // Only the active live stream renders on each of the 5 updates; historical + stale rows stay memoized.
        expect(spy).toHaveBeenCalledTimes(5);
    });

    it('renders finalized streaming paragraphs once without re-parsing them as later paragraphs arrive', () => {
        const messages = buildHistoricalTurns(0);
        const bottomRef = React.createRef<HTMLDivElement>() as React.RefObject<HTMLDivElement>;
        const liveStart = Number(messages[0].timestamp) + 50;

        const renderSummary = (text: string) => (
            <I18nProvider lng="en">
                <ReactRouterContext.Provider value={routerContext}>
                    <AgentResourceResolverProvider value={testResourceResolver}>
                        <AllMessagesMixed
                            messages={messages}
                            bottomRef={bottomRef}
                            viewMode="sliding"
                            isCompleted={false}
                            artifactRunId="run-1"
                            streamingMessages={
                                new Map<string, StreamingData>([
                                    [
                                        'stream-long',
                                        {
                                            text,
                                            workstreamId: 'main',
                                            startTimestamp: liveStart,
                                            streamingId: 'stream-long',
                                        },
                                    ],
                                ])
                            }
                        />
                    </AgentResourceResolverProvider>
                </ReactRouterContext.Provider>
            </I18nProvider>
        );

        const spy = vi.spyOn(CodeBlockRendering, 'useCodeBlockRendererRegistry');
        const chunks = [
            '### Section 1\n\nFirst paragraph complete.\n\n',
            '### Section 2\n\nSecond paragraph ',
            'continues here.\n\n',
            '### Section 3\n\nThird paragraph ',
            'with **bold** text.',
        ];

        let accumulated = chunks[0];
        const { rerender, container } = render(renderSummary(accumulated));
        for (let i = 1; i < chunks.length; i++) {
            accumulated += chunks[i];
            rerender(renderSummary(accumulated));
        }

        // 5 chunks -> 5 MarkdownRenderer renders total (only the active tail block renders on each chunk).
        expect(spy).toHaveBeenCalledTimes(chunks.length);
        expect(container.querySelectorAll('h3')).toHaveLength(3);
        expect(container.querySelector('strong')?.textContent).toBe('bold');
    });

    it('recovers cleanly from a dropped and reconnected stream mid-answer without stuck or duplicated messages', async () => {
        type StreamCb = (
            message: AgentMessage,
            exitFn?: (payload: unknown) => void,
            info?: AgentRunStreamMessageInfo,
        ) => void;

        const callbacks: StreamCb[] = [];
        const resolvers: Array<() => void> = [];
        const streamMessages = vi.fn(
            (
                _id: string,
                onMessage?: StreamCb,
                _since?: number,
                _signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => {
                if (onMessage) callbacks.push(onMessage);
                if (callbacks.length === 1) {
                    options?.onHistoryLoaded?.([
                        {
                            timestamp: 1_000,
                            workflow_run_id: 'run-1',
                            type: AgentMessageType.QUESTION,
                            message: 'Explain the rollout.',
                            workstream_id: 'main',
                        },
                    ]);
                }
                return new Promise<void>((resolve) => {
                    resolvers.push(resolve);
                });
            },
        );

        const client = {
            agents: {
                getInternals: vi.fn().mockResolvedValue({
                    status: 'RUNNING',
                    first_workflow_run_id: 'wf-1',
                }),
                streamMessages,
            },
        } as unknown as VertesiaClient;

        let triggerReconnect: (() => void) | undefined;
        const bottomRef = React.createRef<HTMLDivElement>() as React.RefObject<HTMLDivElement>;

        function Harness() {
            const { messages, streamingMessages, isCompleted, reconnect } = useAgentStream(client, 'run-1', undefined, {
                trackChunkFlash: false,
            });
            triggerReconnect = reconnect;
            return (
                <I18nProvider lng="en">
                    <ReactRouterContext.Provider value={routerContext}>
                        <AgentResourceResolverProvider value={testResourceResolver}>
                            <AllMessagesMixed
                                messages={messages}
                                bottomRef={bottomRef}
                                viewMode="sliding"
                                isCompleted={isCompleted}
                                artifactRunId="run-1"
                                streamingMessages={streamingMessages}
                            />
                        </AgentResourceResolverProvider>
                    </ReactRouterContext.Provider>
                </I18nProvider>
            );
        }

        const rafCallbacks: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            rafCallbacks.push(cb);
            return rafCallbacks.length;
        });

        const { container } = render(<Harness />);
        await waitFor(() => expect(callbacks).toHaveLength(1));

        // Deliver partial chunks on the first connection.
        act(() => {
            callbacks[0]({
                timestamp: 1_100,
                workflow_run_id: 'run-1',
                type: AgentMessageType.STREAMING_CHUNK,
                message: 'Part one.\n\nPart two',
                workstream_id: 'main',
                details: {
                    streaming_id: 'stream-1',
                    streaming_id_scope: 'workflow_run',
                    activity_id: 'act-1',
                    is_final: false,
                },
            });
            while (rafCallbacks.length > 0) rafCallbacks.shift()?.(performance.now());
        });

        expect(container.textContent).toContain('Part one.');
        expect(container.textContent).toContain('Part two');

        // Simulate mid-answer drop and reconnect.
        act(() => {
            resolvers[0]();
            triggerReconnect?.();
        });
        await waitFor(() => expect(callbacks).toHaveLength(2));

        // Second connection delivers the final persisted ANSWER replacing the in-flight stream.
        const finalAnswerText = 'Part one.\n\nPart two completed cleanly.';
        act(() => {
            callbacks[1]({
                timestamp: 1_200,
                workflow_run_id: 'run-1',
                type: AgentMessageType.ANSWER,
                message: finalAnswerText,
                workstream_id: 'main',
                details: {
                    streaming_id: 'stream-1',
                    streaming_id_scope: 'workflow_run',
                    activity_id: 'act-1',
                    streamed: true,
                },
            });
            callbacks[1]({
                timestamp: 1_300,
                workflow_run_id: 'run-1',
                type: AgentMessageType.IDLE,
                message: '',
                workstream_id: 'main',
            });
        });

        const list = container.querySelector('[data-testid="all-messages-mixed"]');
        expect(list?.getAttribute('data-streaming-count')).toBe('0');
        expect(container.textContent).toContain('Part two completed cleanly.');
        // Ensure no duplicate rendering of "Part one."
        const occurrences = (container.textContent ?? '').split('Part one.').length - 1;
        expect(occurrences).toBe(1);
    });
});
