import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { VertesiaClient } from '@vertesia/client';
import { type AgentMessage, AgentMessageType } from '@vertesia/common';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyResize, ResizeObserverStub } from '../../../../__tests__/resizeObserver';
import { I18nProvider, i18nInstance } from '../../../../i18n/index.js';
import { ReactRouterContext, type RouterContext } from '../../../../router/index.js';
import { UserSession, UserSessionContext } from '../../../../session/index.js';
import { AgentResourceResolverProvider } from '../../../../widgets/markdown/AgentResourceResolver';
import AllMessagesMixed from './AllMessagesMixed';
import { agentMarkdownStyles } from './agentMarkdownStyles';
import type { StreamingData } from './utils';

function makeMessage(overrides: Partial<AgentMessage>): AgentMessage {
    return {
        timestamp: 0,
        workflow_run_id: 'run-1',
        type: AgentMessageType.THOUGHT,
        message: '',
        workstream_id: 'main',
        ...overrides,
    };
}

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

const testResourceResolver = (resource: { type: string; id: string }) => ({
    kind: 'navigate' as const,
    href: `/resources/${resource.type}/${encodeURIComponent(resource.id)}`,
});

function makeFormQuestion() {
    return makeMessage({
        timestamp: 1_000,
        type: AgentMessageType.REQUEST_INPUT,
        message: 'Where should it run?\n\n- Region (required)',
        details: {
            request_id: 'request-1',
            prompt: 'Where should it run?',
            response_schema: { type: 'object', properties: { region: { type: 'string', title: 'Region' } } },
        },
    });
}

function renderSummary(
    messages: AgentMessage[],
    isCompleted = false,
    streamingMessages = new Map<string, StreamingData>(),
    props: Partial<React.ComponentProps<typeof AllMessagesMixed>> = {},
    lng = 'en',
) {
    const bottomRef = React.createRef<HTMLDivElement>() as React.RefObject<HTMLDivElement>;
    const renderConversation = (
        currentMessages: AgentMessage[],
        currentIsCompleted: boolean,
        currentStreamingMessages: Map<string, StreamingData>,
        currentProps: Partial<React.ComponentProps<typeof AllMessagesMixed>>,
    ) => (
        <I18nProvider lng={lng}>
            <ReactRouterContext.Provider value={makeRouterContext()}>
                <AgentResourceResolverProvider value={testResourceResolver}>
                    <AllMessagesMixed
                        messages={currentMessages}
                        bottomRef={bottomRef}
                        viewMode="sliding"
                        isCompleted={currentIsCompleted}
                        artifactRunId="run-1"
                        streamingMessages={currentStreamingMessages}
                        {...currentProps}
                    />
                </AgentResourceResolverProvider>
            </ReactRouterContext.Provider>
        </I18nProvider>
    );

    const result = render(renderConversation(messages, isCompleted, streamingMessages, props));
    return {
        ...result,
        rerenderSummary(
            nextMessages: AgentMessage[],
            nextIsCompleted = false,
            nextStreamingMessages = new Map<string, StreamingData>(),
            nextProps: Partial<React.ComponentProps<typeof AllMessagesMixed>> = {},
        ) {
            result.rerender(renderConversation(nextMessages, nextIsCompleted, nextStreamingMessages, nextProps));
        },
    };
}

function renderStacked(
    messages: AgentMessage[],
    isCompleted = true,
    props: Partial<React.ComponentProps<typeof AllMessagesMixed>> = {},
) {
    const bottomRef = React.createRef<HTMLDivElement>() as React.RefObject<HTMLDivElement>;
    const session = new UserSession({
        files: {
            getArtifactDownloadUrl: vi.fn(),
        },
    } as unknown as VertesiaClient);
    const routerContext = makeRouterContext();

    return render(
        <I18nProvider lng="en">
            <ReactRouterContext.Provider value={routerContext}>
                <UserSessionContext.Provider value={session}>
                    <AgentResourceResolverProvider value={testResourceResolver}>
                        <AllMessagesMixed
                            messages={messages}
                            bottomRef={bottomRef}
                            viewMode="stacked"
                            isCompleted={isCompleted}
                            artifactRunId="run-1"
                            {...props}
                        />
                    </AgentResourceResolverProvider>
                </UserSessionContext.Provider>
            </ReactRouterContext.Provider>
        </I18nProvider>,
    );
}

describe('AllMessagesMixed summary view', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-31T00:00:00.000Z'));
        Element.prototype.scrollTo = vi.fn();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('keeps the draft accompanying ask_user visible outside collapsed work', () => {
        renderSummary([
            makeMessage({
                timestamp: 1000,
                message: '## Draft agenda\n9:00 Welcome\n9:15 Platform foundations',
                details: {
                    event_class: 'activity',
                    display_role: 'tool_preamble',
                    tools: ['ask_user'],
                    activity_group_id: 'review-1',
                    streamed: true,
                },
            }),
            makeMessage({
                timestamp: 2000,
                message: 'Waiting for review...',
                details: {
                    tool: 'ask_user',
                    tool_status: 'running',
                    activity_group_id: 'review-1',
                },
            }),
            makeMessage({
                timestamp: 3000,
                type: AgentMessageType.REQUEST_INPUT,
                message: 'Does this agenda work?',
                details: { tool: 'ask_user', request_id: 'ask-1' },
            }),
        ]);

        expect(screen.getByRole('heading', { name: 'Draft agenda' })).not.toBeNull();
        expect(screen.getByText('Does this agenda work?')).not.toBeNull();
        expect(screen.getByRole('button', { name: /Worked\s*for/ }).getAttribute('aria-expanded')).toBe('false');
    });

    it('renders two stored messages identical but for their seq without a key collision', () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            renderStacked([
                makeMessage({ timestamp: 1_000, type: AgentMessageType.ANSWER, message: 'Same text', seq: 1 }),
                makeMessage({ timestamp: 1_000, type: AgentMessageType.ANSWER, message: 'Same text', seq: 2 }),
            ]);

            expect(screen.getAllByText('Same text')).toHaveLength(2);
            const keyWarnings = consoleError.mock.calls.filter((call) => String(call[0]).includes('same key'));
            expect(keyWarnings).toEqual([]);
        } finally {
            consoleError.mockRestore();
        }
    });

    it('renders two unnumbered messages of one millisecond that differ only by their details apart', () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            renderStacked([
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.ANSWER,
                    message: 'Same text',
                    details: { source: 'a' },
                }),
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.ANSWER,
                    message: 'Same text',
                    details: { source: 'b' },
                }),
            ]);

            expect(screen.getAllByText('Same text')).toHaveLength(2);
            const keyWarnings = consoleError.mock.calls.filter((call) => String(call[0]).includes('same key'));
            expect(keyWarnings).toEqual([]);
        } finally {
            consoleError.mockRestore();
        }
    });

    it('renders two progress reports of one batch and millisecond without a key collision', () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const progress = (seq: number, completed: number) =>
            makeMessage({
                timestamp: 1_000,
                type: AgentMessageType.BATCH_PROGRESS,
                message: '',
                seq,
                details: {
                    batch_id: 'batch-1',
                    tool_name: 'fetch',
                    total: 2,
                    completed,
                    succeeded: completed,
                    failed: 0,
                    items: [],
                    started_at: 900,
                },
            });
        try {
            renderStacked([progress(1, 1), progress(2, 2)]);

            const keyWarnings = consoleError.mock.calls.filter((call) => String(call[0]).includes('same key'));
            expect(keyWarnings).toEqual([]);
        } finally {
            consoleError.mockRestore();
        }
    });

    it('renders delivery status on user bubbles in summary view', () => {
        renderSummary([
            makeMessage({
                timestamp: 1_000,
                type: AgentMessageType.QUESTION,
                message: 'Find Japan news.',
                details: {
                    _deliveryStatus: 'consumed',
                    ack: 'message-1',
                },
            }),
        ]);

        expect(screen.getByLabelText('Message consumed')).not.toBeNull();
    });

    it('renders structured document editing input as a compact card', () => {
        renderSummary([
            makeMessage({
                timestamp: 1_000,
                type: AgentMessageType.QUESTION,
                message: 'Add one concrete example.',
                details: {
                    editing_action: {
                        operation_id: 'operation-1',
                        resource: { kind: 'store_document', document_id: 'document-1', name: 'Launch plan' },
                        action: 'comment',
                        anchor: {
                            block_id: 'list_item:10:24',
                            block_type: 'list_item',
                            exact_text: '- Preserve unrelated sections.',
                        },
                        comment: 'Add one concrete example.',
                    },
                },
            }),
        ]);

        expect(document.querySelector('[data-document-edit-action="comment"]')).not.toBeNull();
        expect(screen.getByText('Add one concrete example.')).not.toBeNull();
        expect(screen.queryByText('operation-1')).toBeNull();
    });

    it('renders delivery status on user messages in stacked view', () => {
        renderStacked([
            makeMessage({
                timestamp: 1_000,
                type: AgentMessageType.QUESTION,
                message: 'Find Japan news.',
                details: {
                    _deliveryStatus: 'sending',
                    _messageId: 'message-1',
                },
            }),
        ]);

        expect(screen.getByLabelText('Sending message')).not.toBeNull();
    });

    it('renders an acked stop marker as a right-aligned consumed status row', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.THOUGHT,
                    message: 'Searching',
                    details: {
                        tool: 'web_search',
                        tool_status: 'running',
                        tool_run_id: 'tool-1',
                    },
                }),
                makeMessage({
                    timestamp: 77_000,
                    type: AgentMessageType.IDLE,
                    message: 'Stopped. Waiting for your command...',
                    details: {
                        ack: 'stop-1',
                        status_reason: 'user_stopped',
                    },
                }),
            ],
            true,
        );

        expect(screen.getByTestId('summary-stopped-message')).not.toBeNull();
        expect(screen.getByText('You stopped after 1m 15s')).not.toBeNull();
        expect(screen.getByLabelText('Message consumed')).not.toBeNull();
        expect(screen.queryByText('Stopped. Waiting for your command...')).toBeNull();
    });

    it('renders the located citations of an answer as numbered chips', () => {
        const marker = '[cite:6b1214b1bcc709370d620887:p3-4]';
        renderSummary(
            [
                makeMessage({ timestamp: 1_000, type: AgentMessageType.QUESTION, message: 'When is payment due?' }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.ANSWER,
                    message: `Payment is due within 30 days ${marker}.`,
                    details: {
                        citations: [
                            {
                                marker,
                                object_id: '6b1214b1bcc709370d620887',
                                precision: 'block',
                                page: 3,
                                regions: [[72, 100, 272, 110]],
                                block_ids: ['p3-4'],
                            },
                        ],
                    },
                }),
            ],
            true,
        );

        expect(screen.getByRole('button', { name: 'Open the cited text, page 3' }).textContent).toBe('1');
        expect(screen.queryByText(/cite:/)).toBeNull();
    });

    it('renders completed tool activity as a collapsed Worked row that expands to tool details', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Find Japan news.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Searching for Japan news',
                    details: {
                        tool: 'web_search_serper',
                        tool_status: 'completed',
                        tool_run_id: 'tool-1',
                        query: 'Japan news',
                        output: 'Found 5 results',
                    },
                }),
                makeMessage({
                    timestamp: 5_000,
                    type: AgentMessageType.ANSWER,
                    message: 'Here are the headlines.',
                }),
            ],
            true,
        );

        expect(screen.getByText('Find Japan news.')).not.toBeNull();
        expect(screen.getByText('Here are the headlines.')).not.toBeNull();

        const workedRow = screen.getByRole('button', { name: /Worked\s*for\s*3s/ });
        expect(workedRow.getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByText('Found 5 results')).toBeNull();

        fireEvent.click(workedRow);

        expect(workedRow.getAttribute('aria-expanded')).toBe('true');
        expect(screen.queryByText('Search')).toBeNull();
        expect(screen.getByText('Japan news')).not.toBeNull();

        const toolRow = screen.getByRole('button', { name: /Japan news/ });
        expect(toolRow.getAttribute('aria-expanded')).toBe('false');
        fireEvent.click(toolRow);

        expect(screen.getByText('Tool')).not.toBeNull();
        expect(screen.getByText('web_search_serper')).not.toBeNull();
        expect(screen.getByText('Time')).not.toBeNull();
        expect(screen.getByText('Found 5 results')).not.toBeNull();
    });

    it('does not show post-tool thinking while the latest tool is still running', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Find Japan news.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Searching for Japan news',
                    details: {
                        tool: 'web_search_serper',
                        tool_status: 'running',
                        tool_run_id: 'tool-1',
                    },
                }),
            ],
            false,
        );

        expect(screen.getAllByRole('button', { name: /Working.*for/ })).toHaveLength(1);
        expect(screen.queryByTestId('post-tool-thinking-indicator')).toBeNull();
    });

    it('shows thinking below the active work group after its latest tool completes', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Find Japan news.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Searching for Japan news',
                    details: {
                        tool: 'web_search_serper',
                        tool_status: 'running',
                        tool_run_id: 'tool-1',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    message: 'Found Japan news',
                    details: {
                        tool: 'web_search_serper',
                        tool_status: 'completed',
                        tool_run_id: 'tool-1',
                    },
                }),
            ],
            false,
        );

        expect(screen.queryByRole('button', { name: /Worked\s*for/ })).toBeNull();
        expect(screen.getAllByRole('button', { name: /Working.*for/ })).toHaveLength(1);
        expect(screen.getByTestId('post-tool-thinking-indicator').textContent).toBe('Thinking...');
    });

    it('keeps showing thinking when the current display-role marker follows a completed tool', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Find Japan news.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Searching for Japan news',
                    details: {
                        event_class: 'activity',
                        tool: 'web_search_serper',
                        tool_status: 'running',
                        tool_run_id: 'tool-1',
                        activity_group_id: 'activity-1',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    message: 'Found Japan news',
                    details: {
                        event_class: 'activity',
                        tool: 'web_search_serper',
                        tool_status: 'completed',
                        tool_run_id: 'tool-1',
                        activity_group_id: 'activity-1',
                    },
                }),
                makeMessage({
                    timestamp: 4_000,
                    message: 'Thinking...',
                    details: {
                        event_class: 'activity',
                        display_role: 'thinking',
                        activity_id: '17',
                        activity_group_id: 'activity-1',
                    },
                }),
            ],
            false,
        );

        expect(screen.getAllByRole('button', { name: /Working.*for/ })).toHaveLength(1);
        expect(screen.getByTestId('post-tool-thinking-indicator').textContent).toBe('Thinking...');
    });

    it('replaces a completed tool’s progress title with an immediately visible resource deep link', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Create a market news agent.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Creating the Market Impact News agent...',
                    details: {
                        event_class: 'activity',
                        tool: 'create_interaction',
                        tool_status: 'completed',
                        tool_event: 'completed',
                        tool_run_id: 'tool-1',
                        duration_ms: 1_032,
                        resources: [
                            {
                                type: 'interaction',
                                id: 'interaction-1',
                                label: 'Daily Market Impact News Agent',
                                action: 'created',
                            },
                        ],
                    },
                }),
            ],
            true,
        );

        fireEvent.click(screen.getByRole('button', { name: /Worked\s*for/ }));

        const resourceActivity = document.querySelector('[data-agent-resource-activity]');
        expect(resourceActivity).not.toBeNull();
        expect(within(resourceActivity as HTMLElement).getByText('Created')).not.toBeNull();
        const resourceLink = within(resourceActivity as HTMLElement).getByRole('link', {
            name: /Daily Market Impact News Agent/,
        });
        expect(resourceLink.getAttribute('href')).toContain('/resources/interaction/interaction-1');
        expect(resourceLink.textContent).toBe('Daily Market Impact News Agent');
        expect(screen.queryByText('Creating the Market Impact News agent...')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: /Show details: Daily Market Impact News Agent/ }));
        expect(screen.getByText('create_interaction')).not.toBeNull();
        expect(document.querySelector('[data-agent-tool-resources]')).toBeNull();
        expect(screen.queryByText(/"type":\s*"interaction"/)).toBeNull();
        expect(screen.queryByText(/"duration_ms":\s*1032/)).toBeNull();
        expect(screen.queryByText('Details')).toBeNull();
    });

    it('opens each sub-agent from the row of the tool call that launched it', () => {
        const launchCall = (timestamp: number, id: string, event: 'started' | 'completed') =>
            makeMessage({
                timestamp,
                message: `Launching ${id}`,
                details: {
                    event_class: 'activity',
                    tool: 'launch_workstream',
                    tool_use_id: `tool-${id}`,
                    tool_event: event,
                    tool_status: event === 'started' ? 'running' : 'completed',
                    activity_group_id: 'activity-1',
                },
            });
        const launched = (timestamp: number, id: string) =>
            makeMessage({
                timestamp,
                type: AgentMessageType.UPDATE,
                message: `Workstream "${id}" launched`,
                workstream_id: id,
                details: {
                    event_class: 'activity',
                    workstream_event: 'launched',
                    workstream_id: id,
                    launch_id: `launch-${id}`,
                    launch_tool_use_id: `tool-${id}`,
                },
            });
        const onActiveWorkstreamChange = vi.fn();
        renderSummary(
            [
                makeMessage({ timestamp: 1_000, type: AgentMessageType.QUESTION, message: 'Compare the suppliers.' }),
                launchCall(2_000, 'alpha', 'started'),
                launched(3_000, 'alpha'),
                launchCall(4_000, 'alpha', 'completed'),
                launchCall(5_000, 'beta', 'started'),
                launched(6_000, 'beta'),
            ],
            false,
            new Map(),
            { activeWorkstream: 'all', onActiveWorkstreamChange },
        );
        for (const worked of screen.queryAllByRole('button', { name: /^Worked/ })) {
            if (worked.getAttribute('aria-expanded') !== 'true') fireEvent.click(worked);
        }
        fireEvent.click(screen.getAllByText('Launching alpha').at(-1) as HTMLElement);
        fireEvent.click(screen.getByRole('button', { name: 'Open Alpha' }));
        expect(onActiveWorkstreamChange).toHaveBeenLastCalledWith('alpha');
        fireEvent.click(screen.getAllByText('Launching beta').at(-1) as HTMLElement);
        fireEvent.click(screen.getByRole('button', { name: 'Open Beta' }));
        expect(onActiveWorkstreamChange).toHaveBeenLastCalledWith('beta');
    });

    it('keeps same-iteration tool detail panels matched to their own tool identity', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Launch France and Japan news workstreams.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message:
                        'Updating the project plan to mark both workstream launches as completed and the monitoring phase as in-progress...',
                    details: {
                        event_class: 'activity',
                        tool: 'update_plan',
                        tool_run_id: 'update_plan',
                        tool_use_id: 'update_plan',
                        tool_iteration: 7,
                        tool_status: 'running',
                        tool_event: 'started',
                        activity_group_id: 'activity-7',
                        message_to_human:
                            'Updating the project plan to mark both workstream launches as completed and the monitoring phase as in-progress...',
                    },
                }),
                makeMessage({
                    timestamp: 2_500,
                    message: 'Launching the Japan news headline gathering workstream...',
                    details: {
                        event_class: 'activity',
                        tool: 'launch_workstream',
                        tool_run_id: 'launch_workstream',
                        tool_use_id: 'launch_workstream',
                        tool_iteration: 7,
                        tool_status: 'running',
                        tool_event: 'started',
                        activity_group_id: 'activity-7',
                        message_to_human: 'Launching the Japan news headline gathering workstream...',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.UPDATE,
                    message: 'Updating 3 tasks of our plan.',
                    details: {
                        updates: [
                            { task_id: 1, status: 'completed' },
                            { task_id: 2, status: 'completed' },
                            { task_id: 3, status: 'in_progress' },
                        ],
                    },
                }),
                makeMessage({
                    timestamp: 3_001,
                    type: AgentMessageType.PLAN,
                    message:
                        'Both news workstreams (France and Japan) have been successfully launched. We are now entering the monitoring phase.',
                    details: {
                        plan: [
                            { id: 1, status: 'completed', goal: 'Launch France workstream' },
                            { id: 2, status: 'completed', goal: 'Launch Japan workstream' },
                            { id: 3, status: 'in_progress', goal: 'Monitor both workstreams' },
                        ],
                    },
                }),
                makeMessage({
                    timestamp: 4_000,
                    type: AgentMessageType.ANSWER,
                    message: 'Done.',
                }),
            ],
            true,
        );

        fireEvent.click(screen.getByRole('button', { name: /Worked\s*for\s*2s/ }));

        const updatePlanRow = screen.getByRole('button', { name: /Updating the project plan/ });
        expect(screen.queryByRole('button', { name: /Updating 3 tasks/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /Both news workstreams/ })).toBeNull();

        fireEvent.click(updatePlanRow);

        expect(screen.getByText('update_plan')).not.toBeNull();
        expect(screen.queryByText('launch_workstream')).toBeNull();
        expect(screen.getByText(/"updates"/)).not.toBeNull();

        const launchWorkstreamRow = screen.getByRole('button', { name: /Launching the Japan news/ });
        fireEvent.click(launchWorkstreamRow);

        expect(screen.getByText('launch_workstream')).not.toBeNull();
    });

    it('renders active tool activity as an expanded Working row', () => {
        renderSummary([
            makeMessage({
                timestamp: Date.now() - 2_000,
                type: AgentMessageType.QUESTION,
                message: 'Check the latest build status.',
            }),
            makeMessage({
                timestamp: Date.now() - 1_000,
                message: 'Running build',
                details: {
                    tool: 'bash',
                    tool_status: 'running',
                    tool_run_id: 'tool-1',
                    command: 'pnpm run build',
                },
            }),
        ]);

        const workingRow = screen.getByRole('button', { name: /Working\s*for\s*1s/ });
        expect(workingRow.getAttribute('aria-expanded')).toBe('true');
        expect(screen.queryByText('Bash')).toBeNull();
        expect(screen.getByText('Running build')).not.toBeNull();
        expect(screen.queryByText('$ pnpm run build')).toBeNull();

        const toolRow = screen.getByRole('button', { name: /Running build/ });
        fireEvent.click(toolRow);

        expect(screen.queryByText('Shell')).toBeNull();
        expect(screen.getByText('$ pnpm run build')).not.toBeNull();
        expect(screen.queryByText('Running')).toBeNull();
    });

    it('keeps a pending tool approval prompt inside the active work row', () => {
        const onSendMessage = vi.fn();

        renderSummary(
            [
                makeMessage({
                    timestamp: Date.now() - 4_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Create a news report.',
                }),
                makeMessage({
                    timestamp: Date.now() - 3_000,
                    message: 'Creating document from artifact...',
                    details: {
                        event_class: 'activity',
                        tool: 'create_document',
                        tool_run_id: 'create_document',
                        tool_use_id: 'create_document',
                        tool_status: 'running',
                        tool_event: 'started',
                        activity_group_id: 'activity-approval',
                        message_to_human: 'Creating document from artifact...',
                    },
                }),
                makeMessage({
                    timestamp: Date.now() - 1_000,
                    type: AgentMessageType.REQUEST_INPUT,
                    message: 'Approve Create Document: name News Headlines Today?',
                    details: {
                        request_id: 'create_document:name:News Headlines Today',
                        tool_approval: {
                            approval_key: 'create_document:name:News Headlines Today',
                            tool_name: 'create_document',
                            tool_title: 'Create Document',
                            target: 'name:News Headlines Today',
                        },
                        ux: {
                            options: [
                                { id: 'allow_once', label: 'Allow once' },
                                { id: 'allow_for_run', label: 'Allow this action for this run' },
                                { id: 'deny', label: 'Deny' },
                            ],
                        },
                    },
                }),
            ],
            false,
            new Map(),
            { onSendMessage },
        );

        expect(screen.queryByRole('button', { name: /Worked\s*for/ })).toBeNull();
        const workingRow = screen.getByRole('button', { name: /Working\s*for/ });
        expect(workingRow.getAttribute('aria-expanded')).toBe('true');
        expect(screen.getByText('Creating document from artifact...')).not.toBeNull();
        expect(screen.getByText('Approve Create Document: News Headlines Today?')).not.toBeNull();
        expect(screen.queryByText('Approve Create Document: name News Headlines Today?')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: /Allow once/ }));

        expect(onSendMessage).toHaveBeenCalledWith('allow_once', {
            tool_approval_response: {
                decision: 'allow_once',
                approval_key: 'create_document:name:News Headlines Today',
            },
            request_input_response: {
                request_id: 'create_document:name:News Headlines Today',
            },
        });
    });

    it('keeps an approved tool approval continuation in the same active work row', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Create a news report.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Creating the permanent news report document in the project repository...',
                    details: {
                        event_class: 'activity',
                        tool: 'create_document',
                        tool_run_id: 'create_document',
                        tool_use_id: 'create_document',
                        tool_status: 'running',
                        tool_event: 'started',
                        activity_group_id: 'activity-approval',
                        message_to_human: 'Creating the permanent news report document in the project repository...',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.REQUEST_INPUT,
                    message: 'Approve Create Document: Japan Daily News Report - June 22, 2026?',
                    details: {
                        tool_approval: {
                            approval_key: 'create_document:name:Japan Daily News Report - June 22, 2026',
                            tool_name: 'create_document',
                            tool_title: 'Create Document',
                            target: 'name:Japan Daily News Report - June 22, 2026',
                        },
                        ux: {
                            options: [
                                { id: 'allow_once', label: 'Allow once' },
                                { id: 'allow_for_run', label: 'Allow this action for this run' },
                                { id: 'deny', label: 'Deny' },
                            ],
                        },
                    },
                }),
                makeMessage({
                    timestamp: 4_000,
                    type: AgentMessageType.QUESTION,
                    message: 'allow_for_run',
                }),
            ],
            false,
        );

        expect(screen.queryByRole('button', { name: /Worked\s*for/ })).toBeNull();
        expect(screen.getAllByRole('button', { name: /Working\s*for/ })).toHaveLength(1);
        expect(
            screen.getByText('Creating the permanent news report document in the project repository...'),
        ).not.toBeNull();
        expect(screen.queryByText('Approve Create Document: Japan Daily News Report - June 22, 2026?')).toBeNull();
        expect(screen.queryByText('allow_for_run')).toBeNull();
    });

    it('expands tool rows that only have metadata', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Warm the cache.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Loading cache',
                    details: {
                        tool: 'cache_loader',
                        tool_status: 'completed',
                        tool_run_id: 'tool-cache',
                    },
                }),
            ],
            true,
        );

        fireEvent.click(screen.getByRole('button', { name: /Worked\s*for/ }));

        const toolRow = screen.getByRole('button', { name: /Loading cache/ });
        expect(toolRow.getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByText('cache_loader')).toBeNull();

        fireEvent.click(toolRow);

        expect(toolRow.getAttribute('aria-expanded')).toBe('true');
        expect(screen.getByText('Tool')).not.toBeNull();
        expect(screen.getByText('cache_loader')).not.toBeNull();
        expect(screen.getByText('Time')).not.toBeNull();
        expect(screen.queryByRole('button', { name: 'Copy tool details' })).toBeNull();
    });

    it('renders workstream launch events as inline workstream rows', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Check the app.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.UPDATE,
                    message: 'Workstream "qa_tasks" launched',
                    workstream_id: 'qa_tasks',
                    details: {
                        event_class: 'activity',
                        workstream_event: 'launched',
                        launch_id: 'launch-1',
                        workstream_id: 'qa_tasks',
                        kind: 'agent',
                        interaction: 'sys:BrowserAgent',
                        child_workflow_id: 'workstream:qa_tasks',
                        child_workflow_run_id: 'run-qa-tasks',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.ANSWER,
                    message: 'Main agent response.',
                }),
                makeMessage({
                    timestamp: 4_000,
                    type: AgentMessageType.ANSWER,
                    message: 'Workstream-only result.',
                    workstream_id: 'qa_tasks',
                }),
            ],
            true,
        );

        expect(screen.getByText('Workstreams')).not.toBeNull();
        expect(screen.getByText('QA Tasks')).not.toBeNull();
        expect(screen.getByText('Browser Agent')).not.toBeNull();
        expect(screen.queryByText('Workstream-only result.')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: /QA Tasks/ }));

        expect(screen.getByRole('button', { name: 'Back to main agent' })).not.toBeNull();
        expect(screen.getByText('Workstream-only result.')).not.toBeNull();
        expect(screen.queryByText('Main agent response.')).toBeNull();
        expect(screen.queryByText('Workstreams')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Back to main agent' }));

        expect(screen.getByText('Main agent response.')).not.toBeNull();
    });

    it('keeps the requested workstream until the stored messages are there', () => {
        const onActiveWorkstreamChange = vi.fn();
        const requested = { activeWorkstream: 'research', onActiveWorkstreamChange };
        const { rerenderSummary } = renderSummary([], false, undefined, { ...requested, isHistoryLoading: true });
        expect(onActiveWorkstreamChange).not.toHaveBeenCalled();

        const message = makeMessage({
            type: AgentMessageType.THOUGHT,
            message: 'Searching',
            workstream_id: 'research',
        });
        rerenderSummary([message], false, undefined, requested);
        expect(onActiveWorkstreamChange).not.toHaveBeenCalled();

        rerenderSummary([{ ...message, workstream_id: 'main' }], false, undefined, requested);
        expect(onActiveWorkstreamChange).toHaveBeenCalledWith('all');
    });

    it('closes the tab of a workstream at an end that repeats the answer', () => {
        const answer = makeMessage({ timestamp: 3_000, type: AgentMessageType.ANSWER, message: 'All done.' });
        const { container } = renderStacked([
            makeMessage({ timestamp: 1_000, type: AgentMessageType.QUESTION, message: 'Hello' }),
            makeMessage({ timestamp: 2_000, message: 'Searching', workstream_id: 'research' }),
            answer,
            // The transcript shows this text once.
            { ...answer, timestamp: 3_500, type: AgentMessageType.COMPLETE },
        ]);
        expect(container.querySelectorAll('.lucide-clock')).toHaveLength(0);
        expect(container.querySelectorAll('.lucide-circle-x')).toHaveLength(1);
    });

    it('keeps the existing back action visible for an empty selected workstream', () => {
        renderSummary([
            makeMessage({
                timestamp: 1_000,
                type: AgentMessageType.QUESTION,
                message: 'Implement a type for a contract.',
            }),
            makeMessage({
                timestamp: 2_000,
                type: AgentMessageType.UPDATE,
                message: 'Workstream "app_development_process" launched',
                workstream_id: 'app_development_process',
                details: {
                    event_class: 'activity',
                    workstream_event: 'launched',
                    launch_id: 'launch-process',
                    workstream_id: 'app_development_process',
                    kind: 'process',
                    process_run_id: 'process-run-1',
                    process_workflow_id: 'process-wf-1',
                    process_name: 'App Development Process',
                },
            }),
            makeMessage({
                timestamp: 3_000,
                type: AgentMessageType.ANSWER,
                message: 'Main agent response.',
            }),
        ]);

        fireEvent.click(screen.getByRole('button', { name: /App Development Process/ }));

        expect(screen.getByRole('button', { name: 'Back to main agent' })).not.toBeNull();
        expect(screen.getByText('No messages in this workstream yet...')).not.toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Back to main agent' }));

        expect(screen.getByText('Main agent response.')).not.toBeNull();
    });

    it('renders relayed Process progress in the selected workstream', () => {
        renderSummary([
            makeMessage({
                timestamp: 1_000,
                type: AgentMessageType.QUESTION,
                message: 'Implement a type for a contract.',
            }),
            makeMessage({
                timestamp: 2_000,
                type: AgentMessageType.UPDATE,
                message: 'Workstream "app_development_process" launched',
                workstream_id: 'app_development_process',
                details: {
                    event_class: 'activity',
                    workstream_event: 'launched',
                    launch_id: 'launch-process',
                    workstream_id: 'app_development_process',
                    kind: 'process',
                    process_run_id: 'process-run-1',
                    process_workflow_id: 'process-wf-1',
                    process_name: 'App Development Process',
                },
            }),
            makeMessage({
                timestamp: 3_000,
                type: AgentMessageType.UPDATE,
                message: 'Process running at implementation (agent, sequence 2).',
                workstream_id: 'app_development_process',
                details: {
                    event_class: 'activity',
                    process_event: 'progress',
                    launch_id: 'launch-process',
                    workstream_id: 'app_development_process',
                    kind: 'process',
                    process_run_id: 'process-run-1',
                    process_workflow_id: 'process-wf-1',
                    process_name: 'App Development Process',
                    phase: 'executing_tool',
                    current_step: 'implementation',
                    process_status: 'running',
                    process_current_node: 'implementation',
                    process_current_node_type: 'agent',
                    process_sequence: 2,
                },
            }),
            makeMessage({
                timestamp: 4_000,
                type: AgentMessageType.ANSWER,
                message: 'Main agent response.',
            }),
        ]);

        fireEvent.click(screen.getByRole('button', { name: /App Development Process/ }));

        expect(screen.getByRole('button', { name: 'Back to main agent' })).not.toBeNull();
        expect(screen.getByText('Process running at implementation (agent, sequence 2).')).not.toBeNull();
        expect(screen.queryByText('Main agent response.')).toBeNull();
    });

    it('keeps streamed and persisted child output in the owning workstream throughout its lifecycle', () => {
        const question = makeMessage({
            timestamp: 1_000,
            type: AgentMessageType.QUESTION,
            message: 'Research the launch plan.',
        });
        const launch = makeMessage({
            timestamp: 2_000,
            type: AgentMessageType.UPDATE,
            message: 'Research workstream launched',
            workstream_id: 'research',
            details: {
                event_class: 'activity',
                workstream_event: 'launched',
                launch_id: 'launch-research',
                workstream_id: 'research',
                child_workflow_id: 'workstream:research',
                child_workflow_run_id: 'run-research',
            },
        });
        const sourceMessages = [question, launch];
        const streamingMessages = new Map<string, StreamingData>([
            [
                'research-stream',
                {
                    text: 'Research is still streaming.',
                    startTimestamp: 3_000,
                    workstreamId: 'research',
                },
            ],
        ]);
        const { rerenderSummary } = renderSummary(sourceMessages, false, streamingMessages, {
            workstreamSourceMessages: sourceMessages,
            activeWorkstream: 'all',
        });

        expect(screen.queryByText('Research is still streaming.')).toBeNull();

        rerenderSummary(sourceMessages, false, streamingMessages, {
            workstreamSourceMessages: sourceMessages,
            activeWorkstream: 'research',
        });
        expect(screen.getByText('Research is still streaming.')).not.toBeNull();

        const persistedChildAnswer = makeMessage({
            timestamp: 4_000,
            type: AgentMessageType.ANSWER,
            message: 'Research is complete.',
            workstream_id: 'research',
            details: { streamed: true },
        });
        const completedMessages = [...sourceMessages, persistedChildAnswer];

        rerenderSummary(completedMessages, true, new Map(), {
            workstreamSourceMessages: completedMessages,
            activeWorkstream: 'research',
        });
        expect(screen.getByText('Research is complete.')).not.toBeNull();

        rerenderSummary(completedMessages, true, new Map(), {
            workstreamSourceMessages: completedMessages,
            activeWorkstream: 'all',
        });
        expect(screen.queryByText('Research is complete.')).toBeNull();
    });

    it('renders first child workflow activity as a workstream row when the launch event is missing', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Check the app.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.UPDATE,
                    message: 'Browser agent started.',
                    workstream_id: 'legacy_browser',
                    details: {
                        event_class: 'activity',
                        workstream_id: 'legacy_browser',
                        interaction: 'sys:BrowserAgent',
                        child_workflow_id: 'workstream:legacy_browser',
                        child_workflow_run_id: 'run-legacy-browser',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.ANSWER,
                    message: 'Main agent response.',
                }),
                makeMessage({
                    timestamp: 4_000,
                    type: AgentMessageType.ANSWER,
                    message: 'Legacy workstream-only result.',
                    workstream_id: 'legacy_browser',
                }),
            ],
            true,
        );

        expect(screen.getByText('Workstreams')).not.toBeNull();
        expect(screen.getByText('Legacy Browser')).not.toBeNull();
        expect(screen.getByText('Browser Agent')).not.toBeNull();
        expect(screen.queryByText('Legacy workstream-only result.')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: /Legacy Browser/ }));

        expect(screen.getByRole('button', { name: 'Back to main agent' })).not.toBeNull();
        expect(screen.getByText('Legacy workstream-only result.')).not.toBeNull();
        expect(screen.queryByText('Main agent response.')).toBeNull();
        expect(screen.queryByText('Workstreams')).toBeNull();
    });

    it('does not render a failed pre-launch workstream activity as a clickable workstream row', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Create a bookmark.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.UPDATE,
                    message: 'Provisioning browser sandbox for "Create Bookmark"...',
                    workstream_id: 'create_bookmark',
                    details: {
                        event_class: 'activity',
                        workstream_id: 'create_bookmark',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.ERROR,
                    message: 'Failed to provision browser sandbox: Request failed with status code 502',
                    workstream_id: 'create_bookmark',
                    details: {
                        event_class: 'activity',
                        workstream_id: 'create_bookmark',
                    },
                }),
            ],
            true,
        );

        expect(screen.queryByText('Workstreams')).toBeNull();
        expect(screen.queryByText('Create Bookmark')).toBeNull();
        expect(screen.queryByText('Error')).toBeNull();
        expect(screen.queryByRole('button', { name: /Work needs attention/ })).toBeNull();
        expect(screen.getByRole('button', { name: /Working/ })).not.toBeNull();
        expect(screen.getByText(/Failed to provision browser sandbox/)).not.toBeNull();
    });

    it('suppresses JSON-only child workstream results in summary view', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Generate a picture.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.THOUGHT,
                    message: 'I am generating the image with a specialist agent.',
                    details: {
                        streamed: true,
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.UPDATE,
                    message: 'Workstream "ImageGeneratorAgent-16b7f73a-8e8e-40b7-b891-cb47a78c38c6" launched',
                    workstream_id: 'ImageGeneratorAgent-16b7f73a-8e8e-40b7-b891-cb47a78c38c6',
                    details: {
                        event_class: 'activity',
                        workstream_event: 'launched',
                        launch_id: 'launch-1',
                        workstream_id: 'ImageGeneratorAgent-16b7f73a-8e8e-40b7-b891-cb47a78c38c6',
                        kind: 'agent',
                        interaction: 'ImageGeneratorAgent',
                    },
                }),
                makeMessage({
                    timestamp: 4_000,
                    type: AgentMessageType.ANSWER,
                    message: '{"generated_images":["store:object-1"]}',
                    workstream_id: 'ImageGeneratorAgent-16b7f73a-8e8e-40b7-b891-cb47a78c38c6',
                    details: {
                        event_class: 'user_content',
                        streamed: true,
                    },
                }),
                makeMessage({
                    timestamp: 5_000,
                    type: AgentMessageType.ANSWER,
                    message: 'I saved the generated image as a content object.',
                    workstream_id: 'main',
                }),
            ],
            true,
            new Map([
                [
                    'stream-json',
                    {
                        text: '{"generated_images":["store:object-2"]}',
                        workstreamId: 'ImageGeneratorAgent-16b7f73a-8e8e-40b7-b891-cb47a78c38c6',
                        isComplete: true,
                        startTimestamp: 4_500,
                    },
                ],
            ]),
        );

        expect(screen.getByText('Generate a picture.')).not.toBeNull();
        expect(screen.getByText('Image Generator Agent')).not.toBeNull();
        expect(screen.getByText('I saved the generated image as a content object.')).not.toBeNull();
        expect(screen.queryByText(/generated_images/)).toBeNull();
        expect(screen.queryByText(/store:object/)).toBeNull();
    });

    it('renders question attachment markdown as a store object link in summary view', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: [
                        'what is in this image?',
                        '',
                        'Attachments:',
                        '[tokyo-tower_1 (1).jpg](/store/objects/6a17fc9544c9629943624589)',
                    ].join('\n'),
                }),
            ],
            true,
            new Map(),
            {
                StoreLinkComponent: ({ href, documentId, children }) => (
                    <a href={href} data-document-id={documentId}>
                        {children}
                    </a>
                ),
            },
        );

        const link = screen.getByRole('link', { name: 'tokyo-tower_1 (1).jpg' });

        expect(screen.getByText('what is in this image?')).not.toBeNull();
        expect(screen.queryByText('Attachments:')).toBeNull();
        expect(link.getAttribute('href')).toBe('/store/objects/6a17fc9544c9629943624589');
        expect(link.getAttribute('data-document-id')).toBe('6a17fc9544c9629943624589');
        expect(screen.queryByText('[tokyo-tower_1 (1).jpg](/store/objects/6a17fc9544c9629943624589)')).toBeNull();
    });

    it('normalizes document attachment links to store object ids', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: ['review this', '', 'Attachments:', '[brief.pdf](document:doc-123)'].join('\n'),
                }),
            ],
            true,
            new Map(),
            {
                StoreLinkComponent: ({ href, documentId, children }) => (
                    <a href={href} data-document-id={documentId}>
                        {children}
                    </a>
                ),
            },
        );

        const link = screen.getByRole('link', { name: 'brief.pdf' });

        expect(link.getAttribute('href')).toBe('document:doc-123');
        expect(link.getAttribute('data-document-id')).toBe('doc-123');
    });

    it('renders uploaded image artifacts as attachments instead of raw markdown', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: [
                        'what is in this image?',
                        '',
                        '**Uploaded Artifacts:**',
                        '- [tokyo.png](artifact:files/tokyo.png) (image - use view_image tool)',
                    ].join('\n'),
                }),
            ],
            true,
        );

        expect(screen.getByText('what is in this image?')).not.toBeNull();
        expect(screen.getByText('tokyo.png')).not.toBeNull();
        expect(screen.queryByText(/Uploaded Artifacts/i)).toBeNull();
        expect(screen.queryByText(/\[tokyo\.png\]/)).toBeNull();
    });

    it('leaves markdown table column widths to the browser inside a horizontal scroll wrapper', () => {
        renderSummary([
            makeMessage({
                type: AgentMessageType.ANSWER,
                message: [
                    '| Item | Category | Notes |',
                    '| --- | --- | --- |',
                    '| A1 — Lorem ipsum dolor | Consectetur adipiscing | Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam. |',
                    '| A2 — Sit amet elit | Tempor | Quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. |',
                ].join('\n'),
            }),
        ]);

        const table = screen.getByRole('table');

        // Fixed widths computed from text length collapsed short-text columns beside long prose.
        expect(table.querySelector('colgroup')).toBeNull();
        expect(table.getAttribute('style')).toBeNull();
        expect(table.parentElement?.classList.contains('overflow-x-auto')).toBe(true);
    });

    it('sizes ordered-list indents in summary markdown from the widest marker', () => {
        const { container } = renderSummary([
            makeMessage({
                type: AgentMessageType.ANSWER,
                message: Array.from({ length: 12 }, (_value, index) => `${index + 1}. Lorem ipsum`).join('\n'),
            }),
        ]);

        const list = container.querySelector('.agent-markdown ol') as HTMLOListElement;
        expect(list.style.getPropertyValue('--ol-marker-digits')).toBe('2');

        // The summary stylesheet overrides the .vprose list rule, so it must size the indent from the same
        // variable: a fixed padding cut the leading digit off "10." and beyond.
        const listRules = Array.from(
            agentMarkdownStyles.matchAll(
                /\.agent-markdown ol:not\(:where\(\.not-prose, \.not-prose \*\)\)\s*\{([^}]*)\}/g,
            ),
            (match) => match[1],
        );
        expect(listRules.some((rule) => rule.includes('var(--ol-marker-digits'))).toBe(true);
        expect(listRules.some((rule) => /padding-(left|inline-start):\s*[\d.]+r?em/.test(rule))).toBe(false);
    });

    it('merges legacy activity progress rows with different tool run ids', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Build the app.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Running production build preflight...',
                    details: {
                        activity_group_id: 'activity-8',
                        tool: 'execute_shell',
                        tool_run_id: 'wrapper-run',
                        tool_status: 'running',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    message: '$ cd ~/src && pnpm run build completed successfully',
                    details: {
                        activity_group_id: 'activity-8',
                        tool: 'execute_shell',
                        tool_run_id: 'progress-run',
                        tool_status: 'completed',
                        output: 'Build output',
                    },
                }),
            ],
            true,
        );

        const workedRow = screen.getByRole('button', { name: /Worked\s*for\s*1s/ });
        fireEvent.click(workedRow);

        expect(screen.getByRole('button', { name: /Running production build preflight/ })).not.toBeNull();
        expect(screen.queryByRole('button', { name: /\$ cd ~\/src/ })).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: /Running production build preflight/ }));

        expect(screen.getByText('$ cd ~/src && pnpm run build completed successfully')).not.toBeNull();
        expect(screen.getByText('Build output')).not.toBeNull();
        expect(screen.queryByText('Success')).toBeNull();
    });

    it('merges legacy plan update rows with the preceding update_plan tool row', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'What are the news headlines in France today?',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: "Updating the plan and performing a Google web search for today's headlines in France.",
                    details: {
                        event_class: 'activity',
                        tool: 'update_plan',
                        tool_run_id: 'update_plan',
                        tool_status: 'running',
                        tool_event: 'started',
                        activity_group_id: 'activity-4',
                        message_to_human:
                            "Updating the plan and performing a Google web search for today's headlines in France.",
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.UPDATE,
                    message: 'Updating 2 tasks of our plan.',
                    details: {
                        updates: [
                            { task_id: 1, status: 'completed' },
                            { task_id: 2, status: 'in_progress' },
                        ],
                    },
                }),
                makeMessage({
                    timestamp: 4_000,
                    type: AgentMessageType.PLAN,
                    message:
                        'Task 1 (Learn the web search skill) has been completed successfully. Now commencing Task 2.',
                    details: {
                        plan: [
                            { id: 1, goal: 'Learn the web search skill', status: 'completed' },
                            { id: 2, goal: "Search for today's headlines in France", status: 'in_progress' },
                        ],
                    },
                }),
            ],
            true,
        );

        fireEvent.click(screen.getByRole('button', { name: /Worked\s*for/ }));

        const planRow = screen.getByRole('button', {
            name: /Updating the plan and performing a Google web search/,
        });
        expect(planRow).not.toBeNull();
        expect(screen.queryByRole('button', { name: /Updating 2 tasks of our plan/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /Task 1 \(Learn the web search skill\)/ })).toBeNull();

        fireEvent.click(planRow);

        expect(screen.getByText('update_plan')).not.toBeNull();
        expect(screen.getByText('Started')).not.toBeNull();
        expect(screen.getByText('Ended')).not.toBeNull();
        expect(screen.getByText('Duration')).not.toBeNull();
    });

    it('copies expanded tool details without requiring the parent row click target', () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText },
        });

        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Find Japan news.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Searching for Japan news',
                    details: {
                        tool: 'web_search_serper',
                        tool_status: 'completed',
                        tool_run_id: 'tool-1',
                        query: 'Japan news',
                        output: 'Found 5 results',
                    },
                }),
            ],
            true,
        );

        fireEvent.click(screen.getByRole('button', { name: /Worked\s*for/ }));
        fireEvent.click(screen.getByRole('button', { name: /Japan news/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Copy tool details' }));

        expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Tool: web_search_serper'));
        expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Found 5 results'));
    });

    it('does not expand tool error details by default', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Publish the app.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Publishing app...',
                    details: {
                        activity_group_id: 'activity-10',
                        tool: 'app_publish',
                        tool_run_id: 'publish-wrapper',
                        tool_status: 'running',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.ERROR,
                    message: 'App publish blocked until preview validation passes',
                    details: {
                        activity_group_id: 'activity-10',
                        tool: 'app_publish',
                        tool_run_id: 'publish-progress',
                        tool_status: 'error',
                    },
                }),
            ],
            true,
        );

        expect(screen.queryByRole('button', { name: /Work needs attention/ })).toBeNull();
        const workRow = screen.getByRole('button', { name: /Worked\s*for\s*1s/ });
        fireEvent.click(workRow);

        const toolRow = screen.getByRole('button', { name: /Publishing app/ });
        expect(toolRow.getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByText('App publish blocked until preview validation passes')).toBeNull();

        fireEvent.click(toolRow);

        expect(screen.getByText('App publish blocked until preview validation passes')).not.toBeNull();
    });

    it('marks denied tool approvals as error rows with expandable approval details', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Create a document.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Writing the document to a temporary markdown file...',
                    details: {
                        event_class: 'activity',
                        activity_group_id: 'activity-approval-1',
                        tool: 'write_artifact',
                        tool_run_id: 'write-1',
                        tool_use_id: 'write-1',
                        tool_status: 'running',
                        tool_event: 'started',
                        message_to_human: 'Writing the document to a temporary markdown file...',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    message: 'User declined to use Write Artifact.',
                    details: {
                        event_class: 'activity',
                        activity_group_id: 'activity-approval-1',
                        tool: 'write_artifact',
                        tool_run_id: 'write-1',
                        tool_use_id: 'write-1',
                        tool_status: 'error',
                        tool_event: 'failed',
                        approval_decision: 'denied',
                        approval_request: {
                            tool_name: 'write_artifact',
                            tool_title: 'Write Artifact',
                            target: 'name:quotes.md',
                            approval_key: 'write_artifact:name:quotes.md',
                        },
                        input: {
                            name: 'quotes.md',
                            type: 'file',
                        },
                        observation: 'The user declined this tool action.',
                    },
                }),
            ],
            true,
        );

        expect(screen.queryByRole('button', { name: /Work needs attention\s*for/ })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Worked\s*for/ }));

        expect(screen.queryByRole('button', { name: /User declined to use Write Artifact/ })).toBeNull();
        const deniedRow = screen.getByRole('button', { name: /Writing the document.*Declined by user/ });
        expect(deniedRow.getAttribute('aria-expanded')).toBe('false');

        fireEvent.click(deniedRow);

        expect(screen.queryByText('Decision')).toBeNull();
        expect(screen.queryByText('denied')).toBeNull();
        expect(screen.queryByText('Approval request')).toBeNull();
        expect(screen.getAllByText(/quotes\.md/).length).toBeGreaterThan(0);
        const deniedMessage = screen.getByText('The user declined this tool action.');
        expect(deniedMessage.className).toContain('text-destructive');
    });

    it('does not split a denied approval into separate worked and attention rows', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Create a document.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Writing the document to a temporary markdown file...',
                    details: {
                        event_class: 'activity',
                        activity_group_id: 'activity-approval-2',
                        tool: 'write_artifact',
                        tool_run_id: 'write-2',
                        tool_use_id: 'write-2',
                        tool_status: 'running',
                        tool_event: 'started',
                        message_to_human: 'Writing the document to a temporary markdown file...',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.REQUEST_INPUT,
                    message: 'Approve Write Artifact: quotes.md?',
                    details: {
                        tool_approval: {
                            tool_name: 'write_artifact',
                            tool_title: 'Write Artifact',
                            action_summary: 'Write Artifact: quotes.md',
                            target: 'name:quotes.md',
                            approval_key: 'write_artifact:name:quotes.md',
                            input: {
                                name: 'quotes.md',
                                type: 'file',
                            },
                        },
                        ux: {
                            options: [
                                { id: 'allow_once', label: 'Allow once' },
                                { id: 'allow_for_run', label: 'Allow this action for this run' },
                                { id: 'deny', label: 'Deny' },
                            ],
                        },
                    },
                }),
                makeMessage({
                    timestamp: 4_000,
                    type: AgentMessageType.QUESTION,
                    message: 'deny',
                }),
                makeMessage({
                    timestamp: 5_000,
                    message: 'User declined to use Write Artifact.',
                    details: {
                        event_class: 'activity',
                        activity_group_id: 'activity-approval-2',
                        tool: 'write_artifact',
                        tool_run_id: 'write-2',
                        tool_use_id: 'write-2',
                        tool_status: 'error',
                        tool_event: 'failed',
                        approval_decision: 'denied',
                        approval_request: {
                            tool_name: 'write_artifact',
                            tool_title: 'Write Artifact',
                            target: 'name:quotes.md',
                            approval_key: 'write_artifact:name:quotes.md',
                        },
                        input: {
                            name: 'quotes.md',
                            type: 'file',
                        },
                        observation: 'The user declined this tool action.',
                    },
                }),
            ],
            true,
        );

        expect(screen.queryByText('Approve Write Artifact: quotes.md?')).toBeNull();
        expect(screen.queryByText('deny')).toBeNull();
        expect(screen.queryByRole('button', { name: /Work needs attention\s*for/ })).toBeNull();

        const workRows = screen.getAllByRole('button', { name: /Worked\s*for/ });
        expect(workRows).toHaveLength(1);
        fireEvent.click(workRows[0]);

        expect(screen.queryByRole('button', { name: /User declined to use Write Artifact/ })).toBeNull();
        expect(screen.getByRole('button', { name: /Writing the document.*Declined by user/ })).not.toBeNull();
    });

    it('renders a compact denied tool row for legacy approvals without lifecycle events', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Create a document.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Writing the document to a temporary markdown file...',
                    details: {
                        event_class: 'activity',
                        activity_group_id: 'activity-legacy-approval',
                        tool: 'write_artifact',
                        tool_run_id: 'write-legacy-1',
                        tool_status: 'running',
                        tool_event: 'started',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.REQUEST_INPUT,
                    message: 'Approve Write Artifact: quotes.md?',
                    details: {
                        tool_approval: {
                            tool_name: 'write_artifact',
                            tool_title: 'Write Artifact',
                            action_summary: 'Write Artifact: quotes.md',
                            target: 'name:quotes.md',
                            approval_key: 'write_artifact:name:quotes.md',
                            input: {
                                name: 'quotes.md',
                                type: 'file',
                            },
                        },
                        ux: {
                            options: [
                                { id: 'allow_once', label: 'Allow once' },
                                { id: 'allow_for_run', label: 'Allow this action for this run' },
                                { id: 'deny', label: 'Deny' },
                            ],
                        },
                    },
                }),
                makeMessage({
                    timestamp: 4_000,
                    type: AgentMessageType.QUESTION,
                    message: 'deny',
                }),
            ],
            true,
        );

        expect(screen.queryByText('Approve Write Artifact: quotes.md?')).toBeNull();
        expect(screen.queryByText('deny')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: /Worked\s*for/ }));
        const deniedRow = screen.getByRole('button', { name: /Write Artifact.*Declined by user/ });
        fireEvent.click(deniedRow);

        expect(screen.queryByText('Decision')).toBeNull();
        expect(screen.queryByText('denied')).toBeNull();
        expect(screen.queryByText('Approval request')).toBeNull();
        expect(screen.getAllByText(/quotes\.md/).length).toBeGreaterThan(0);
    });

    describe.each(['summary', 'stacked', 'activity'] as const)('request input in %s view', (mode) => {
        function renderPrompt(options: unknown) {
            const onSendMessage = vi.fn();
            const prompt = makeMessage({
                timestamp: 2_000,
                type: AgentMessageType.REQUEST_INPUT,
                message: 'Choose a response',
                details: { request_id: 'robust-ask', ux: { options, variant: 'default', multiSelect: false } },
            });
            if (mode === 'stacked') {
                renderStacked([prompt], false, { onSendMessage });
            } else if (mode === 'activity') {
                renderSummary(
                    [
                        makeMessage({
                            timestamp: 1_000,
                            message: 'Waiting for input',
                            details: {
                                event_class: 'activity',
                                tool: 'ask_user',
                                tool_run_id: 'ask-run',
                                tool_status: 'running',
                                activity_group_id: 'ask-group',
                            },
                        }),
                        { ...prompt, details: { ...prompt.details, activity_group_id: 'ask-group', tool: 'ask_user' } },
                        makeMessage({ timestamp: 3_000, message: 'Finished', type: AgentMessageType.COMPLETE }),
                    ],
                    true,
                    new Map(),
                    { onSendMessage },
                );
                fireEvent.click(screen.getByRole('button', { name: /Worked\s*for/ }));
            } else {
                renderSummary([prompt], false, new Map(), { onSendMessage });
            }
            return onSendMessage;
        }

        it.each([
            { name: 'a string', options: 'null' },
            { name: 'null', options: null },
            { name: 'a null entry', options: [null] },
            { name: 'an object label', options: [{ id: 'a', label: {} }] },
            { name: 'mixed valid and invalid entries', options: [{ id: 'a', label: 'A' }, null] },
        ])('allows text submission for $name', ({ options }) => {
            const onSendMessage = renderPrompt(options);
            fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Custom response' } });
            fireEvent.click(screen.getByRole('button', { name: 'Send' }));
            expect(onSendMessage).toHaveBeenCalledWith('Custom response', {
                request_input_response: { request_id: 'robust-ask' },
            });
        });

        it('preserves valid choices and their response IDs', () => {
            const onSendMessage = renderPrompt([{ id: 'a', label: 'Choice A' }]);
            fireEvent.click(screen.getByRole('button', { name: 'Choice A' }));
            expect(onSendMessage).toHaveBeenCalledWith('a', { request_input_response: { request_id: 'robust-ask' } });
            expect(screen.queryByRole('textbox')).toBeNull();
        });
    });

    it('renders pending ask options compactly in summary view', () => {
        renderSummary([
            makeMessage({
                timestamp: 1_000,
                type: AgentMessageType.REQUEST_INPUT,
                message: 'What is your favorite color?',
                details: {
                    ux: {
                        options: [
                            { id: 'red', label: 'Red', description: 'The color of fire and passion' },
                            { id: 'blue', label: 'Blue', description: 'The color of the sky and ocean' },
                        ],
                    },
                },
            }),
        ]);

        expect(screen.getByText('What is your favorite color?')).not.toBeNull();
        expect(screen.getByRole('button', { name: /Blue\s*The color of the sky and ocean/ })).not.toBeNull();
    });

    it.each(['the conversation', 'the activity of a run'])(
        'asks for an approval in the language of the page, in %s',
        async (place) => {
            const group = { activity_group_id: 'group-1' };
            const approval = makeMessage({
                timestamp: 2_000,
                type: AgentMessageType.REQUEST_INPUT,
                message: 'Approve Create Document: news.md?',
                details: {
                    ...group,
                    tool: 'ask_user',
                    tool_approval: {
                        approval_key: 'create_document:name:news.md',
                        tool_name: 'create_document',
                        tool_title: 'Create Document',
                        target: 'name:news.md',
                    },
                    ux: { options: [{ id: 'deny', label: 'Deny' }] },
                },
            });
            const step = makeMessage({
                timestamp: 1_000,
                message: 'Waiting for input',
                details: {
                    ...group,
                    event_class: 'activity',
                    tool: 'ask_user',
                    tool_run_id: 'ask-run',
                    tool_status: 'running',
                },
            });
            const end = makeMessage({ timestamp: 3_000, message: 'Finished', type: AgentMessageType.COMPLETE });
            const isActivity = place !== 'the conversation';
            renderSummary(isActivity ? [step, approval, end] : [approval], isActivity, new Map(), {}, 'fr');
            await act(() => i18nInstance.changeLanguage('fr'));
            if (isActivity) fireEvent.click(screen.getAllByRole('button', { expanded: false })[0]);
            expect(screen.getByText('Refuser')).not.toBeNull();
            expect(screen.queryByText('Deny')).toBeNull();
        },
    );

    it('renders legacy field-prefixed tool approval prompts with a friendly target in summary view', () => {
        renderSummary([
            makeMessage({
                timestamp: 1_000,
                type: AgentMessageType.REQUEST_INPUT,
                message: 'Approve Create Document: name News Headlines Today?',
                details: {
                    tool_approval: {
                        approval_key: 'create_document:name:News Headlines Today',
                        tool_name: 'create_document',
                        tool_title: 'Create Document',
                        target: 'name:News Headlines Today',
                    },
                    ux: {
                        options: [
                            { id: 'allow_once', label: 'Allow once' },
                            { id: 'allow_for_run', label: 'Allow this action for this run' },
                            { id: 'deny', label: 'Deny' },
                        ],
                    },
                },
            }),
        ]);

        expect(screen.getByText('Approve Create Document: News Headlines Today?')).not.toBeNull();
        expect(screen.queryByText('Approve Create Document: name News Headlines Today?')).toBeNull();
    });

    it.each([
        { after: 'nothing', event: undefined },
        { after: 'a refusal', event: { type: 'input.answered', outcome: 'declined' } as const },
        { after: 'the timeout', event: { type: 'input.closed', reason: 'timeout' } as const },
    ])('shows the form of a question until it is closed: after $after', ({ event }) => {
        const formControls = event ? 0 : 1;
        const messages = [
            makeFormQuestion(),
            ...(event
                ? [
                      makeMessage({
                          timestamp: 2_000,
                          type: AgentMessageType.UPDATE,
                          message: 'Question closed.',
                          details: {
                              event_class: 'activity',
                              event: { ...event, request_id: 'request-1', tool_use_id: 'request-1' },
                          },
                      }),
                  ]
                : []),
        ];
        renderSummary(messages, false, new Map(), { onSendMessage: vi.fn() });

        expect(screen.getByText('Where should it run?')).not.toBeNull();
        expect(screen.queryAllByRole('button', { name: 'Submit' })).toHaveLength(formControls);
        expect(screen.queryAllByRole('textbox', { name: 'Region' })).toHaveLength(formControls);
    });

    it('shows the whole text of a form question, and nothing to fill in, where no answer can be sent', () => {
        renderSummary([makeFormQuestion()]);

        expect(screen.getByText(/Region \(required\)/)).not.toBeNull();
        expect(screen.queryByRole('button', { name: /Submit|Decline|Send/ })).toBeNull();
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('keeps only the ask question after the user answers in summary view', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.REQUEST_INPUT,
                    message: 'What is your favorite color?',
                    details: {
                        ux: {
                            options: [
                                { id: 'red', label: 'Red', description: 'The color of fire and passion' },
                                { id: 'blue', label: 'Blue', description: 'The color of the sky and ocean' },
                            ],
                        },
                    },
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.QUESTION,
                    message: 'blue',
                }),
            ],
            true,
        );

        expect(screen.getByText('What is your favorite color?')).not.toBeNull();
        expect(screen.getByText('blue')).not.toBeNull();
        expect(screen.queryByText('The color of the sky and ocean')).toBeNull();
        expect(screen.queryByRole('button', { name: /Blue/ })).toBeNull();
    });

    it('hides denied tool approval prompts when the stream contains a denied tool event', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.REQUEST_INPUT,
                    message: 'Approve Write Artifact for japan_news_2026_06_21.md?',
                    details: {
                        tool_approval: {
                            approval_key: 'write_artifact:name:japan_news_2026_06_21.md',
                            tool_name: 'write_artifact',
                            tool_title: 'Write Artifact',
                            target: 'name:japan_news_2026_06_21.md',
                            input: {
                                name: 'japan_news_2026_06_21.md',
                                content_ref: {
                                    display_ref: 'artifact:tool-inputs/write_artifact/write_artifact.txt',
                                },
                            },
                        },
                        ux: {
                            options: [
                                { id: 'allow_once', label: 'Allow once' },
                                { id: 'allow_for_run', label: 'Allow this action for this run' },
                                { id: 'deny', label: 'Deny' },
                            ],
                        },
                    },
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.QUESTION,
                    message: 'deny',
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.THOUGHT,
                    message: 'User declined to use Write Artifact.',
                    details: {
                        event_class: 'activity',
                        tool: 'write_artifact',
                        tool_run_id: 'tool-run-1',
                        tool_use_id: 'tool-use-1',
                        tool_status: 'error',
                        tool_event: 'failed',
                        activity_group_id: 'activity-1',
                        observation: 'User declined to use Write Artifact.',
                        approval_decision: 'denied',
                        approval_request: {
                            approval_key: 'write_artifact:name:japan_news_2026_06_21.md',
                            tool_name: 'write_artifact',
                            tool_title: 'Write Artifact',
                            target: 'name:japan_news_2026_06_21.md',
                        },
                        input: {
                            name: 'japan_news_2026_06_21.md',
                            content_ref: {
                                display_ref: 'artifact:tool-inputs/write_artifact/write_artifact.txt',
                            },
                        },
                    },
                }),
                makeMessage({
                    timestamp: 3_500,
                    type: AgentMessageType.REQUEST_INPUT,
                    message: 'Approve Create Document: Japan News Headlines?',
                    details: {
                        tool_approval: {
                            approval_key: 'create_document:name:Japan News Headlines',
                            tool_name: 'create_document',
                            tool_title: 'Create Document',
                            target: 'name:Japan News Headlines',
                            input: {
                                name: 'Japan News Headlines',
                                source: 'artifact:files/japan_news_2026_06_21.md',
                            },
                        },
                        ux: {
                            options: [
                                { id: 'allow_once', label: 'Allow once' },
                                { id: 'allow_for_run', label: 'Allow this action for this run' },
                                { id: 'deny', label: 'Deny' },
                            ],
                        },
                    },
                }),
                makeMessage({
                    timestamp: 4_000,
                    type: AgentMessageType.THOUGHT,
                    message: 'Cancelled Create Document: another action was not approved.',
                    details: {
                        event_class: 'activity',
                        tool: 'create_document',
                        tool_run_id: 'tool-run-2',
                        tool_use_id: 'tool-use-2',
                        tool_status: 'error',
                        tool_event: 'failed',
                        activity_group_id: 'activity-1',
                        observation: 'Tool execution was cancelled because another tool action was denied.',
                        approval_decision: 'cancelled_after_denial',
                        approval_request: {
                            approval_key: 'create_document:name:Japan News Headlines',
                            tool_name: 'create_document',
                            tool_title: 'Create Document',
                            target: 'name:Japan News Headlines',
                        },
                        input: {
                            name: 'Japan News Headlines',
                            source: 'artifact:files/japan_news_2026_06_21.md',
                        },
                    },
                }),
            ],
            true,
        );

        expect(screen.queryByText('Approve Write Artifact for japan_news_2026_06_21.md?')).toBeNull();
        expect(screen.queryByText('Approve Create Document: Japan News Headlines?')).toBeNull();
        expect(screen.queryByText('deny')).toBeNull();

        expect(screen.queryByRole('button', { name: /Work needs attention/ })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Worked/ }));
        fireEvent.click(screen.getByRole('button', { name: /Write Artifact/ }));

        expect(screen.getByText('Declined by user')).not.toBeNull();
        expect(screen.getAllByText(/japan_news_2026_06_21\.md/).length).toBeGreaterThan(0);
        expect(screen.getByText('Cancelled: another action was not approved')).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Create Document.*another action was not approved/ }));
        expect(screen.getAllByText(/Japan News Headlines/).length).toBeGreaterThan(0);
    });

    // A producer one release ahead sends fields these views do not know.
    it.each(['sliding', 'stacked'] as const)('lists only the fields it knows on a tool row, in the %s view', (view) => {
        const messages = [
            makeMessage({
                timestamp: 1_000,
                message: 'Built the app',
                details: {
                    event_class: 'activity',
                    tool: 'build_app',
                    tool_status: 'completed',
                    tool_event: 'completed',
                    tool_run_id: 'tool-1',
                    file_count: 12,
                    event: { type: 'tool.completed', tool_name: 'build_app' },
                    future_field: { secret_shape: 'do not show' },
                },
            }),
        ];
        if (view === 'sliding') {
            renderSummary(messages, true);
            fireEvent.click(screen.getByRole('button', { name: /Worked/ }));
            fireEvent.click(screen.getByRole('button', { name: /Built the app/ }));
        } else {
            renderStacked(messages);
            fireEvent.click(screen.getAllByText(/Built the app/)[0]);
        }

        const page = document.body.textContent ?? '';
        expect(page).toContain('12');
        expect(page).not.toContain('do not show');
        expect(page).not.toContain('tool.completed');
        expect(page.toLowerCase()).not.toMatch(/future.field/);
    });

    it('shows one refused row for a denied approval that has its event', () => {
        const approval = {
            approval_key: 'write_artifact:name:a.md',
            tool_name: 'write_artifact',
            tool_title: 'Write Artifact',
            target: 'name:a.md',
        };
        const messages = [
            makeMessage({
                timestamp: 1_000,
                type: AgentMessageType.REQUEST_INPUT,
                message: 'Approve Write Artifact for a.md?',
                details: {
                    request_id: 'call-1',
                    tool_approval: approval,
                    ux: { options: [{ id: 'deny', label: 'Deny' }] },
                },
            }),
            makeMessage({ timestamp: 2_000, type: AgentMessageType.QUESTION, message: 'deny' }),
            makeMessage({
                timestamp: 3_000,
                type: AgentMessageType.UPDATE,
                message: 'Declined: Write Artifact.',
                details: {
                    event: {
                        type: 'approval.decided',
                        request_id: 'call-1',
                        tool_use_id: 'call-1',
                        outcome: 'denied',
                        origin: 'user_denied',
                    },
                },
            }),
        ];
        const { rerenderSummary } = renderSummary(messages);
        expect(screen.queryByText('Approve Write Artifact for a.md?')).toBeNull();
        expect(screen.getAllByText('Declined: Write Artifact.')).toHaveLength(1);

        rerenderSummary(
            [
                ...messages,
                makeMessage({
                    timestamp: 4_000,
                    message: 'User declined to use Write Artifact.',
                    details: {
                        event_class: 'activity',
                        tool: 'write_artifact',
                        tool_run_id: 'tool-run-1',
                        tool_use_id: 'call-1',
                        tool_status: 'error',
                        tool_event: 'failed',
                        approval_decision: 'denied',
                        approval_request: approval,
                    },
                }),
            ],
            true,
        );
        expect(screen.queryByText('Declined: Write Artifact.')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Worked/ }));
        expect(screen.getAllByText('Declined by user')).toHaveLength(1);
    });

    it('does not say that the user declined a call whose approval a new message interrupted', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    message: 'A new message came before the approval of Write Artifact.',
                    details: {
                        event_class: 'activity',
                        tool: 'write_artifact',
                        tool_run_id: 'tool-run-1',
                        tool_use_id: 'call-1',
                        tool_status: 'error',
                        tool_event: 'failed',
                        approval_decision: 'denied',
                        approval_origin: 'user_interrupted',
                    },
                }),
            ],
            true,
        );
        fireEvent.click(screen.getByRole('button', { name: /Worked/ }));
        expect(screen.queryByText('Declined by user')).toBeNull();
        expect(screen.getAllByText('Interrupted by a new message')).toHaveLength(1);
    });

    it('asks for the approval again, and tells of no refusal, when a denial was not sent', () => {
        const approval = { tool_name: 'write_artifact', tool_title: 'Write Artifact', approval_key: 'write:a.md' };
        const show = (details?: AgentMessage['details']) =>
            renderSummary(
                [
                    makeMessage({
                        timestamp: 1_000,
                        type: AgentMessageType.REQUEST_INPUT,
                        message: 'Approve Write Artifact for a.md?',
                        details: {
                            request_id: 'call-1',
                            tool_approval: approval,
                            ux: { options: [{ id: 'deny', label: 'Deny' }] },
                        },
                    }),
                    makeMessage({ timestamp: 2_000, type: AgentMessageType.QUESTION, message: 'deny', details }),
                ],
                false,
                new Map(),
                { renderRequestInputControls: true, onSendMessage: vi.fn() },
            );

        const sent = show();
        expect(screen.queryByText('Approve Write Artifact for a.md?')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Worked/ }));
        expect(screen.getByText('Declined by user')).not.toBeNull();
        sent.unmount();

        show({ _optimistic: true, _deliveryStatus: 'failed' });
        fireEvent.click(screen.getByRole('button', { name: /Worked/ }));
        expect(screen.getByText('Approve Write Artifact for a.md?')).not.toBeNull();
        expect(screen.queryByText('Declined by user')).toBeNull();
        expect(screen.getByText('deny')).not.toBeNull();
    });

    it('hides a commented approval denial prompt while keeping the user comment visible', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.REQUEST_INPUT,
                    message: 'Approve Write Artifact: quotes.md?',
                    details: {
                        tool_approval: {
                            approval_key: 'write_artifact:name:quotes.md',
                            tool_name: 'write_artifact',
                            tool_title: 'Write Artifact',
                            target: 'name:quotes.md',
                            input: {
                                name: 'quotes.md',
                                type: 'file',
                            },
                        },
                        ux: {
                            options: [
                                { id: 'allow_once', label: 'Allow once' },
                                { id: 'allow_for_run', label: 'Allow this action for this run' },
                                { id: 'deny', label: 'Deny' },
                            ],
                            free_response: {
                                placeholder: 'No, and tell the agent what to do differently',
                                submit_label: 'Submit',
                                metadata: {
                                    tool_approval_response: {
                                        decision: 'deny_with_feedback',
                                        approval_key: 'write_artifact:name:quotes.md',
                                    },
                                },
                            },
                        },
                    },
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Do not write a file. Put the summary in chat.',
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.THOUGHT,
                    message: 'User declined to use Write Artifact.',
                    details: {
                        event_class: 'activity',
                        tool: 'write_artifact',
                        tool_run_id: 'tool-run-1',
                        tool_use_id: 'tool-use-1',
                        tool_status: 'error',
                        tool_event: 'failed',
                        activity_group_id: 'activity-1',
                        observation: 'User declined to use Write Artifact and provided new instructions.',
                        approval_decision: 'denied_with_feedback',
                        approval_request: {
                            approval_key: 'write_artifact:name:quotes.md',
                            tool_name: 'write_artifact',
                            tool_title: 'Write Artifact',
                            target: 'name:quotes.md',
                        },
                        input: {
                            name: 'quotes.md',
                            type: 'file',
                        },
                    },
                }),
            ],
            true,
        );

        expect(screen.queryByText('Approve Write Artifact: quotes.md?')).toBeNull();
        expect(screen.getByText('Do not write a file. Put the summary in chat.')).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Worked/ }));
        expect(screen.getByRole('button', { name: /Write Artifact.*Declined by user/ })).not.toBeNull();
    });

    it('hides a commented approval denial prompt immediately from response metadata', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.REQUEST_INPUT,
                    message: 'Approve Write Artifact: quotes.md?',
                    details: {
                        tool_approval: {
                            approval_key: 'write_artifact:name:quotes.md',
                            tool_name: 'write_artifact',
                            tool_title: 'Write Artifact',
                            target: 'name:quotes.md',
                        },
                        ux: {
                            options: [
                                { id: 'allow_once', label: 'Allow once' },
                                { id: 'allow_for_run', label: 'Allow this action for this run' },
                                { id: 'deny', label: 'Deny' },
                            ],
                        },
                    },
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Do not write a file. Put the summary in chat.',
                    details: {
                        tool_approval_response: {
                            decision: 'deny_with_feedback',
                            approval_key: 'write_artifact:name:quotes.md',
                        },
                    },
                }),
            ],
            false,
        );

        expect(screen.queryByText('Approve Write Artifact: quotes.md?')).toBeNull();
        expect(screen.getByText('Do not write a file. Put the summary in chat.')).not.toBeNull();
    });

    it('does not duplicate the initial request once the persisted user prompt is present', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Ask me what my favorite color is. give me choices',
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.QUESTION,
                    message: 'green',
                }),
            ],
            true,
            new Map(),
            {
                initialRequestData: 'Ask me what my favorite color is. give me choices',
            },
        );

        expect(screen.getAllByText('Ask me what my favorite color is. give me choices')).toHaveLength(1);
        expect(screen.getByText('green')).not.toBeNull();
    });

    it('keeps only the ask question after the user answers in stacked view', () => {
        renderStacked([
            makeMessage({
                timestamp: 1_000,
                type: AgentMessageType.REQUEST_INPUT,
                message: 'What is your favorite color?',
                details: {
                    ux: {
                        options: [
                            { id: 'red', label: 'Red', description: 'The color of fire and passion' },
                            { id: 'blue', label: 'Blue', description: 'The color of the sky and ocean' },
                        ],
                    },
                },
            }),
            makeMessage({
                timestamp: 2_000,
                type: AgentMessageType.QUESTION,
                message: 'blue',
            }),
        ]);

        expect(screen.getByText('What is your favorite color?')).not.toBeNull();
        expect(screen.getByText('blue')).not.toBeNull();
        expect(screen.queryByText('The color of the sky and ocean')).toBeNull();
        expect(screen.queryByRole('button', { name: /Blue/ })).toBeNull();
    });

    it('renders thought prose as a collapsed subsection inside expanded work details', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Fix the auth bug.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Reading OAuth form',
                    details: {
                        tool: 'read_file',
                        tool_status: 'completed',
                        tool_run_id: 'tool-1',
                        path: 'OAuthClientForm.tsx',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.THOUGHT,
                    message: 'The form source is better than the UI, so I will inspect the serialization path.',
                }),
                makeMessage({
                    timestamp: 4_000,
                    message: 'Searching API serialization',
                    details: {
                        tool: 'rg',
                        tool_status: 'completed',
                        tool_run_id: 'tool-2',
                        query: 'allowed_scopes',
                    },
                }),
                makeMessage({
                    timestamp: 5_000,
                    type: AgentMessageType.ANSWER,
                    message: 'Found the issue.',
                }),
            ],
            true,
        );

        const workedRow = screen.getByRole('button', { name: /Worked\s*for\s*3s/ });
        fireEvent.click(workedRow);

        expect(screen.queryByRole('button', { name: /Thought: The form source is better than the UI/ })).toBeNull();
        expect(
            screen.getByText('The form source is better than the UI, so I will inspect the serialization path.'),
        ).not.toBeNull();
        expect(screen.getByText('OAuthClientForm.tsx')).not.toBeNull();
        expect(screen.getByText('allowed_scopes')).not.toBeNull();
    });

    it('collapses very long thought prose inside expanded work details', () => {
        const longThought = [
            'Thinking through the best approach for this complex multi-repo release note generation problem...',
            '',
            'Grant is asking me to help design a prompt strategy for release notes from GitHub repos.',
            'This is a meta-task, so I need to help him think through the best approach and craft effective prompts.',
            '',
            'Key challenges:',
            '',
            '1. Multi-repo complexity: 3 repos with a dependency chain.',
            '2. Filtering logic: exclude chores and infrastructure changes unless user-facing.',
            '3. Deduplication: fixes and improvements should roll into the relevant feature.',
            '4. Progressive document building: preserve context without overloading a single step.',
            '5. Review loop: make sure final release notes are concise and audience-ready.',
            '',
            'Daily changelog approach has natural organization by time, but it creates rework.',
            'Feature list approach is more aligned with release notes, but needs stronger discovery.',
            'The best option is likely a hybrid: gather structured daily facts, then synthesize by feature.',
        ].join('\n');

        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Plan release notes.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.THOUGHT,
                    message: longThought,
                }),
                makeMessage({
                    timestamp: 3_000,
                    message: 'Reading commits',
                    details: {
                        tool: 'read_file',
                        tool_status: 'completed',
                        tool_run_id: 'tool-1',
                        path: 'CHANGELOG.md',
                    },
                }),
            ],
            true,
        );

        fireEvent.click(screen.getByRole('button', { name: /Worked\s*for/ }));

        const showMoreButton = screen.getByRole('button', { name: /Show more/ });
        const prose = screen.getByTestId('summary-thought-prose');
        expect(showMoreButton.getAttribute('aria-expanded')).toBe('false');
        expect(prose.getAttribute('class') ?? '').toContain('[-webkit-line-clamp:6]');
        expect(showMoreButton.getAttribute('class') ?? '').not.toContain('focus-visible:underline');
        expect(showMoreButton.getAttribute('class') ?? '').not.toContain('underline-offset');
        expect(Boolean(prose.compareDocumentPosition(showMoreButton) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
        expect(screen.getByText(/Thinking through the best approach/)).not.toBeNull();
        expect(screen.getByText('CHANGELOG.md')).not.toBeNull();

        fireEvent.click(showMoreButton);

        const showLessButton = screen.getByRole('button', { name: /Show less/ });
        expect(showLessButton.getAttribute('aria-expanded')).toBe('true');
        expect(showLessButton.getAttribute('class') ?? '').not.toContain('sticky');
        expect(prose.getAttribute('class') ?? '').not.toContain('[-webkit-line-clamp:6]');
        expect(screen.getByText(/Feature list approach is more aligned/)).not.toBeNull();
    });

    it('renders legacy think tool rows as plain preamble prose in expanded summary work details', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'What are the news headlines in Tokyo today?',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Searching for the latest news headlines from Japan...',
                    details: {
                        event_class: 'activity',
                        tool: 'think',
                        tool_run_id: 'tool-1',
                        tool_use_id: 'tool-1',
                        tool_iteration: 1,
                        tool_status: 'running',
                        tool_event: 'started',
                        activity_group_id: 'activity-1',
                        message_to_human: 'Searching for the latest news headlines from Japan...',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    message: 'Updating 1 tasks of our plan.',
                    details: {
                        event_class: 'activity',
                        tool: 'update_plan',
                        tool_run_id: 'tool-2',
                        tool_status: 'completed',
                        activity_group_id: 'activity-2',
                    },
                }),
            ],
            true,
        );

        const workedRow = screen.getByRole('button', { name: /Worked\s*for/ });
        fireEvent.click(workedRow);

        expect(screen.getByText('Searching for the latest news headlines from Japan...')).not.toBeNull();
        expect(
            screen.queryByRole('button', { name: /Thought: Searching for the latest news headlines from Japan/ }),
        ).toBeNull();
        expect(screen.queryByRole('button', { name: /Tool\s+Searching for/ })).toBeNull();
        expect(screen.getByRole('button', { name: /Updating 1 tasks of our plan/ })).not.toBeNull();
    });

    it('renders long tool preambles as plain prose with show more inside expanded summary work details', () => {
        const longPreamble = [
            'I will now activate the web search skill so that I can look up live French news headlines.',
            'Then I will update the plan and proceed to search for current news headlines in France.',
            'After that I will compare French and international sources before giving a concise summary.',
            'This should keep the tool work visible without turning this preamble into a tool row.',
            'I will also keep the answer scoped to the current date and avoid stale coverage.',
            'Next I will verify that the sources are current enough for the requested headline summary.',
            'Finally I will present the findings as regular assistant prose instead of another tool row.',
        ].join('\n');

        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'What are the news headlines in France today?',
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.THOUGHT,
                    message: longPreamble,
                    details: {
                        display_role: 'tool_preamble',
                        tools: ['learn_web_search'],
                        activity_group_id: 'activity-1',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    message: 'Activating the web search tool...',
                    details: {
                        event_class: 'activity',
                        tool: 'learn_web_search',
                        tool_run_id: 'tool-1',
                        tool_status: 'completed',
                        activity_group_id: 'activity-1',
                    },
                }),
            ],
            true,
        );

        fireEvent.click(screen.getByRole('button', { name: /Worked\s*for/ }));

        expect(screen.queryByText('Thought')).toBeNull();
        expect(screen.queryByRole('button', { name: /Thought:/ })).toBeNull();
        expect(screen.getByText(/I will now activate the web search skill/)).not.toBeNull();

        const showMoreButton = screen.getByRole('button', { name: /Show more/ });
        const prose = screen.getByTestId('summary-thought-prose');
        expect(showMoreButton.getAttribute('aria-expanded')).toBe('false');
        expect(prose.getAttribute('class') ?? '').toContain('[-webkit-line-clamp:6]');
        expect(Boolean(prose.compareDocumentPosition(showMoreButton) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
        fireEvent.click(showMoreButton);

        const showLessButton = screen.getByRole('button', { name: /Show less/ });
        expect(showLessButton.getAttribute('aria-expanded')).toBe('true');
        expect(screen.getByText(/This should keep the tool work visible/)).not.toBeNull();
    });

    it('does not collapse long tool preambles while the summary work row is active', () => {
        const longPreamble = [
            'I will now create a plan to retrieve the latest news headlines from France today.',
            'To do this, I will first activate the web search skill.',
            'Then I will search for current French news from multiple sources.',
            'After that I will retrieve and summarize the results.',
            'I will compare the current reports before answering.',
            'I will keep this setup visible while the work is still running.',
            'Finally I will produce a concise answer when the search completes.',
        ].join('\n');

        renderSummary([
            makeMessage({
                timestamp: Date.now() - 2_000,
                type: AgentMessageType.QUESTION,
                message: 'What are the news headlines in France today?',
            }),
            makeMessage({
                timestamp: Date.now() - 1_500,
                type: AgentMessageType.THOUGHT,
                message: longPreamble,
                details: {
                    display_role: 'tool_preamble',
                    tools: ['learn_web_search'],
                    activity_group_id: 'activity-1',
                },
            }),
            makeMessage({
                timestamp: Date.now() - 1_000,
                message: 'Creating a step-by-step plan to search for the latest headlines.',
                details: {
                    event_class: 'activity',
                    tool: 'update_plan',
                    tool_run_id: 'tool-1',
                    tool_status: 'running',
                    activity_group_id: 'activity-1',
                },
            }),
        ]);

        expect(screen.getByRole('button', { name: /Working\s*for/ }).getAttribute('aria-expanded')).toBe('true');
        expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /Show less/ })).toBeNull();
        expect(screen.getByText(/Finally I will produce a concise answer/)).not.toBeNull();

        const prose = screen.getByTestId('summary-thought-prose');
        expect(prose.getAttribute('class') ?? '').not.toContain('[-webkit-line-clamp:6]');
    });

    it('renders completed streaming answers as visible summary prose before later tool activity', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'What are the news headlines in Tokyo today?',
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.THOUGHT,
                    message: 'Thinking...',
                    details: {
                        display_role: 'thinking',
                        activity_id: 'reply-1',
                    },
                }),
                makeMessage({
                    timestamp: 4_000,
                    type: AgentMessageType.THOUGHT,
                    message: 'I have extracted the relevant news headlines and presented them.',
                    details: {
                        tool: 'update_plan',
                        tool_status: 'running',
                        tool_run_id: 'tool-1',
                    },
                }),
                makeMessage({
                    timestamp: 5_000,
                    type: AgentMessageType.IDLE,
                    message: 'Waiting for your command...',
                }),
            ],
            true,
            new Map([
                [
                    'reply-1',
                    {
                        text: 'Here are some of the top news headlines related to Tokyo today.',
                        startTimestamp: 3_000,
                        activityId: 'reply-1',
                        isComplete: true,
                    },
                ],
            ]),
        );

        expect(screen.getByText('What are the news headlines in Tokyo today?')).not.toBeNull();
        expect(screen.getByText('Here are some of the top news headlines related to Tokyo today.')).not.toBeNull();
        expect(screen.getByRole('button', { name: /Worked\s*for/ })).not.toBeNull();
    });

    it('keeps a persisted streamed answer visible and closes work after idle', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'What are the news headlines in Japan today?',
                }),
                makeMessage({
                    timestamp: 2_000,
                    message: 'Searching for current headlines',
                    details: {
                        tool: 'web_search_serper',
                        tool_status: 'completed',
                        tool_run_id: 'tool-1',
                        activity_group_id: 'activity-1',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.ANSWER,
                    message: 'Here are the top news headlines and key stories from Japan today.',
                    details: {
                        streamed: true,
                        activity_id: 'reply-1',
                    },
                }),
                makeMessage({
                    timestamp: 3_500,
                    type: AgentMessageType.IDLE,
                    message: 'Waiting for your command...',
                }),
            ],
            false,
        );

        expect(screen.getByText('Here are the top news headlines and key stories from Japan today.')).not.toBeNull();
        expect(screen.getByRole('button', { name: /Worked\s*for\s*1s/ })).not.toBeNull();
        expect(screen.queryByRole('button', { name: /Working\s*for/ })).toBeNull();
    });

    it('keeps a stacked thought as its own message instead of consuming it as a tool preamble', () => {
        renderStacked([
            makeMessage({
                timestamp: 1_000,
                message: 'Reading OAuth form',
                details: {
                    tool: 'read_file',
                    tool_status: 'completed',
                    tool_run_id: 'tool-1',
                },
            }),
            makeMessage({
                timestamp: 2_000,
                type: AgentMessageType.THOUGHT,
                message: 'I need to inspect the API serialization path next.',
            }),
            makeMessage({
                timestamp: 3_000,
                message: 'Searching API serialization',
                details: {
                    tool: 'rg',
                    tool_status: 'completed',
                    tool_run_id: 'tool-2',
                },
            }),
        ]);

        const thought = screen.getByText('I need to inspect the API serialization path next.');
        expect(thought.closest('[data-workstream-id="main"]')).not.toBeNull();
    });

    it('renders an explicit tool preamble as standalone stacked prose', () => {
        renderStacked([
            makeMessage({
                timestamp: 1_000,
                type: AgentMessageType.THOUGHT,
                message: 'I will inspect the available documents before editing.',
                details: {
                    display_role: 'tool_preamble',
                    tools: ['search_documents'],
                    activity_group_id: 'activity-1',
                },
            }),
            makeMessage({
                timestamp: 2_000,
                message: 'Searching documents',
                details: {
                    tool: 'search_documents',
                    tool_status: 'completed',
                    tool_run_id: 'tool-1',
                    activity_group_id: 'activity-1',
                },
            }),
        ]);

        const preamble = screen.getByText('I will inspect the available documents before editing.');
        expect(preamble.closest('[data-workstream-id="main"]')).not.toBeNull();
        expect(screen.getByText('Searching documents')).not.toBeNull();
    });

    it('merges tool lifecycle and progress messages into one visual tool item', () => {
        renderStacked([
            makeMessage({
                timestamp: 1_000,
                message: 'Find source documents',
                details: {
                    tool: 'search_documents',
                    tool_run_id: 'tool-1',
                    tool_use_id: 'toolu-1',
                    tool_status: 'running',
                    tool_event: 'started',
                    activity_group_id: 'activity-1',
                    message_to_human: 'Find source documents',
                },
            }),
            makeMessage({
                timestamp: 2_000,
                message: 'Searching vector index',
                details: {
                    tool: 'search_documents',
                    tool_run_id: 'tool-1',
                    tool_use_id: 'toolu-1',
                    tool_status: 'running',
                    tool_event: 'progress',
                    activity_group_id: 'activity-1',
                },
            }),
            makeMessage({
                timestamp: 3_000,
                message: '3 docs matched',
                details: {
                    tool: 'search_documents',
                    tool_run_id: 'tool-1',
                    tool_use_id: 'toolu-1',
                    tool_status: 'completed',
                    tool_event: 'progress',
                    activity_group_id: 'activity-1',
                },
            }),
            makeMessage({
                timestamp: 4_000,
                message: '',
                details: {
                    tool: 'search_documents',
                    tool_run_id: 'tool-1',
                    tool_use_id: 'toolu-1',
                    tool_status: 'completed',
                    tool_event: 'completed',
                    activity_group_id: 'activity-1',
                    observation: 'Found 3 relevant docs.',
                },
            }),
        ]);

        expect(screen.getByText('Find source documents')).not.toBeNull();
        expect(screen.queryByText('Searching vector index')).toBeNull();

        const toolRow = screen.getByRole('button', { name: /Find source documents/ });
        fireEvent.click(toolRow);

        expect(screen.getByText('Progress')).not.toBeNull();
        expect(screen.getByText('Searching vector index')).not.toBeNull();
        expect(screen.getByText('3 docs matched')).not.toBeNull();
        expect(screen.getByText('Found 3 relevant docs.')).not.toBeNull();
        expect(screen.getByText('completed')).not.toBeNull();
    });

    it('does not render document panel events as duplicate create document tool rows', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Create a Japan news report.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.THOUGHT,
                    message: 'Creating document from artifact:files/japan_news_report.md...',
                    details: {
                        event_class: 'activity',
                        tool: 'create_document',
                        tool_run_id: 'create_document',
                        tool_status: 'running',
                        activity_group_id: 'activity-5',
                        source: 'artifact:files/japan_news_report.md',
                        name: 'Japan News Headlines Today',
                        tool_event: 'progress',
                    },
                }),
                makeMessage({
                    timestamp: 2_600,
                    type: AgentMessageType.THOUGHT,
                    message: 'Document [Japan News Headlines Today](store:doc-1) has been successfully created',
                    details: {
                        event_class: 'activity',
                        tool: 'create_document',
                        tool_run_id: 'create_document',
                        tool_status: 'completed',
                        activity_group_id: 'activity-5',
                        tool_event: 'progress',
                    },
                }),
                makeMessage({
                    timestamp: 2_650,
                    type: AgentMessageType.UPDATE,
                    message: 'Created document "Japan News Headlines Today"',
                    details: {
                        event_class: 'document_created',
                        document_id: 'doc-1',
                        title: 'Japan News Headlines Today',
                    },
                }),
                makeMessage({
                    timestamp: 4_000,
                    type: AgentMessageType.ANSWER,
                    message: 'The report has been created.',
                }),
            ],
            true,
        );

        fireEvent.click(screen.getByRole('button', { name: /Worked\s*for/ }));

        expect(screen.getAllByRole('button', { name: /Japan News Headlines Today/ })).toHaveLength(1);
        expect(screen.queryByText('Created document "Japan News Headlines Today"')).toBeNull();
    });

    it('groups artifact completion updates into the write artifact tool row', () => {
        renderSummary(
            [
                makeMessage({
                    timestamp: 1_000,
                    type: AgentMessageType.QUESTION,
                    message: 'Write the report to an artifact.',
                }),
                makeMessage({
                    timestamp: 2_000,
                    type: AgentMessageType.THOUGHT,
                    message: 'Writing the compiled news report to the temporary workspace artifact...',
                    details: {
                        event_class: 'activity',
                        tool: 'write_artifact',
                        tool_run_id: 'write_artifact',
                        tool_use_id: 'write_artifact',
                        tool_status: 'running',
                        tool_event: 'started',
                        activity_group_id: 'activity-write',
                        message_to_human: 'Writing the compiled news report to the temporary workspace artifact...',
                    },
                }),
                makeMessage({
                    timestamp: 3_000,
                    type: AgentMessageType.UPDATE,
                    message: 'Prepared and saved artifact to files/US_News_Report_2026-06-22.md',
                    details: {
                        path: 'files/US_News_Report_2026-06-22.md',
                        size: 4426,
                    },
                }),
            ],
            true,
        );

        fireEvent.click(screen.getByRole('button', { name: /Worked\s*for/ }));

        const writeRow = screen.getByRole('button', {
            name: /Writing the compiled news report to the temporary workspace artifact/,
        });
        expect(writeRow).not.toBeNull();
        expect(screen.queryByRole('button', { name: /files\/US_News_Report_2026-06-22\.md/ })).toBeNull();

        fireEvent.click(writeRow);

        expect(screen.getByText('Prepared and saved artifact to files/US_News_Report_2026-06-22.md')).not.toBeNull();
    });
});

describe('AllMessagesMixed resource summary — playback clipping', () => {
    const resourceMsg = (id: string, label: string, ts: number) =>
        makeMessage({
            timestamp: ts,
            type: AgentMessageType.THOUGHT,
            details: {
                event_class: 'activity',
                tool: 'create_document',
                tool_status: 'completed',
                tool_event: 'completed',
                resources: [{ type: 'document', id, label, action: 'created' }],
            },
        });

    const fullHistory = [
        makeMessage({ timestamp: 1000, type: AgentMessageType.QUESTION, message: 'first' }),
        resourceMsg('doc-a', 'Doc A', 2000),
        makeMessage({ timestamp: 3000, type: AgentMessageType.COMPLETE, message: '' }),
        makeMessage({ timestamp: 4000, type: AgentMessageType.QUESTION, message: 'second' }),
        resourceMsg('doc-b', 'Doc B', 5000),
        makeMessage({ timestamp: 6000, type: AgentMessageType.COMPLETE, message: '' }),
    ];

    it('shows resources up to the playback cursor but hides ones created later', () => {
        // Scrubbed to the end of the first turn: clipped view stops at t=3000; full history has more.
        renderStacked(fullHistory.slice(0, 3), false, { workstreamSourceMessages: fullHistory });

        expect(screen.getByText('Doc A')).not.toBeNull();
        expect(screen.queryByText('Doc B')).toBeNull();
    });

    it('shows all completed turns’ resources when live/at-latest', () => {
        renderStacked(fullHistory, true, { workstreamSourceMessages: fullHistory });

        expect(screen.getByText('Doc A')).not.toBeNull();
        expect(screen.getByText('Doc B')).not.toBeNull();
    });

    it('shows the latest turn summary after a final answer while the workflow remains interactive', () => {
        const answerEndedTurn = [
            makeMessage({ timestamp: 1000, type: AgentMessageType.QUESTION, message: 'Create a document.' }),
            resourceMsg('doc-a', 'Doc A', 2000),
            makeMessage({ timestamp: 3000, type: AgentMessageType.ANSWER, message: 'The document is ready.' }),
        ];

        renderStacked(answerEndedTurn, false);

        expect(screen.getByText('Doc A')).not.toBeNull();
    });
});

describe('AllMessagesMixed — stopped duration with interleaved resource summary', () => {
    it('computes the stopped duration from the previous group, not the inserted summary', () => {
        const resourceMsg = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            details: {
                event_class: 'activity',
                tool: 'create_document',
                tool_status: 'completed',
                tool_event: 'completed',
                resources: [{ type: 'document', id: 'doc-a', label: 'Doc A', action: 'created' }],
            },
        });
        const messages = [
            makeMessage({ timestamp: 1000, type: AgentMessageType.QUESTION, message: 'first' }),
            resourceMsg,
            makeMessage({ timestamp: 4000, type: AgentMessageType.QUESTION, message: 'second' }),
            makeMessage({
                timestamp: 5000,
                type: AgentMessageType.THOUGHT,
                details: { event_class: 'activity', tool: 'search', tool_status: 'completed', tool_event: 'completed' },
            }),
            makeMessage({
                timestamp: 8000,
                type: AgentMessageType.IDLE,
                message: 'Stopped.',
                details: { status_reason: 'user_stopped' },
            }),
        ];

        renderStacked(messages, true);

        // Turn 1's summary is interleaved before turn 2, but the stopped duration must still be
        // measured from the previous *group* (the search tool at t=5000 → 3s), not the summary.
        expect(screen.getByText('Doc A')).not.toBeNull();
        expect(screen.getByText('You stopped after 3s')).not.toBeNull();
    });
});

describe('AllMessagesMixed resource summary — same-timestamp cursor clipping', () => {
    it('excludes a later message sharing the cursor timestamp (position-based clip)', () => {
        const docA = makeMessage({
            timestamp: 2000,
            type: AgentMessageType.THOUGHT,
            details: {
                event_class: 'activity',
                tool: 'create_document',
                tool_status: 'completed',
                resources: [{ type: 'document', id: 'doc-a', label: 'Doc A', action: 'created' }],
            },
        });
        const cursor = makeMessage({ timestamp: 2000, type: AgentMessageType.COMPLETE, message: 'c1' });
        const docB = makeMessage({
            timestamp: 2000, // same millisecond as the cursor, but ordered AFTER it
            type: AgentMessageType.THOUGHT,
            details: {
                event_class: 'activity',
                tool: 'create_document',
                tool_status: 'completed',
                resources: [{ type: 'document', id: 'doc-b', label: 'Doc B', action: 'created' }],
            },
        });
        const fullHistory = [
            makeMessage({ timestamp: 1000, type: AgentMessageType.QUESTION, message: 'first' }),
            docA,
            cursor,
            docB,
        ];

        // Scrubbed so the clipped view ends at the cursor (shares its timestamp with the later Doc B).
        renderStacked(fullHistory.slice(0, 3), false, { workstreamSourceMessages: fullHistory });

        expect(screen.getByText('Doc A')).not.toBeNull();
        expect(screen.queryByText('Doc B')).toBeNull();
    });
});

describe('AllMessagesMixed — answer feedback', () => {
    const answer = makeMessage({ type: AgentMessageType.ANSWER, message: 'Here is the result.', timestamp: 10 });
    const thought = makeMessage({ type: AgentMessageType.UPDATE, message: 'Working on it.', timestamp: 5 });

    it('renders the rating control under each answer in the details view when a run id is given', () => {
        renderStacked([thought, answer], true, { agentRunId: 'agent-run-1' });

        expect(screen.getByRole('button', { name: 'Rate this answer up' })).not.toBeNull();
        expect(screen.getByRole('button', { name: 'Rate this answer down' })).not.toBeNull();
        // Only answers are rated; the working update above it carries no control.
        expect(screen.getAllByRole('button', { name: /Rate this answer/ })).toHaveLength(2);
    });

    it('renders the rating control under each answer in the summary view when a run id is given', () => {
        const session = new UserSession({} as unknown as VertesiaClient);
        const bottomRef = React.createRef<HTMLDivElement>() as React.RefObject<HTMLDivElement>;
        render(
            <I18nProvider lng="en">
                <ReactRouterContext.Provider value={makeRouterContext()}>
                    <UserSessionContext.Provider value={session}>
                        <AgentResourceResolverProvider value={testResourceResolver}>
                            <AllMessagesMixed
                                messages={[thought, answer]}
                                bottomRef={bottomRef}
                                viewMode="sliding"
                                isCompleted
                                artifactRunId="run-1"
                                agentRunId="agent-run-1"
                            />
                        </AgentResourceResolverProvider>
                    </UserSessionContext.Provider>
                </ReactRouterContext.Provider>
            </I18nProvider>,
        );

        expect(screen.getByRole('button', { name: 'Rate this answer up' })).not.toBeNull();
        expect(screen.getAllByRole('button', { name: /Rate this answer/ })).toHaveLength(2);
    });

    it('renders no rating control without a run id (fixture playback)', () => {
        renderStacked([thought, answer], true);

        expect(screen.queryByRole('button', { name: /Rate this answer/ })).toBeNull();
    });
});

describe('AllMessagesMixed model reasoning', () => {
    beforeEach(() => {
        Element.prototype.scrollTo = vi.fn();
    });

    const question = makeMessage({ timestamp: 1000, type: AgentMessageType.QUESTION, message: 'Which one?' });
    const reasoning = makeMessage({
        timestamp: 2000,
        message: 'Compare both options',
        details: { display_role: 'reasoning', streamed: true, activity_group_id: 'group-1' },
    });
    const tool = makeMessage({
        timestamp: 2100,
        message: 'Searching the archive',
        details: { tool: 'search_documents', tool_status: 'completed', activity_group_id: 'group-1' },
    });
    const answer = makeMessage({ timestamp: 3000, type: AgentMessageType.ANSWER, message: 'The first one' });
    const live = (data: Partial<StreamingData>) =>
        new Map<string, StreamingData>([['stream-1', { text: '', isTyped: true, startTimestamp: 1500, ...data }]]);

    it.each([
        ['summary', (messages: AgentMessage[]) => renderSummary(messages, true)],
        ['details', (messages: AgentMessage[]) => renderStacked(messages)],
    ])('collapses stored reasoning in the %s view', (_view, renderView) => {
        renderView([question, reasoning, answer]);

        expect(screen.getByText('The first one')).toBeTruthy();
        expect(screen.queryByText('Compare both options')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Thinking' }));
        expect(screen.getByText('Compare both options')).toBeTruthy();
    });

    it.each([
        ['summary', renderSummary],
        ['details', renderStacked],
    ])('shows an answer that repeats the reasoning in the %s view', (_view, renderView) => {
        // Reasoning is stored without `streamed`; the answer has it.
        const stored = { ...reasoning, message: answer.message, details: { display_role: 'reasoning' } };
        renderView([question, stored, { ...answer, details: { streamed: true } }]);

        expect(screen.getByRole('button', { name: 'Thinking' }).getAttribute('aria-expanded')).toBe('false');
        expect(screen.getAllByText(answer.message)).toHaveLength(1);
    });

    it('keeps reasoning apart from the tool call of its turn', () => {
        renderSummary([question, reasoning, tool]);

        expect(within(screen.getByTestId('thinking-block')).queryByText('Searching the archive')).toBeNull();
        expect(screen.queryByText('Compare both options')).toBeNull();
    });

    it.each([
        [
            'summary',
            (messages: AgentMessage[], streams: Map<string, StreamingData>) => renderSummary(messages, false, streams),
        ],
        [
            'details',
            (messages: AgentMessage[], streams: Map<string, StreamingData>) =>
                renderStacked(messages, false, { streamingMessages: streams }),
        ],
    ])('folds live reasoning away behind the one sign of activity in the %s view', (_view, renderView) => {
        renderView([question], live({ reasoning: 'Compare both options' }));

        const toggle = screen.getByRole('button', { name: 'Thinking...' });
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByText('Compare both options')).toBeNull();
        expect(screen.queryByText(/^(Working|Preparing)/)).toBeNull();
        fireEvent.click(toggle);
        expect(screen.getByText('Compare both options')).toBeTruthy();
    });

    it('shows the answer below the folded reasoning once it starts', () => {
        renderSummary([question], false, live({ reasoning: 'Compare both options', text: 'The first' }));

        expect(screen.getByText('The first')).toBeTruthy();
        expect(screen.queryByText('Compare both options')).toBeNull();
        expect(screen.getByRole('button', { name: 'Thinking' })).toBeTruthy();
    });

    it('does not scroll for reasoning that grows out of sight', async () => {
        const { rerenderSummary } = renderSummary([question], false, live({ reasoning: 'Compare' }));
        const scroll = vi.mocked(Element.prototype.scrollTo);
        await waitFor(() => expect(scroll).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 200));
        scroll.mockClear();

        rerenderSummary([question], false, live({ reasoning: 'Compare '.repeat(100) }));
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(scroll).not.toHaveBeenCalled();

        rerenderSummary([question], false, live({ reasoning: 'Compare', text: 'The first '.repeat(100) }));
        await waitFor(() => expect(scroll).toHaveBeenCalled());
    });

    it.each([
        ['a tool call', { streaming_id: 'stream-1' }],
        ['an answer', { reasoning_streaming_id: 'stream-1' }],
    ])('leaves the reasoning of %s the user opened open once it is stored', (_turn, link) => {
        const streaming = live({ reasoning: 'Compare both options', text: 'The first' });
        const { rerenderSummary } = renderSummary([question], false, streaming);
        fireEvent.click(screen.getByRole('button', { name: 'Thinking' }));

        rerenderSummary([question, { ...reasoning, details: { ...reasoning.details, ...link } }, answer]);

        expect(screen.getByText('The first one')).toBeTruthy();
        expect(screen.getByText('Compare both options')).toBeTruthy();
    });

    it.each([
        ['summary', 'sliding' as const],
        ['details', 'stacked' as const],
    ])('leaves the activity to the working line when the user writes meanwhile in the %s view', (_view, viewMode) => {
        const followUp = makeMessage({ timestamp: 2500, type: AgentMessageType.QUESTION, message: 'And the price?' });
        const streaming = live({ reasoning: 'Compare both options' });
        const { rerenderSummary } = renderSummary([question], false, streaming, { viewMode });
        fireEvent.click(screen.getByRole('button', { name: 'Thinking...' }));

        rerenderSummary([question, followUp], false, streaming, { viewMode });

        expect(screen.getByRole('button', { name: 'Thinking' }).getAttribute('aria-expanded')).toBe('true');
        expect(screen.getAllByText(/^Working/)).toHaveLength(1);
    });

    it('shows the text before a tool call that repeats the reasoning', () => {
        const preamble = makeMessage({
            timestamp: 2050,
            message: reasoning.message,
            details: { display_role: 'tool_preamble', activity_group_id: 'group-1' },
        });

        renderSummary([question, reasoning, preamble, tool]);

        expect(screen.getByRole('button', { name: 'Thinking' }).getAttribute('aria-expanded')).toBe('false');
        expect(screen.getAllByText('Compare both options')).toHaveLength(1);
    });
});

describe('AllMessagesMixed hidden, as in another tab', () => {
    const message = makeMessage({ timestamp: 1000, type: AgentMessageType.ANSWER, message: 'The first one' });
    let height = 0;

    beforeEach(() => {
        height = 0;
        Element.prototype.scrollTo = vi.fn();
        vi.stubGlobal('ResizeObserver', ResizeObserverStub);
        vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => height);
        vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(900);
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    const resize = (to: number) => {
        height = to;
        act(notifyResize);
    };
    const scrolled = (container: HTMLElement) =>
        [...container.querySelectorAll('*')].filter(({ scrollTop }) => scrollTop === 900).length;

    it('goes to its end once it is shown, and stays where it is when it is only resized', () => {
        const { container } = renderSummary([message], true);
        expect(scrolled(container)).toBe(0);
        resize(300);
        expect(scrolled(container)).toBe(1);

        for (const element of container.querySelectorAll('*')) element.scrollTop = 0;
        resize(400);
        expect(scrolled(container)).toBe(0);
    });

    it('stays where it is when nothing may scroll it', () => {
        const { container } = renderSummary([message], true, undefined, { disableAutoScroll: true });
        resize(300);
        expect(scrolled(container)).toBe(0);
    });
});
