import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
    type AgentMessage,
    AgentMessageType,
    type AuthTokenPayload,
    agentErrorDetails,
    type ConversationFile,
    FileProcessingStatus,
    Permission,
    USER_INPUT_CONTEXT_MAX_BYTES,
    type UserInputContextItem,
} from '@vertesia/common';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../__tests__/test-utils.js';
import { ToastContext } from '../../../core/components/toast/ToastContext.js';
import { UserPermissions, UserPermissionsContext } from '../../permissions/UserPermissionsProvider.js';
import { ModernAgentConversation } from './ModernAgentConversation';
import { markRequestInputIdAnsweredForSession } from './ModernAgentOutput/requestInputMessages';

const mocks = vi.hoisted(() => ({
    addOptimisticMessage: vi.fn(),
    updateOptimisticMessageStatus: vi.fn(),
    removeOptimisticMessages: vi.fn(),
    reconnect: vi.fn(),
    restart: vi.fn(),
    sendSignal: vi.fn(),
    uploadArtifact: vi.fn(),
    headerProps: vi.fn(),
    allMessagesMixedProps: vi.fn(),
    messageInputProps: vi.fn(),
    rightPanelProps: vi.fn(),
    useAgentStream: vi.fn(),
    useAgentPlans: vi.fn(),
    useDocumentPanel: vi.fn(),
    useFileProcessing: vi.fn(),
    getActiveWorkstreams: vi.fn(),
    retrieve: vi.fn(),
    allocateBudget: vi.fn(),
}));

vi.mock('@vertesia/ui/session', () => {
    const createSession = () => ({
        client: {
            agents: {
                restart: mocks.restart,
                sendSignal: mocks.sendSignal,
                uploadArtifact: mocks.uploadArtifact,
                getActiveWorkstreams: mocks.getActiveWorkstreams,
                retrieve: mocks.retrieve,
                allocateBudget: mocks.allocateBudget,
            },
        },
        project: undefined,
        user: undefined,
    });
    let session = createSession();
    let sessionTest: string | undefined;
    return {
        // One client for a whole test, as for a session of the app: effects depend on it, and shared reads cache by it.
        useUserSession: () => {
            const { currentTestName } = expect.getState();
            if (sessionTest !== currentTestName) session = createSession();
            sessionTest = currentTestName;
            return session;
        },
    };
});

vi.mock('./SkillWidgetProvider', () => ({
    SkillWidgetProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('./ModernAgentOutput/Header', () => ({
    default: (props: {
        onExportFixture?: () => void;
        showPlaybackButton?: boolean;
        isPlaybackEnabled?: boolean;
        onTogglePlayback?: () => void;
    }) => {
        mocks.headerProps(props);
        return <div data-testid="agent-header" />;
    },
}));

vi.mock('./ModernAgentOutput/MessageInput', () => ({
    default: (props: {
        notice?: React.ReactNode;
        onSend: (message: string) => void;
        value?: string;
        onValueChange?: (value: string) => void;
        activeTaskCount?: number;
        activeWorkstreams?: Array<{ workstream_id: string; status: string }>;
        onSelectWorkstream?: (workstreamId: string) => void;
        isCompleted?: boolean;
        isStreaming?: boolean;
        placeholder?: string;
        contextWindowUsage?: {
            usedTokens: number;
            checkpointTokens: number;
            usedPercent: number;
            remainingPercent: number;
        };
        onCompactContext?: () => void;
        isCompactingContext?: boolean;
        approvalModeSlot?: React.ReactNode;
    }) => {
        mocks.messageInputProps(props);
        return (
            <div>
                <div data-testid="composer-notice">{props.notice}</div>
                {props.approvalModeSlot}
                <textarea
                    aria-label="composer draft"
                    value={props.value}
                    onChange={(event) => props.onValueChange?.(event.target.value)}
                />
                <button type="button" onClick={() => props.onSend('follow up')}>
                    composer send
                </button>
            </div>
        );
    },
}));

vi.mock('./ModernAgentOutput/AllMessagesMixed', async () => {
    const { useAgentResourceResolver } = await import('@vertesia/ui/widgets');
    const { useFusionFragmentContextSafe } = await import('@vertesia/fusion-ux');
    return {
        default: ({
            messages,
            workstreamSourceMessages,
            streamingMessages,
            isCompleted,
            bottomRef,
            onSendMessage,
            onOpenArtifact,
            showInitialRequest,
            renderRequestInputControls,
            activeWorkstream,
            onActiveWorkstreamChange,
        }: {
            messages: AgentMessage[];
            workstreamSourceMessages?: AgentMessage[];
            streamingMessages: Map<string, unknown>;
            isCompleted?: boolean;
            bottomRef: React.RefObject<HTMLDivElement>;
            onSendMessage?: (message: string, metadata?: Record<string, unknown>) => void;
            onOpenArtifact?: (path: string) => void;
            showInitialRequest?: boolean;
            renderRequestInputControls?: boolean;
            activeWorkstream?: string;
            onActiveWorkstreamChange?: (workstreamId: string) => void;
        }) => {
            const resolveResource = useAgentResourceResolver();
            const resourceTarget = resolveResource(
                { type: 'document', id: 'document-1' },
                { source: 'structured', workflowRunId: 'agent-run-1' },
            );
            mocks.allMessagesMixedProps({
                messages,
                workstreamSourceMessages,
                streamingMessages,
                isCompleted,
                onSendMessage,
                onOpenArtifact,
                showInitialRequest,
                renderRequestInputControls,
                activeWorkstream,
                onActiveWorkstreamChange,
            });
            return (
                <div>
                    <div data-testid="rendered-message-count">{messages.length}</div>
                    <div data-testid="rendered-streaming-count">{streamingMessages.size}</div>
                    <div data-testid="resource-target">
                        {resourceTarget.kind === 'navigate' ? resourceTarget.href : resourceTarget.kind}
                    </div>
                    <div data-testid="fragment-locale">{useFusionFragmentContextSafe()?.locale}</div>
                    <button type="button" disabled={!onSendMessage} onClick={() => onSendMessage?.('follow up')}>
                        inline send
                    </button>
                    <button
                        type="button"
                        disabled={!onOpenArtifact}
                        onClick={() => onOpenArtifact?.('files/report.md')}
                    >
                        open artifact
                    </button>
                    <div ref={bottomRef} data-testid="bottom-sentinel" />
                </div>
            );
        },
    };
});

vi.mock('./AgentRightPanel.js', () => ({
    AgentRightPanel: (props: {
        activeWorkstreams?: Array<{ workstream_id: string; status: string }>;
        onSendMessage?: (message: string, metadata?: Record<string, unknown>) => void;
        selectedArtifactPath?: string | null;
        activeTab?: string;
    }) => {
        mocks.rightPanelProps(props);
        return <div data-testid="agent-right-panel" />;
    },
}));

vi.mock('./hooks/useAgentStream.js', () => ({
    useAgentStream: (...args: unknown[]) => mocks.useAgentStream(...args),
}));

vi.mock('./hooks/useAgentPlans.js', () => ({
    useAgentPlans: (...args: unknown[]) => mocks.useAgentPlans(...args),
}));

vi.mock('./hooks/useDocumentPanel.js', () => ({
    useDocumentPanel: (...args: unknown[]) => mocks.useDocumentPanel(...args),
}));

vi.mock('./hooks/useFileProcessing.js', () => ({
    useFileProcessing: (...args: unknown[]) => mocks.useFileProcessing(...args),
}));

function createMessage(type: AgentMessageType, message: string): AgentMessage {
    return {
        timestamp: Date.now(),
        workflow_run_id: 'agent-run-1',
        type,
        message,
        workstream_id: 'main',
    };
}

function mockStreamState(options: {
    messages: AgentMessage[];
    isCompleted?: boolean;
    initialHistoryStatus?: 'loading' | 'empty' | 'has_messages' | 'error';
    agentRunStatus?: string | null;
    streamingMessages?: Map<string, unknown>;
}) {
    mocks.useAgentStream.mockReturnValue({
        messages: options.messages,
        streamingMessages: options.streamingMessages ?? new Map(),
        isCompleted: options.isCompleted ?? true,
        initialHistoryStatus: options.initialHistoryStatus ?? 'has_messages',
        debugChunkFlash: false,
        addOptimisticMessage: mocks.addOptimisticMessage,
        updateOptimisticMessageStatus: mocks.updateOptimisticMessageStatus,
        removeOptimisticMessages: mocks.removeOptimisticMessages,
        reconnect: mocks.reconnect,
        agentRunStatus: options.agentRunStatus ?? null,
        workflowRunId: 'workflow-run-1',
        serverFileUpdates: new Map(),
    });
}

function renderConversation(props: Partial<React.ComponentProps<typeof ModernAgentConversation>> = {}) {
    return renderWithProviders(
        <ModernAgentConversation
            agentRunId="agent-run-1"
            title="Agent"
            hideHeader
            hideMessageInput
            showRightPanel={false}
            {...props}
        />,
    );
}

function latestAllMessagesMixedProps() {
    const calls = mocks.allMessagesMixedProps.mock.calls;
    return calls[calls.length - 1]?.[0] as
        | {
              messages: AgentMessage[];
              workstreamSourceMessages?: AgentMessage[];
              streamingMessages: Map<string, unknown>;
              isCompleted?: boolean;
              showInitialRequest?: boolean;
              activeWorkstream?: string;
              onActiveWorkstreamChange?: (workstreamId: string) => void;
          }
        | undefined;
}

function lifecycle(event: string, workstreamId: string, details: Record<string, unknown> = {}): AgentMessage {
    return {
        ...createMessage(AgentMessageType.UPDATE, `Workstream "${workstreamId}" ${event}`),
        workstream_id: workstreamId,
        details: {
            event_class: 'activity',
            workstream_event: event,
            workstream_id: workstreamId,
            launch_id: `launch-${workstreamId}`,
            kind: 'agent',
            ...details,
        },
    };
}

function launched(workstreamId: string, details: Record<string, unknown> = {}): AgentMessage {
    return lifecycle('launched', workstreamId, details);
}

function panelStatuses(): Array<[workstreamId: string, status: string]> {
    const props = mocks.rightPanelProps.mock.lastCall?.[0] as {
        activeWorkstreams?: Array<{ workstream_id: string; status: string }>;
    };
    return (props.activeWorkstreams ?? []).map((ws) => [ws.workstream_id, ws.status]);
}

async function renderPanelStatuses(options: { messages: AgentMessage[]; agentRunStatus?: string }) {
    mockStreamState({
        messages: [createMessage(AgentMessageType.QUESTION, 'main request'), ...options.messages],
        isCompleted: false,
        agentRunStatus: options.agentRunStatus ?? 'RUNNING',
    });
    renderConversation({ hideMessageInput: false, hideWorkstreamTabs: false, showRightPanel: true });
    await waitFor(() => expect(mocks.rightPanelProps).toHaveBeenCalled());
    return panelStatuses();
}

function latestRightPanelProps() {
    const calls = mocks.rightPanelProps.mock.calls;
    return calls[calls.length - 1]?.[0] as
        | {
              onSendMessage?: (message: string, metadata?: Record<string, unknown>) => void;
              selectedArtifactPath?: string | null;
              activeTab?: string;
          }
        | undefined;
}

describe('ModernAgentConversation send handling', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.sessionStorage.clear();
        mocks.restart.mockResolvedValue({ id: 'agent-run-1' });
        mocks.sendSignal.mockResolvedValue({});
        mocks.allocateBudget.mockResolvedValue({});
        mocks.uploadArtifact.mockResolvedValue({});
        mocks.getActiveWorkstreams.mockResolvedValue({ running: [] });
        mocks.retrieve.mockResolvedValue({ disabled_mcp_collections: undefined });
        mocks.useAgentPlans.mockReturnValue({
            plans: [],
            activePlanIndex: 0,
            setActivePlanIndex: vi.fn(),
            workstreamStatusMap: new Map(),
            showInput: true,
            showSlidingPanel: false,
            setShowSlidingPanel: vi.fn(),
        });
        mocks.useDocumentPanel.mockReturnValue({
            openDocuments: [],
            activeDocumentId: null,
            isDocPanelOpen: false,
            docRefreshKey: 0,
            closeDocPanel: vi.fn(),
            selectDocument: vi.fn(),
            openDocInPanel: vi.fn(),
            updateDocumentTitle: vi.fn(),
        });
        mocks.useFileProcessing.mockReturnValue({
            processingFiles: new Map(),
            hasProcessingFiles: false,
            handleFileUpload: vi.fn(),
            removeProcessingFile: vi.fn(),
            clearProcessingFiles: vi.fn(),
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('does not allocate budget again when playback returns to the same live pause', async () => {
        const scrollDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
        const scrollIntoView = vi.fn();
        Object.defineProperty(Element.prototype, 'scrollIntoView', {
            configurable: true,
            writable: true,
            value: scrollIntoView,
        });
        let view: ReturnType<typeof renderConversation> | undefined;
        try {
            const user = userEvent.setup();
            mockStreamState({
                messages: [
                    createMessage(AgentMessageType.QUESTION, 'Start'),
                    createMessage(AgentMessageType.ANSWER, 'Working'),
                    {
                        ...createMessage(AgentMessageType.IDLE, 'Budget exhausted'),
                        details: { status_reason: 'awaiting_budget' },
                    },
                ],
                agentRunStatus: 'RUNNING',
            });
            const onBudgetRequest = vi.fn(
                async (request: import('./AgentBudgetPauseOverlay').AgentBudgetRequestContext) => {
                    await request.allocateBudget(50_000);
                },
            );
            view = renderConversation({
                enablePlayback: true,
                onBudgetRequest,
                renderBudgetRequest: () => <div role="status">Budget pause active</div>,
            });
            await waitFor(() => expect(mocks.allocateBudget).toHaveBeenCalledTimes(1));
            await user.click(await screen.findByRole('button', { name: 'Jump to first message' }));
            await waitFor(() => expect(screen.queryByText('Budget pause active', { exact: true })).toBeNull());
            expect(onBudgetRequest).toHaveBeenCalledTimes(1);
            await user.click(await screen.findByRole('button', { name: 'Jump to live' }));
            expect(await screen.findByText('Budget pause active', { exact: true })).toBeTruthy();
            // Wait for the scheduled animation frame as well as the remounted overlay's callback.
            await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'end' }));
            await act(async () => {});
            expect(onBudgetRequest).toHaveBeenCalledTimes(1);
            expect(mocks.allocateBudget).toHaveBeenCalledTimes(1);
        } finally {
            // Unmount cancels any remaining frame before removing jsdom's scrolling stub.
            view?.unmount();
            if (scrollDescriptor) Object.defineProperty(Element.prototype, 'scrollIntoView', scrollDescriptor);
            else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
        }
    });

    it('blocks a delayed budget allocation from the previous run after switching runs', async () => {
        let releasePreviousRun: () => void = () => {
            throw new Error('Previous run not initialized');
        };
        const previousRunGate = new Promise<void>((resolve) => {
            releasePreviousRun = resolve;
        });
        const previousAllocation = vi.fn();
        const onBudgetRequest = vi.fn(
            async (request: import('./AgentBudgetPauseOverlay').AgentBudgetRequestContext) => {
                if (request.agentRunId === 'agent-run-1') {
                    await previousRunGate;
                    previousAllocation(await request.allocateBudget(50_000));
                } else {
                    await request.allocateBudget(75_000);
                }
            },
        );
        const messages: AgentMessage[] = [
            {
                ...createMessage(AgentMessageType.IDLE, 'Budget exhausted'),
                details: { status_reason: 'awaiting_budget' },
            },
        ];
        mockStreamState({ messages, agentRunStatus: 'RUNNING' });
        const view = renderConversation({ onBudgetRequest });
        await waitFor(() => expect(onBudgetRequest).toHaveBeenCalledTimes(1));
        mockStreamState({
            messages: messages.map((message) => ({ ...message, workflow_run_id: 'workflow-run-2' })),
            agentRunStatus: 'RUNNING',
        });
        view.rerender(
            <ModernAgentConversation
                agentRunId="agent-run-2"
                hideHeader
                hideMessageInput
                showRightPanel={false}
                onBudgetRequest={onBudgetRequest}
            />,
        );
        await waitFor(() =>
            expect(mocks.allocateBudget).toHaveBeenCalledWith('agent-run-2', { additional_tokens: 75_000 }),
        );
        await act(async () => {
            releasePreviousRun();
            await previousRunGate;
        });
        await waitFor(() => expect(previousAllocation).toHaveBeenCalledWith(false));
        expect(onBudgetRequest).toHaveBeenCalledTimes(2);
        expect(mocks.allocateBudget).toHaveBeenCalledTimes(1);
    });

    it('handles budget requests with the composer hidden and suppresses token status text', async () => {
        const budgetMessage: AgentMessage = {
            ...createMessage(AgentMessageType.IDLE, 'Token budget exhausted'),
            details: { status_reason: 'awaiting_budget', budget_limit_tokens: 100_000 },
        };
        mockStreamState({ messages: [budgetMessage], agentRunStatus: 'RUNNING' });
        const onBudgetRequest = vi.fn(
            async (request: import('./AgentBudgetPauseOverlay').AgentBudgetRequestContext) => {
                await request.allocateBudget(50_000);
            },
        );
        renderConversation({ onBudgetRequest });
        await waitFor(() =>
            expect(mocks.allocateBudget).toHaveBeenCalledWith('agent-run-1', { additional_tokens: 50_000 }),
        );
        expect(onBudgetRequest).toHaveBeenCalledTimes(1);
        expect(latestAllMessagesMixedProps()?.messages).toEqual([]);
        expect(screen.queryByText('composer send')).toBeNull();
    });

    it('passes the custom budget renderer through and restores the composer on allocation', async () => {
        const budgetMessage: AgentMessage = {
            ...createMessage(AgentMessageType.IDLE, 'Token budget exhausted'),
            details: { status_reason: 'awaiting_budget', budget_limit_tokens: 100_000 },
        };
        mockStreamState({ messages: [budgetMessage], agentRunStatus: 'RUNNING' });
        const renderBudgetRequest = () => <div>Continue this task?</div>;
        const view = renderConversation({ hideMessageInput: false, renderBudgetRequest });
        expect(await screen.findByText('Continue this task?')).toBeTruthy();
        expect(screen.queryByText('composer send')).toBeNull();
        mockStreamState({
            messages: [
                budgetMessage,
                {
                    ...createMessage(AgentMessageType.UPDATE, 'Budget allocated'),
                    details: { status_reason: 'budget_allocated' },
                },
            ],
            agentRunStatus: 'RUNNING',
        });
        view.rerender(
            <ModernAgentConversation
                agentRunId="agent-run-1"
                hideHeader
                showRightPanel={false}
                renderBudgetRequest={renderBudgetRequest}
            />,
        );
        await waitFor(() => expect(screen.queryByText('Continue this task?')).toBeNull());
        expect(await screen.findByText('composer send')).toBeTruthy();
    });

    it('notifies again for a new pause, but not for unrelated messages during the same pause', async () => {
        const firstPause: AgentMessage = {
            ...createMessage(AgentMessageType.IDLE, 'Token budget exhausted'),
            timestamp: 1,
            details: { status_reason: 'awaiting_budget' },
        };
        const onBudgetRequest = vi.fn();
        mockStreamState({ messages: [firstPause], agentRunStatus: 'RUNNING' });
        const view = renderConversation({ onBudgetRequest });
        await waitFor(() => expect(onBudgetRequest).toHaveBeenCalledTimes(1));
        mockStreamState({
            messages: [firstPause, createMessage(AgentMessageType.UPDATE, 'status')],
            agentRunStatus: 'RUNNING',
        });
        view.rerender(
            <ModernAgentConversation
                agentRunId="agent-run-1"
                hideHeader
                hideMessageInput
                showRightPanel={false}
                onBudgetRequest={onBudgetRequest}
            />,
        );
        await act(async () => {});
        expect(onBudgetRequest).toHaveBeenCalledTimes(1);
        mockStreamState({
            messages: [
                firstPause,
                {
                    ...createMessage(AgentMessageType.UPDATE, 'allocated'),
                    details: { status_reason: 'budget_allocated' },
                },
                { ...firstPause, timestamp: 2 },
            ],
            agentRunStatus: 'RUNNING',
        });
        view.rerender(
            <ModernAgentConversation
                agentRunId="agent-run-1"
                hideHeader
                hideMessageInput
                showRightPanel={false}
                onBudgetRequest={onBudgetRequest}
            />,
        );
        await waitFor(() => expect(onBudgetRequest).toHaveBeenCalledTimes(2));
    });

    it.each(['COMPLETED', 'FAILED', 'TERMINATED'])(
        'does not handle a stale budget pause in a %s run',
        async (agentRunStatus) => {
            mockStreamState({
                messages: [
                    {
                        ...createMessage(AgentMessageType.IDLE, 'Token budget exhausted'),
                        details: { status_reason: 'awaiting_budget' },
                    },
                ],
                agentRunStatus,
            });
            const onBudgetRequest = vi.fn();
            renderConversation({ onBudgetRequest });
            await act(async () => {});
            expect(onBudgetRequest).not.toHaveBeenCalled();
        },
    );

    describe('a run paused because its $10 are used up', () => {
        const dollars = { budget_limit_usd: 10, budget_reported_usd: 9.5, budget_estimated_usd: 0.6 };
        const readOnlyNotice = /It continues when someone who can control it adds budget/;

        function renderPause(
            permissions: Permission[],
            props: Partial<React.ComponentProps<typeof ModernAgentConversation>>,
            amounts: Partial<typeof dollars> = dollars,
        ) {
            const details = { status_reason: 'awaiting_budget' as const, budget_mode: 'dollar' as const, ...amounts };
            mockStreamState({
                messages: [{ ...createMessage(AgentMessageType.IDLE, 'Run budget exhausted'), details }],
                agentRunStatus: 'RUNNING',
            });
            const token = { permissions, account_permissions: [] } as unknown as ConstructorParameters<
                typeof UserPermissions
            >[0];
            const view = renderWithProviders(
                <UserPermissionsContext.Provider value={new UserPermissions(token)}>
                    <ModernAgentConversation agentRunId="agent-run-1" hideHeader showRightPanel={false} {...props} />
                </UserPermissionsContext.Provider>,
            );
            return () => within(view.container.querySelector('[data-agent-budget-pause-overlay]') as HTMLElement);
        }

        it('lets a reader with workflow_run and no workflow control add half of the limit, but not stop', async () => {
            mocks.allocateBudget.mockResolvedValue({});
            const overlay = renderPause([Permission.workflow_run], { allowWorkflowControl: false });
            expect(await screen.findByText(/\$9\.5000 reported \+ \$0\.6000 estimated; limit \$10/)).toBeTruthy();
            expect(overlay().queryByRole('button', { name: /Stop task/ })).toBeNull();
            fireEvent.click(overlay().getByRole('button', { name: /Add \$5/ }));
            await waitFor(() =>
                expect(mocks.allocateBudget).toHaveBeenCalledWith('agent-run-1', { additional_usd: 5 }),
            );
        });

        it.each([
            ['cannot run agents', [], {}, dollars],
            ['is not shown the amounts', [Permission.workflow_run], { allowWorkflowControl: false }, {}],
            ['has a hidden composer', [Permission.workflow_run], { hideMessageInput: true }, dollars],
            ['has a hidden composer and cannot run agents', [], { hideMessageInput: true }, {}],
        ])('is a notice without controls for a reader who %s', async (_reader, permissions, props, amounts) => {
            const overlay = renderPause(
                permissions,
                { allowWorkflowControl: Boolean(permissions.length), ...props },
                amounts,
            );
            expect(await screen.findByText(readOnlyNotice)).toBeTruthy();
            expect(overlay().queryAllByRole('button')).toHaveLength(0);
            expect(overlay().queryByRole('textbox')).toBeNull();
        });
    });

    it('reports when the main agent turn starts and returns to idle', async () => {
        const onAgentWorkingChange = vi.fn();
        mockStreamState({
            messages: [createMessage(AgentMessageType.QUESTION, 'make an edit')],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        const view = renderConversation({ onAgentWorkingChange });

        await waitFor(() => expect(onAgentWorkingChange).toHaveBeenLastCalledWith(true));

        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'make an edit'),
                createMessage(AgentMessageType.IDLE, 'Waiting for your command...'),
            ],
            isCompleted: true,
            agentRunStatus: 'RUNNING',
        });
        view.rerender(
            <ModernAgentConversation
                agentRunId="agent-run-1"
                title="Agent"
                hideHeader
                hideMessageInput
                showRightPanel={false}
                onAgentWorkingChange={onAgentWorkingChange}
            />,
        );

        await waitFor(() => expect(onAgentWorkingChange).toHaveBeenLastCalledWith(false));
    });

    describe('what a screen reader hears of the agent', () => {
        const question = createMessage(AgentMessageType.QUESTION, 'make an edit');
        const idle = createMessage(AgentMessageType.IDLE, 'Waiting for your command...');

        /** The status announced after the run goes from working to `messages`. */
        async function announcedAfter(
            messages: AgentMessage[],
            agentRunStatus = 'RUNNING',
            hideMessageInput = false,
            initialWorkstream?: string,
        ) {
            mockStreamState({ messages: [question], isCompleted: false, agentRunStatus: 'RUNNING' });
            const props = {
                agentRunId: 'agent-run-1',
                title: 'Agent',
                hideHeader: true,
                showRightPanel: false,
                hideMessageInput,
                initialWorkstream,
            };
            const view = renderWithProviders(<ModernAgentConversation {...props} />);
            const status = await screen.findByTestId('agent-status');
            await waitFor(() => expect(status.textContent).toBe('The agent is working'));
            mockStreamState({ messages: [question, ...messages], isCompleted: false, agentRunStatus });
            view.rerender(<ModernAgentConversation {...props} />);
            await act(async () => {});
            return screen.getByTestId('agent-status').textContent;
        }

        it.each([
            ['its turn is over', [idle], 'RUNNING', 'The agent has finished'],
            [
                'the run fails',
                [createMessage(AgentMessageType.ERROR, 'Agent failed')],
                'FAILED',
                'The agent has stopped on an error',
            ],
            [
                'its turn fails and the run goes on',
                [{ ...idle, details: { outcome: 'failed' } } as AgentMessage],
                'RUNNING',
                'The agent has stopped on an error',
            ],
        ])('says it when %s', async (_case, messages, runStatus, expected) => {
            expect(await announcedAfter(messages, runStatus)).toBe(expected);
        });

        it.each([
            ['a task that it started has finished', [lifecycle('completed', 'research')]],
            ['it waits for a task that it started', [{ ...idle, details: { active_workstreams: 1 } }]],
        ])('says nothing new when %s', async (_case, messages) => {
            expect(await announcedAfter(messages)).toBe('The agent is working');
        });

        it('says that a question without choices waits for an answer', async () => {
            const askUser = createMessage(AgentMessageType.REQUEST_INPUT, 'What is the budget?');
            expect(await announcedAfter([askUser])).toBe('The agent is waiting for an answer');
        });

        it('still says it after a progress update that follows the question', async () => {
            const askUser = createMessage(AgentMessageType.REQUEST_INPUT, 'What is the budget?');
            const update = createMessage(AgentMessageType.UPDATE, 'Question sent by email');
            expect(await announcedAfter([askUser, update])).toBe('The agent is waiting for an answer');
        });

        it('says it also when the user looks at the work of another agent', async () => {
            const askUser = createMessage(AgentMessageType.REQUEST_INPUT, 'What is the budget?');
            expect(await announcedAfter([askUser], 'RUNNING', false, 'research')).toBe(
                'The agent is waiting for an answer',
            );
        });

        it('still waits for an answer that is on its way', async () => {
            const askUser = {
                ...createMessage(AgentMessageType.REQUEST_INPUT, 'What is the budget?'),
                details: { request_id: 'budget' },
            } as AgentMessage;
            // The chat marks the question as soon as the user answers.
            markRequestInputIdAnsweredForSession('agent-run-1', 'budget');
            const answer = {
                ...createMessage(AgentMessageType.QUESTION, 'About 5'),
                details: { _optimistic: true, _deliveryStatus: 'sending' },
            } as AgentMessage;
            expect(await announcedAfter([askUser, answer])).toBe('The agent is waiting for an answer');
            cleanup();
            // Such as the news that the question was sent by email.
            const update = createMessage(AgentMessageType.UPDATE, 'Email sent');
            expect(await announcedAfter([askUser, answer, update])).toBe('The agent is waiting for an answer');
        });

        it('says nothing new when a message to an agent that has finished cannot be sent', async () => {
            const props = { agentRunId: 'agent-run-1', title: 'Agent', hideHeader: true, showRightPanel: false };
            const show = (...messages: AgentMessage[]) =>
                mockStreamState({ messages: [question, ...messages], isCompleted: false, agentRunStatus: 'RUNNING' });
            show();
            const view = renderWithProviders(<ModernAgentConversation {...props} />);
            const status = await screen.findByTestId('agent-status');
            const announced: (string | null)[] = [];
            const observer = new MutationObserver(() => announced.push(status.textContent));
            observer.observe(status, { childList: true, characterData: true, subtree: true });
            const followUp = (delivery: 'sending' | 'failed') => ({
                ...createMessage(AgentMessageType.QUESTION, 'and another one'),
                details: { _optimistic: true, _deliveryStatus: delivery },
            });
            for (const messages of [[idle], [idle, followUp('sending')], [idle, followUp('failed')]]) {
                show(...messages);
                view.rerender(<ModernAgentConversation {...props} />);
                await act(async () => {});
            }
            observer.disconnect();
            expect(announced).toEqual(['The agent has finished']);
        });

        it.each([false, true])('says that a budget pause waits, with the composer hidden: %s', async (isHidden) => {
            const paused = { ...idle, details: { status_reason: 'awaiting_budget' } };
            expect(await announcedAfter([paused], 'RUNNING', isHidden)).toBe('The agent is waiting for an answer');
        });

        it('says nothing of the run before when another one opens', async () => {
            const props = { title: 'Agent', hideHeader: true, showRightPanel: false };
            const askUser = createMessage(AgentMessageType.REQUEST_INPUT, 'What is the budget?');
            mockStreamState({ messages: [question, askUser], agentRunStatus: 'RUNNING' });
            const view = renderWithProviders(<ModernAgentConversation {...props} agentRunId="agent-run-1" />);
            const status = await screen.findByTestId('agent-status');
            await waitFor(() => expect(status.textContent).toBe('The agent is waiting for an answer'));

            mockStreamState({ messages: [], initialHistoryStatus: 'loading', agentRunStatus: null });
            view.rerender(<ModernAgentConversation {...props} agentRunId="agent-run-2" />);
            await act(async () => {});
            expect(status.textContent).toBe('');
            mockStreamState({ messages: [question, idle], agentRunStatus: 'RUNNING' });
            view.rerender(<ModernAgentConversation {...props} agentRunId="agent-run-2" />);
            await act(async () => {});
            expect(status.textContent).toBe('');
        });

        it('is outside the tabs, which are replaced', async () => {
            mockStreamState({ messages: [question], agentRunStatus: 'RUNNING' });
            renderWithProviders(<ModernAgentConversation agentRunId="agent-run-1" title="Agent" conversationTab />);
            expect((await screen.findByTestId('agent-status')).closest('[role="tabpanel"]')).toBeNull();
        });

        it('says nothing about a conversation that opens with its work done', async () => {
            mockStreamState({ messages: [question, idle], agentRunStatus: 'RUNNING' });
            renderConversation();
            await act(async () => {});
            expect(screen.getByTestId('agent-status').textContent).toBe('');
        });
    });

    it('reports a failed workflow as idle even when its final stream message is an error', async () => {
        const onAgentWorkingChange = vi.fn();
        mockStreamState({
            messages: [createMessage(AgentMessageType.ERROR, 'Agent failed')],
            isCompleted: false,
            agentRunStatus: 'FAILED',
        });

        renderConversation({ onAgentWorkingChange });

        await waitFor(() => expect(onAgentWorkingChange).toHaveBeenLastCalledWith(false));
    });

    it('does not show the raw cause in the failed box to a reader whose permissions are not known', () => {
        const cause = 'connect ECONNREFUSED 10.0.0.1:443';
        mockStreamState({
            messages: [
                {
                    ...createMessage(AgentMessageType.ERROR, cause),
                    details: { ...agentErrorDetails('provider_unavailable'), root_cause: cause },
                },
            ],
            agentRunStatus: 'FAILED',
        });

        renderConversation({ hideMessageInput: false });

        expect(screen.getByText('Failed')).not.toBeNull();
        expect(screen.getByText('The model provider is not available right now.')).not.toBeNull();
        expect(screen.queryByText('This Workflow is FAILED')).toBeNull();
        const [transcript] = mocks.allMessagesMixedProps.mock.lastCall ?? [];
        expect(JSON.stringify(transcript.messages)).not.toContain('ECONNREFUSED');
    });

    it.each(['RUNNING', 'COMPLETED'])(
        'shows a run that failed with a COMPLETE message as failed when its status is %s',
        (agentRunStatus) => {
            mockStreamState({
                messages: [
                    {
                        ...createMessage(AgentMessageType.COMPLETE, 'Two of three files are done.'),
                        details: { outcome: 'failed', ...agentErrorDetails('max_iterations') },
                    },
                ],
                isCompleted: true,
                agentRunStatus,
            });

            renderConversation({ hideMessageInput: false, viewMode: 'sliding' });

            expect(screen.queryByText('Workflow completed')).toBeNull();
            expect(screen.getByText('Failed')).not.toBeNull();
            expect(screen.queryByRole('button', { name: 'composer send' })).toBeNull();
            expect(screen.getByText('The agent reached its maximum number of steps.')).not.toBeNull();
        },
    );

    it.each([
        { reader: 'someone who only uses the agent', permissions: [], seesCause: false },
        { reader: 'someone who may debug the agent', permissions: [Permission.studio_access], seesCause: true },
    ])(
        'explains a failure by its code, and shows the raw cause to $reader: $seesCause',
        ({ permissions, seesCause }) => {
            const cause = 'connect ECONNREFUSED 10.0.0.1:443';
            mockStreamState({
                messages: [
                    {
                        ...createMessage(AgentMessageType.ERROR, cause),
                        details: agentErrorDetails('provider_unavailable'),
                    },
                ],
                agentRunStatus: 'FAILED',
            });
            const token = {
                permissions: [Permission.workflow_run, ...permissions],
                account_permissions: [],
                account_roles: [],
                project_roles: [],
            } as unknown as AuthTokenPayload;

            renderWithProviders(
                <UserPermissionsContext.Provider value={new UserPermissions(token)}>
                    <ModernAgentConversation
                        agentRunId="agent-run-1"
                        title="Agent"
                        hideHeader
                        hideMessageInput={false}
                        showRightPanel={false}
                        onRestart={vi.fn()}
                    />
                </UserPermissionsContext.Provider>,
            );

            expect(screen.getByText('The model provider is not available right now.')).not.toBeNull();
            expect(screen.getByText('Restarting may work.')).not.toBeNull();
            expect(screen.queryByText(cause) !== null).toBe(seesCause);
            // The transcript has the same error, just above the box.
            const [transcript] = mocks.allMessagesMixedProps.mock.lastCall ?? [];
            expect(transcript.messages.at(-1).message).toBe(
                seesCause ? cause : 'The model provider is not available right now.',
            );
        },
    );

    describe('a run that failed with a COMPLETE message', () => {
        const reason = 'The agent reached its maximum number of steps.';
        const failedAction = <div>Start a new session</div>;

        function mockFailedCompletion(agentRunStatus: string | undefined, ...later: AgentMessage[]) {
            mockStreamState({
                messages: [
                    {
                        ...createMessage(AgentMessageType.COMPLETE, 'Two of three files are done.'),
                        details: { outcome: 'failed', ...agentErrorDetails('max_iterations') },
                    },
                    ...later,
                ],
                isCompleted: true,
                agentRunStatus,
            });
        }

        it.each([
            { agentRunStatus: 'COMPLETED', action: undefined },
            { agentRunStatus: 'COMPLETED', action: failedAction },
            // The message can arrive before the status of the run.
            { agentRunStatus: 'RUNNING', action: failedAction },
            { agentRunStatus: undefined, action: failedAction },
        ])(
            'says why, and restarts on the next message ($agentRunStatus, failedAction: $action)',
            async ({ agentRunStatus, action }) => {
                mockFailedCompletion(agentRunStatus);
                const onShowInputChange = vi.fn();

                renderConversation({
                    hideMessageInput: false,
                    onRestart: vi.fn(),
                    failedAction: action,
                    onShowInputChange,
                });

                expect(screen.getByText('Failed')).not.toBeNull();
                expect(screen.getByText(reason)).not.toBeNull();
                expect(screen.queryByText('Start a new session')).toBeNull();
                expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull();
                expect(onShowInputChange).toHaveBeenLastCalledWith(true);

                fireEvent.click(screen.getByRole('button', { name: 'composer send' }));

                await waitFor(() => expect(mocks.sendSignal).toHaveBeenCalledTimes(1));
                expect(mocks.restart).toHaveBeenCalledWith('agent-run-1');
            },
        );

        it.each<{ later: string; message: AgentMessage }>([
            {
                later: 'a message that could not be sent',
                message: {
                    ...createMessage(AgentMessageType.QUESTION, 'go on'),
                    details: { _optimistic: true, _deliveryStatus: 'failed' },
                },
            },
            {
                later: 'an edit of an artifact by the reader',
                message: {
                    ...createMessage(AgentMessageType.UPDATE, 'Artifact updated'),
                    details: { event_class: 'artifact_updated' },
                },
            },
            {
                later: 'the end of a child process run',
                message: {
                    ...createMessage(AgentMessageType.COMPLETE, 'process end'),
                    details: { process_run_id: 'another-run' },
                },
            },
        ])('still says why after $later', ({ message }) => {
            mockFailedCompletion('COMPLETED', message);

            renderConversation({ hideMessageInput: false, onRestart: vi.fn() });

            // Inside the composer, which covers what is around it on narrow screens.
            expect(within(screen.getByTestId('composer-notice')).getByText(reason)).not.toBeNull();
        });

        it('no longer says so when a message that could not be sent has restarted the run', async () => {
            mockFailedCompletion('RUNNING', {
                ...createMessage(AgentMessageType.QUESTION, 'go on'),
                details: { _optimistic: true, _deliveryStatus: 'failed' },
            });

            renderConversation({ hideMessageInput: false, onRestart: vi.fn() });

            expect(screen.getByTestId('composer-notice').textContent).toBe('');
            // The next message goes to the running run instead of restarting it again.
            fireEvent.click(screen.getByRole('button', { name: 'composer send' }));
            await waitFor(() => expect(mocks.sendSignal).toHaveBeenCalledTimes(1));
            expect(mocks.restart).not.toHaveBeenCalled();
        });

        it('shows no composer when the stored status is FAILED', () => {
            mockFailedCompletion('FAILED');

            renderConversation({ hideMessageInput: false, onRestart: vi.fn(), failedAction });

            expect(screen.getByText('Start a new session')).not.toBeNull();
            expect(screen.queryByText(reason)).toBeNull();
            expect(screen.queryByRole('button', { name: 'composer send' })).toBeNull();
        });
    });

    describe('restarting a failed run', () => {
        function mockFailedRun() {
            mockStreamState({
                messages: [createMessage(AgentMessageType.ERROR, 'Workflow failed: provider request timed out')],
                agentRunStatus: 'FAILED',
            });
        }

        it.each([true, false])(
            'offers Restart in the failed box and restarts in place (hideMessageInput=%s)',
            async (hideMessageInput) => {
                mockFailedRun();
                let resolveRestart: (value: { id: string }) => void = () => {};
                mocks.restart.mockReturnValueOnce(
                    new Promise((resolve) => {
                        resolveRestart = resolve;
                    }),
                );
                const onRestart = vi.fn();

                renderConversation({ hideMessageInput, onRestart });

                expect(screen.getByText('Something went wrong.')).not.toBeNull();
                expect(screen.queryByRole('button', { name: 'composer send' })).toBeNull();

                const restartButton = screen.getByRole('button', { name: 'Restart' });
                fireEvent.click(restartButton);

                expect(mocks.restart).toHaveBeenCalledWith('agent-run-1');
                await waitFor(() => expect(restartButton.hasAttribute('disabled')).toBe(true));

                await act(async () => resolveRestart({ id: 'agent-run-1' }));

                expect(mocks.restart).toHaveBeenCalledTimes(1);
                expect(mocks.reconnect).toHaveBeenCalledTimes(1);
                // Restarted in place: the host's remounting handler is not used.
                expect(onRestart).not.toHaveBeenCalled();
                // Still failed until the reconnected stream reports the run running.
                expect(screen.queryByRole('button', { name: 'composer send' })).toBeNull();
            },
        );

        it('leaves the failed state once the reconnected stream reports the run running', async () => {
            mockFailedRun();
            const onRestart = vi.fn();
            const view = renderConversation({ hideMessageInput: false, onRestart });

            fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
            await waitFor(() => expect(mocks.reconnect).toHaveBeenCalledTimes(1));

            mockStreamState({
                messages: [createMessage(AgentMessageType.ERROR, 'Workflow failed: provider request timed out')],
                agentRunStatus: 'RUNNING',
                isCompleted: false,
            });
            view.rerender(
                <ModernAgentConversation
                    agentRunId="agent-run-1"
                    title="Agent"
                    hideHeader
                    showRightPanel={false}
                    hideMessageInput={false}
                    onRestart={onRestart}
                />,
            );

            expect(screen.queryByText('Failed')).toBeNull();
            expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull();
            expect(screen.getByRole('button', { name: 'composer send' })).not.toBeNull();
        });

        it('reports a failed restart and lets the user try again', async () => {
            mockFailedRun();
            mocks.restart.mockRejectedValueOnce(new Error('The previous execution has not closed yet'));
            const toast = vi.fn();

            renderWithProviders(
                <ToastContext.Provider value={toast}>
                    <ModernAgentConversation
                        agentRunId="agent-run-1"
                        title="Agent"
                        hideHeader
                        hideMessageInput
                        showRightPanel={false}
                        onRestart={vi.fn()}
                    />
                </ToastContext.Provider>,
            );

            const restartButton = screen.getByRole('button', { name: 'Restart' });
            fireEvent.click(restartButton);

            await waitFor(() =>
                expect(toast).toHaveBeenCalledWith(
                    expect.objectContaining({
                        status: 'error',
                        title: 'Could not restart the run',
                        description: 'The previous execution has not closed yet',
                    }),
                ),
            );
            expect(mocks.reconnect).not.toHaveBeenCalled();
            await waitFor(() => expect(restartButton.hasAttribute('disabled')).toBe(false));

            fireEvent.click(restartButton);
            await waitFor(() => expect(mocks.reconnect).toHaveBeenCalledTimes(1));
            expect(mocks.restart).toHaveBeenCalledTimes(2);
        });

        it.each([true, false])(
            'offers no Restart without a host restart handler (hideMessageInput=%s)',
            (hideMessageInput) => {
                mockFailedRun();

                renderConversation({ hideMessageInput });

                expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull();
                expect(screen.queryByRole('button', { name: 'composer send' })).toBeNull();
            },
        );

        it.each([
            [[Permission.workflow_run], true],
            [[], false],
        ] as const)('with permissions %j, offers Restart: %s', (permissions, offered) => {
            mockFailedRun();
            const token = {
                permissions,
                account_permissions: [],
                account_roles: [],
                project_roles: [],
            } as unknown as AuthTokenPayload;

            renderWithProviders(
                <UserPermissionsContext.Provider value={new UserPermissions(token)}>
                    <ModernAgentConversation
                        agentRunId="agent-run-1"
                        title="Agent"
                        hideHeader
                        hideMessageInput={false}
                        showRightPanel={false}
                        onRestart={vi.fn()}
                    />
                </UserPermissionsContext.Provider>,
            );

            // Without the permission to debug, the raw cause is not shown.
            expect(screen.queryByText('Workflow failed: provider request timed out')).toBeNull();
            expect(screen.getByText('Something went wrong.')).not.toBeNull();
            expect(screen.queryByRole('button', { name: 'Restart' }) !== null).toBe(offered);
        });

        it('treats a null failedAction like an omitted one', () => {
            mockFailedRun();

            renderConversation({ onRestart: vi.fn(), failedAction: null });

            expect(screen.getByRole('button', { name: 'Restart' })).not.toBeNull();
        });

        it('shows the host failedAction instead of the default Restart', () => {
            mockFailedRun();

            renderConversation({
                hideMessageInput: false,
                onRestart: vi.fn(),
                failedAction: <div>Start a new session</div>,
            });

            expect(screen.getByText('Start a new session')).not.toBeNull();
            expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull();
            expect(screen.queryByRole('button', { name: 'composer send' })).toBeNull();
            expect(mocks.restart).not.toHaveBeenCalled();
        });
    });

    it('provides its resourceResolver prop to conversation content', () => {
        mockStreamState({ messages: [createMessage(AgentMessageType.COMPLETE, 'done')] });

        renderConversation({
            resourceResolver: (resource) => ({ kind: 'navigate', href: `/host/documents/${resource.id}` }),
        });

        expect(screen.getByTestId('resource-target').textContent).toBe('/host/documents/document-1');
    });

    it('gives the fragments of the conversation the language of the interface', () => {
        mockStreamState({ messages: [createMessage(AgentMessageType.COMPLETE, 'done')] });

        renderConversation({ fusionData: { rate: 0.5 } });

        expect(screen.getByTestId('fragment-locale').textContent).toBe('en');
    });

    it('restarts a terminal continuable run before sending the follow-up message', async () => {
        mockStreamState({
            messages: [createMessage(AgentMessageType.COMPLETE, 'done')],
            agentRunStatus: 'COMPLETED',
        });

        renderConversation({ onRestart: vi.fn() });

        fireEvent.click(screen.getByRole('button', { name: 'inline send' }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledTimes(1);
        });

        expect(mocks.restart).toHaveBeenCalledWith('agent-run-1');
        expect(mocks.reconnect).toHaveBeenCalledTimes(1);
        expect(mocks.sendSignal).toHaveBeenCalledWith(
            'agent-run-1',
            'UserInput',
            expect.objectContaining({
                message: 'follow up',
                client_message_id: expect.any(String),
                metadata: expect.objectContaining({
                    id: expect.any(String),
                    _messageId: expect.any(String),
                }),
            }),
        );
        expect(mocks.restart.mock.invocationCallOrder[0]).toBeLessThan(mocks.sendSignal.mock.invocationCallOrder[0]);
        expect(mocks.reconnect.mock.invocationCallOrder[0]).toBeLessThan(mocks.sendSignal.mock.invocationCallOrder[0]);
        expect(mocks.updateOptimisticMessageStatus).toHaveBeenCalledWith(expect.any(String), 'received');
    });

    describe('uploading a file', () => {
        // The view hands useFileProcessing the function that delivers its FileUploaded signal.
        function latestSignalUpload() {
            const calls = mocks.useFileProcessing.mock.calls;
            return calls[calls.length - 1]?.[5] as (sendSignal: () => Promise<unknown>) => Promise<unknown>;
        }

        it('restarts a terminal continuable run before signaling the upload', async () => {
            mockStreamState({
                messages: [createMessage(AgentMessageType.COMPLETE, 'done')],
                agentRunStatus: 'COMPLETED',
            });
            const sendFileUploaded = vi.fn().mockResolvedValue({});

            renderConversation({ onRestart: vi.fn() });
            await act(async () => {
                await latestSignalUpload()(sendFileUploaded);
            });

            expect(mocks.restart).toHaveBeenCalledWith('agent-run-1');
            expect(mocks.reconnect).toHaveBeenCalledTimes(1);
            expect(sendFileUploaded).toHaveBeenCalledTimes(1);
            expect(mocks.restart.mock.invocationCallOrder[0]).toBeLessThan(
                sendFileUploaded.mock.invocationCallOrder[0],
            );
        });

        it('restarts once for uploads and a message sent before the view sees the run running', async () => {
            mockStreamState({
                messages: [createMessage(AgentMessageType.COMPLETE, 'done')],
                agentRunStatus: 'COMPLETED',
            });
            const sendFileUploaded = vi.fn().mockResolvedValue({});

            renderConversation({ onRestart: vi.fn() });
            await act(async () => {
                await Promise.all([latestSignalUpload()(sendFileUploaded), latestSignalUpload()(sendFileUploaded)]);
            });
            fireEvent.click(screen.getByRole('button', { name: 'inline send' }));

            await waitFor(() => {
                expect(mocks.sendSignal).toHaveBeenCalledWith(
                    'agent-run-1',
                    'UserInput',
                    expect.objectContaining({ message: 'follow up' }),
                );
            });
            expect(sendFileUploaded).toHaveBeenCalledTimes(2);
            expect(mocks.restart).toHaveBeenCalledTimes(1);
        });

        it('restarts again after a failed restart', async () => {
            mockStreamState({
                messages: [createMessage(AgentMessageType.COMPLETE, 'done')],
                agentRunStatus: 'COMPLETED',
            });
            mocks.restart.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({ id: 'agent-run-1' });
            const sendFileUploaded = vi.fn().mockResolvedValue({});

            renderConversation({ onRestart: vi.fn() });
            await act(async () => {
                await expect(latestSignalUpload()(sendFileUploaded)).rejects.toThrow('unavailable');
            });
            expect(sendFileUploaded).not.toHaveBeenCalled();

            await act(async () => {
                await latestSignalUpload()(sendFileUploaded);
            });
            expect(mocks.restart).toHaveBeenCalledTimes(2);
            expect(sendFileUploaded).toHaveBeenCalledTimes(1);
        });

        it('signals the upload without restarting while the run is active', async () => {
            mockStreamState({
                messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
                agentRunStatus: 'RUNNING',
            });
            const sendFileUploaded = vi.fn().mockResolvedValue({});

            renderConversation({ onRestart: vi.fn() });
            await act(async () => {
                await latestSignalUpload()(sendFileUploaded);
            });

            expect(sendFileUploaded).toHaveBeenCalledTimes(1);
            expect(mocks.restart).not.toHaveBeenCalled();
        });

        it('does not restart a terminal run that cannot continue', async () => {
            mockStreamState({
                messages: [createMessage(AgentMessageType.COMPLETE, 'done')],
                agentRunStatus: 'COMPLETED',
            });
            const sendFileUploaded = vi.fn().mockResolvedValue({});

            renderConversation();
            await act(async () => {
                await latestSignalUpload()(sendFileUploaded);
            });

            expect(mocks.restart).not.toHaveBeenCalled();
        });
    });

    it('opens a Markdown artifact in the side panel and allows collaboration for an active run', async () => {
        mocks.useAgentPlans.mockReturnValue({
            plans: [],
            activePlanIndex: 0,
            setActivePlanIndex: vi.fn(),
            workstreamStatusMap: new Map(),
            showInput: true,
            showSlidingPanel: true,
            setShowSlidingPanel: vi.fn(),
        });
        mockStreamState({
            messages: [createMessage(AgentMessageType.IDLE, 'Waiting for your command...')],
            isCompleted: true,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ showRightPanel: true, showArtifacts: true, interactive: true });

        fireEvent.click(screen.getByRole('button', { name: 'open artifact' }));

        await waitFor(() => {
            expect(latestRightPanelProps()).toEqual(
                expect.objectContaining({
                    activeTab: 'artifacts',
                    selectedArtifactPath: 'files/report.md',
                    onSendMessage: expect.any(Function),
                }),
            );
        });
    });

    it('keeps artifacts read-only when their originating run is completed', () => {
        mocks.useAgentPlans.mockReturnValue({
            plans: [],
            activePlanIndex: 0,
            setActivePlanIndex: vi.fn(),
            workstreamStatusMap: new Map(),
            showInput: true,
            showSlidingPanel: true,
            setShowSlidingPanel: vi.fn(),
        });
        mockStreamState({
            messages: [createMessage(AgentMessageType.COMPLETE, 'done')],
            agentRunStatus: 'COMPLETED',
        });

        renderConversation({
            showRightPanel: true,
            showArtifacts: true,
            interactive: true,
            onRestart: vi.fn(),
        });

        expect(latestRightPanelProps()?.onSendMessage).toBeUndefined();
    });

    it('binds ready uploaded files into the sent message and clears them after send', async () => {
        const clearProcessingFiles = vi.fn();
        const readyFile: ConversationFile = {
            id: 'file-1',
            name: 'report.pdf',
            content_type: 'application/pdf',
            size: 10,
            status: FileProcessingStatus.READY,
            artifact_path: 'files/report.pdf',
            reference: 'artifact:files/report.pdf',
            started_at: 1_000,
        };
        mocks.useFileProcessing.mockReturnValue({
            processingFiles: new Map([[readyFile.id, readyFile]]),
            hasProcessingFiles: false,
            handleFileUpload: vi.fn(),
            removeProcessingFile: vi.fn(),
            clearProcessingFiles,
        });
        mockStreamState({
            messages: [createMessage(AgentMessageType.COMPLETE, 'done')],
            agentRunStatus: 'COMPLETED',
        });

        renderConversation({ onRestart: vi.fn() });

        fireEvent.click(screen.getByRole('button', { name: 'inline send' }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledWith(
                'agent-run-1',
                'UserInput',
                expect.objectContaining({
                    message: expect.stringContaining('Uploaded artifacts:'),
                }),
            );
        });

        const userInputCall = mocks.sendSignal.mock.calls.find((call) => call[1] === 'UserInput');
        const userInputPayload = userInputCall?.[2] as { message: string } | undefined;
        expect(userInputPayload?.message).toContain('[report.pdf](artifact:files/report.pdf)');
        await waitFor(() => {
            expect(clearProcessingFiles).toHaveBeenCalledTimes(1);
        });
    });

    describe('files staged before the run existed', () => {
        // Staging must upload inline in StartWorkflowView, not via a handoff to the conversation
        // view: consumers like StudioAssistantPanel feed the new agentRunId straight back as a
        // prop, which unmounts StartWorkflowView (and any handoff state) the moment the run
        // starts. Regression coverage for the flow where staged files silently vanished.
        it('uploads staged files, closes the batch with a manifest, and sends no follow-up message', async () => {
            const startWorkflow = vi.fn().mockResolvedValue({ agent_run_id: 'agent-run-2' });
            mockStreamState({
                messages: [],
                isCompleted: false,
                initialHistoryStatus: 'empty',
                agentRunStatus: 'RUNNING',
            });

            const { container } = renderWithProviders(
                <ModernAgentConversation startWorkflow={startWorkflow} hideHeader initialMessage="" />,
            );

            const file = new File(['pdf'], 'report.pdf', { type: 'application/pdf' });
            const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
            expect(fileInput).not.toBeNull();
            fireEvent.change(fileInput, { target: { files: [file] } });

            fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Look at these files' } });
            fireEvent.click(screen.getByRole('button', { name: 'Start Agent' }));

            await waitFor(() => {
                expect(mocks.uploadArtifact).toHaveBeenCalledWith('agent-run-2', 'files/report.pdf', file);
            });
            await waitFor(() => {
                expect(mocks.sendSignal).toHaveBeenCalledWith(
                    'agent-run-2',
                    'FileUploaded',
                    expect.objectContaining({
                        name: 'report.pdf',
                        artifact_path: 'files/report.pdf',
                    }),
                );
            });

            // The closing manifest defines the batch's membership: the workflow delivers only
            // when every listed file has settled, so a fast first file can never trigger a
            // partial delivery.
            const uploadedCall = mocks.sendSignal.mock.calls.find((call) => call[1] === 'FileUploaded');
            const uploadedId = (uploadedCall?.[2] as { id?: string } | undefined)?.id;
            expect(uploadedId).toEqual(expect.stringMatching(/^file-/));
            await waitFor(() => {
                expect(mocks.sendSignal).toHaveBeenCalledWith(
                    'agent-run-2',
                    'FileBatchClosed',
                    expect.objectContaining({
                        batch_id: expect.stringMatching(/^batch-/),
                        file_ids: [uploadedId],
                    }),
                );
            });

            // The workflow owns the "[Files Ready]" turn: the client must not send a UserInput
            // of its own — it would race the workflow's delivery.
            const userInputCalls = mocks.sendSignal.mock.calls.filter((call) => call[1] === 'UserInput');
            expect(userInputCalls).toHaveLength(0);

            // The staged note still rides on the initial message so the agent knows to wait.
            expect(startWorkflow).toHaveBeenCalledWith(
                expect.stringContaining('1 file(s) are being uploaded'),
                expect.anything(),
            );
        });

        it('carries client-side upload failures in the manifest', async () => {
            const startWorkflow = vi.fn().mockResolvedValue({ agent_run_id: 'agent-run-3' });
            // Only the second upload succeeds. Without the failure in the manifest the workflow
            // would see a complete one-file batch and never report the missing file.
            mocks.uploadArtifact.mockRejectedValueOnce(new Error('storage unavailable')).mockResolvedValueOnce({});
            mockStreamState({
                messages: [],
                isCompleted: false,
                initialHistoryStatus: 'empty',
                agentRunStatus: 'RUNNING',
            });

            const { container } = renderWithProviders(
                <ModernAgentConversation startWorkflow={startWorkflow} hideHeader initialMessage="" />,
            );

            const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
            fireEvent.change(fileInput, {
                target: {
                    files: [
                        new File(['a'], 'broken.pdf', { type: 'application/pdf' }),
                        new File(['b'], 'good.pdf', { type: 'application/pdf' }),
                    ],
                },
            });
            fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Look at these files' } });
            fireEvent.click(screen.getByRole('button', { name: 'Start Agent' }));

            await waitFor(() => {
                expect(mocks.sendSignal).toHaveBeenCalledWith(
                    'agent-run-3',
                    'FileBatchClosed',
                    expect.objectContaining({
                        file_ids: [expect.stringMatching(/^file-/)],
                        failed_uploads: [{ name: 'broken.pdf', error: 'storage unavailable' }],
                    }),
                );
            });
        });

        it('retries a failed manifest and reports the failure instead of a successful start', async () => {
            const startWorkflow = vi.fn().mockResolvedValue({ agent_run_id: 'agent-run-4' });
            const toast = vi.fn();
            mocks.sendSignal.mockImplementation((_id: string, signalName: string) =>
                signalName === 'FileBatchClosed' ? Promise.reject(new Error('network down')) : Promise.resolve({}),
            );
            mockStreamState({
                messages: [],
                isCompleted: false,
                initialHistoryStatus: 'empty',
                agentRunStatus: 'RUNNING',
            });

            const { container } = renderWithProviders(
                <ToastContext.Provider value={toast}>
                    <ModernAgentConversation startWorkflow={startWorkflow} hideHeader initialMessage="" />
                </ToastContext.Provider>,
            );

            const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
            fireEvent.change(fileInput, {
                target: { files: [new File(['pdf'], 'report.pdf', { type: 'application/pdf' })] },
            });
            fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Look at these files' } });
            fireEvent.click(screen.getByRole('button', { name: 'Start Agent' }));

            // Three attempts: the manifest is the workflow's only notice that the batch is
            // complete, so losing it strands the agent on a "[Files Ready]" that never arrives.
            await waitFor(
                () => {
                    expect(mocks.sendSignal.mock.calls.filter((call) => call[1] === 'FileBatchClosed')).toHaveLength(3);
                },
                { timeout: 5000 },
            );

            await waitFor(() => {
                expect(toast).toHaveBeenCalledWith(
                    expect.objectContaining({
                        status: 'error',
                        title: 'Files were not delivered to the agent',
                    }),
                );
            });
            expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'Agent started' }));
        });
    });

    it('does not restart or send from a terminal run that cannot continue', () => {
        mockStreamState({
            messages: [createMessage(AgentMessageType.COMPLETE, 'done')],
            agentRunStatus: 'COMPLETED',
        });

        renderConversation();

        fireEvent.click(screen.getByRole('button', { name: 'inline send' }));

        expect(mocks.restart).not.toHaveBeenCalled();
        expect(mocks.sendSignal).not.toHaveBeenCalled();
        expect(mocks.addOptimisticMessage).not.toHaveBeenCalled();
    });

    it('shows the composer for a restart-capable terminal run even when the host hides normal input', () => {
        mockStreamState({
            messages: [createMessage(AgentMessageType.COMPLETE, 'done')],
            agentRunStatus: 'COMPLETED',
        });
        mocks.useAgentPlans.mockReturnValue({
            plans: [],
            activePlanIndex: 0,
            setActivePlanIndex: vi.fn(),
            workstreamStatusMap: new Map(),
            showInput: false,
            showSlidingPanel: false,
            setShowSlidingPanel: vi.fn(),
        });

        renderConversation({ interactive: false, onRestart: vi.fn() });

        expect(screen.getByRole('button', { name: 'composer send' })).not.toBeNull();
    });

    it('keeps the composer hidden for active non-interactive runs when the host hides input', () => {
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
            agentRunStatus: 'RUNNING',
        });
        mocks.useAgentPlans.mockReturnValue({
            plans: [],
            activePlanIndex: 0,
            setActivePlanIndex: vi.fn(),
            workstreamStatusMap: new Map(),
            showInput: false,
            showSlidingPanel: false,
            setShowSlidingPanel: vi.fn(),
        });

        renderConversation({ interactive: false, onRestart: vi.fn() });

        expect(screen.queryByRole('button', { name: 'composer send' })).toBeNull();
    });

    it.each(['automatic', 'custom UI'] as const)(
        'preserves budget overrides after starting a new run (%s)',
        async (mode) => {
            const startWorkflow = vi.fn().mockResolvedValue({ agent_run_id: 'agent-run-new' });
            mockStreamState({
                messages: [
                    {
                        ...createMessage(AgentMessageType.IDLE, 'Token budget exhausted'),
                        details: { status_reason: 'awaiting_budget', budget_limit_tokens: 100_000 },
                    },
                ],
                agentRunStatus: 'RUNNING',
            });
            const onBudgetRequest = vi.fn(
                async (request: import('./AgentBudgetPauseOverlay').AgentBudgetRequestContext) => {
                    await request.allocateBudget(50_000);
                },
            );
            const renderBudgetRequest = vi.fn(() => <div>Application budget controls</div>);
            renderWithProviders(
                <ModernAgentConversation
                    startWorkflow={startWorkflow}
                    hideHeader
                    hideFileUpload
                    initialMessage=""
                    placeholder="New budget task"
                    onBudgetRequest={mode === 'automatic' ? onBudgetRequest : undefined}
                    renderBudgetRequest={mode === 'custom UI' ? renderBudgetRequest : undefined}
                />,
            );
            fireEvent.change(await screen.findByPlaceholderText('New budget task', { exact: true }), {
                target: { value: 'Start the task' },
            });
            fireEvent.click(await screen.findByRole('button', { name: 'Start Agent' }));

            if (mode === 'automatic') {
                await waitFor(() =>
                    expect(mocks.allocateBudget).toHaveBeenCalledWith('agent-run-new', { additional_tokens: 50_000 }),
                );
                expect(onBudgetRequest).toHaveBeenCalledTimes(1);
            } else {
                expect(await screen.findByText('Application budget controls')).toBeTruthy();
                expect(renderBudgetRequest).toHaveBeenCalledWith(
                    expect.objectContaining({ agentRunId: 'agent-run-new' }),
                );
                expect(mocks.allocateBudget).not.toHaveBeenCalled();
            }
            expect(document.querySelector('[data-agent-budget-pause-overlay]')).toBeNull();
        },
    );

    it('passes the selected approval mode when starting a new interactive run', async () => {
        const startWorkflow = vi.fn().mockResolvedValue(undefined);
        renderWithProviders(
            <ModernAgentConversation startWorkflow={startWorkflow} hideHeader hideFileUpload initialMessage="" />,
        );

        const selector = screen.getByRole('button', { name: /^Agent approval mode/ });
        expect(selector.getAttribute('title')).toBeNull();

        fireEvent.pointerDown(selector, {
            button: 0,
            ctrlKey: false,
        });
        fireEvent.click(await screen.findByRole('menuitemradio', { name: /Approve for me/ }));
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Draft the release notes' } });
        fireEvent.click(screen.getByRole('button', { name: 'Start Agent' }));

        await waitFor(() => {
            expect(startWorkflow).toHaveBeenCalledWith('Draft the release notes', {
                tool_approval_mode: 'auto_review',
            });
        });
    });

    it('collapses staged files in the start composer', () => {
        const { container } = renderWithProviders(
            <ModernAgentConversation startWorkflow={vi.fn()} hideHeader initialMessage="" />,
        );
        const input = container.querySelector('input[type="file"]');
        const files = ['alpha.txt', 'beta.txt', 'gamma.txt', 'delta.txt', 'epsilon.txt'].map(
            (name) => new File([name], name, { type: 'text/plain' }),
        );

        if (!input) {
            throw new Error('Expected hidden file input to be rendered');
        }

        fireEvent.change(input, {
            target: {
                files,
            },
        });

        expect(screen.getByText('alpha.txt')).not.toBeNull();
        expect(screen.getByText('gamma.txt')).not.toBeNull();
        expect(screen.queryByText('delta.txt')).toBeNull();
        expect(screen.getByText('+2')).not.toBeNull();

        fireEvent.click(screen.getByRole('button', { name: /show more/i }));

        expect(screen.getByText('delta.txt')).not.toBeNull();
        expect(screen.getByText('epsilon.txt')).not.toBeNull();
        expect(screen.getByRole('button', { name: /show less/i })).not.toBeNull();
    });

    it('signals approval mode changes for an active interactive run', async () => {
        mocks.retrieve.mockResolvedValue({
            tool_approval_mode: 'ask',
            interactive: true,
            disabled_mcp_collections: undefined,
        });
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ hideMessageInput: false, interactive: true, allowWorkflowControl: true });

        await waitFor(() => {
            expect(screen.getByText('Ask for approval')).not.toBeNull();
        });
        fireEvent.pointerDown(screen.getByRole('button', { name: /^Agent approval mode/ }), {
            button: 0,
            ctrlKey: false,
        });
        fireEvent.click(await screen.findByRole('menuitemradio', { name: /Approve for me/ }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledWith('agent-run-1', 'ToolApprovalModeChanged', {
                mode: 'auto_review',
            });
        });
    });

    it('switches to full control without a confirmation modal', async () => {
        mocks.retrieve.mockResolvedValue({
            tool_approval_mode: 'ask',
            interactive: true,
            disabled_mcp_collections: undefined,
        });
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ hideMessageInput: false, interactive: true, allowWorkflowControl: true });

        await waitFor(() => {
            expect(screen.getByText('Ask for approval')).not.toBeNull();
        });
        fireEvent.pointerDown(screen.getByRole('button', { name: /^Agent approval mode/ }), {
            button: 0,
            ctrlKey: false,
        });
        fireEvent.click(await screen.findByRole('menuitemradio', { name: /Full control/ }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledWith('agent-run-1', 'ToolApprovalModeChanged', {
                mode: 'full_control',
            });
        });
        expect(screen.queryByText('Switch to full control?')).toBeNull();
    });

    describe('getModelContext', () => {
        const page = { path: '/orders' };
        const sendMessage = async (getModelContext: () => UserInputContextItem[]) => {
            mockStreamState({
                messages: [createMessage(AgentMessageType.REQUEST_INPUT, 'What should I do next?')],
                isCompleted: false,
                agentRunStatus: 'RUNNING',
            });
            renderConversation({
                hideMessageInput: false,
                interactive: true,
                getModelContext,
                getMessageContext: () => ({ fundId: 'fund-1' }),
            });
            // The user navigates after the conversation rendered.
            page.path = '/orders/42';
            fireEvent.click(screen.getByRole('button', { name: 'composer send' }));
            await waitFor(() => {
                expect(mocks.sendSignal).toHaveBeenCalledWith('agent-run-1', 'UserInput', expect.anything());
            });
            return mocks.sendSignal.mock.calls.find((call) => call[1] === 'UserInput')?.[2];
        };

        it('sends the context of the moment, apart from the metadata, and never shows it in the chat', async () => {
            const signal = await sendMessage(() => [{ description: 'Page', value: page.path }]);

            expect(signal).toMatchObject({
                message: 'follow up',
                context: [{ description: 'Page', value: '/orders/42' }],
                metadata: { fundId: 'fund-1' },
            });
            expect(JSON.stringify(signal.metadata)).not.toContain('/orders/42');
            expect(JSON.stringify(mocks.addOptimisticMessage.mock.calls)).not.toContain('/orders/42');
        });

        it('sends the context in a conversation that this component started', async () => {
            mockStreamState({ messages: [], isCompleted: false, agentRunStatus: 'RUNNING' });
            renderWithProviders(
                <ModernAgentConversation
                    startWorkflow={vi.fn().mockResolvedValue({ agent_run_id: 'agent-run-2' })}
                    hideHeader
                    interactive
                    getModelContext={() => [{ description: 'Page', value: '/orders/7' }]}
                    getMessageContext={() => ({ fundId: 'fund-1' })}
                />,
            );
            fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Start here' } });
            fireEvent.click(screen.getByRole('button', { name: 'Start Agent' }));
            fireEvent.click(await screen.findByRole('button', { name: 'composer send' }));

            await waitFor(() => {
                expect(mocks.sendSignal).toHaveBeenCalledWith(
                    'agent-run-2',
                    'UserInput',
                    expect.objectContaining({
                        context: [{ description: 'Page', value: '/orders/7' }],
                        metadata: expect.objectContaining({ fundId: 'fund-1' }),
                    }),
                );
            });
        });

        it('sends the message without a context when the application fails to give it', async () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const signal = await sendMessage(() => {
                throw new Error('No page is open');
            });

            expect(signal).toMatchObject({ message: 'follow up' });
            expect(signal).not.toHaveProperty('context');
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('failed'), expect.any(Error));
            warn.mockRestore();
        });

        it('sends the message without a context over the size limit', async () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const signal = await sendMessage(() => [
                { description: 'Page', value: 'x'.repeat(USER_INPUT_CONTEXT_MAX_BYTES) },
            ]);

            expect(signal).toMatchObject({ message: 'follow up' });
            expect(signal).not.toHaveProperty('context');
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('over the size limit'), expect.anything());
            warn.mockRestore();
        });
    });

    it('orders a follow-up user message after an in-flight approval mode change', async () => {
        let resolveModeSignal: (() => void) | undefined;
        mocks.retrieve.mockResolvedValue({
            tool_approval_mode: 'ask',
            interactive: true,
            disabled_mcp_collections: undefined,
        });
        mocks.sendSignal.mockImplementation((_runId: string, signalName: string) => {
            if (signalName === 'ToolApprovalModeChanged') {
                return new Promise<void>((resolve) => {
                    resolveModeSignal = resolve;
                });
            }
            return Promise.resolve({});
        });
        mockStreamState({
            messages: [createMessage(AgentMessageType.REQUEST_INPUT, 'What should I do next?')],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ hideMessageInput: false, interactive: true, allowWorkflowControl: true });

        const selector = await screen.findByRole('button', { name: /^Agent approval mode/ });
        fireEvent.pointerDown(selector, {
            button: 0,
            ctrlKey: false,
        });
        fireEvent.click(await screen.findByRole('menuitemradio', { name: /Full control/ }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledWith('agent-run-1', 'ToolApprovalModeChanged', {
                mode: 'full_control',
            });
            expect(resolveModeSignal).toBeDefined();
        });

        fireEvent.click(screen.getByRole('button', { name: 'composer send' }));

        expect(mocks.sendSignal.mock.calls.some((call) => call[1] === 'UserInput')).toBe(false);

        await act(async () => {
            resolveModeSignal?.();
        });

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledWith(
                'agent-run-1',
                'UserInput',
                expect.objectContaining({ message: 'follow up' }),
            );
        });

        const modeCallIndex = mocks.sendSignal.mock.calls.findIndex((call) => call[1] === 'ToolApprovalModeChanged');
        const userInputCallIndex = mocks.sendSignal.mock.calls.findIndex((call) => call[1] === 'UserInput');
        expect(modeCallIndex).toBeGreaterThanOrEqual(0);
        expect(userInputCallIndex).toBeGreaterThan(modeCallIndex);
    });

    it('keeps a local approval mode change when stale run metadata loads later', async () => {
        let resolveRetrieve: (run: {
            tool_approval_mode: 'ask';
            interactive: true;
            disabled_mcp_collections: undefined;
        }) => void = () => {};
        mocks.retrieve.mockReturnValue(
            new Promise((resolve) => {
                resolveRetrieve = resolve;
            }),
        );
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({
            hideMessageInput: false,
            interactive: true,
            allowWorkflowControl: true,
            initialToolApprovalMode: 'ask',
        });

        expect(await screen.findByText('Ask for approval')).not.toBeNull();
        fireEvent.pointerDown(screen.getByRole('button', { name: /^Agent approval mode/ }), {
            button: 0,
            ctrlKey: false,
        });
        fireEvent.click(await screen.findByRole('menuitemradio', { name: /Full control/ }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledWith('agent-run-1', 'ToolApprovalModeChanged', {
                mode: 'full_control',
            });
        });

        resolveRetrieve({
            tool_approval_mode: 'ask',
            interactive: true,
            disabled_mcp_collections: undefined,
        });

        await waitFor(() => {
            expect(screen.getByText('Full control')).not.toBeNull();
        });
    });

    it('reverts the local approval mode when the change signal fails', async () => {
        let rejectSignal: (error: Error) => void = () => {};
        mocks.retrieve.mockResolvedValue({
            tool_approval_mode: 'ask',
            interactive: true,
            disabled_mcp_collections: undefined,
        });
        mocks.sendSignal.mockReturnValueOnce(
            new Promise((_resolve, reject) => {
                rejectSignal = reject;
            }),
        );
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ hideMessageInput: false, interactive: true, allowWorkflowControl: true });

        const selector = await screen.findByRole('button', { name: /^Agent approval mode/ });
        expect(selector.textContent).toContain('Ask for approval');
        fireEvent.pointerDown(selector, {
            button: 0,
            ctrlKey: false,
        });
        fireEvent.click(await screen.findByRole('menuitemradio', { name: /Full control/ }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledWith('agent-run-1', 'ToolApprovalModeChanged', {
                mode: 'full_control',
            });
            expect(selector.textContent).toContain('Full control');
        });

        rejectSignal(new Error('Signal failed'));

        await waitFor(() => {
            expect(selector.textContent).toContain('Ask for approval');
        });
    });

    it('does not show a full-control fallback before active run mode metadata loads', () => {
        mocks.retrieve.mockReturnValue(new Promise(() => {}));
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ hideMessageInput: false, interactive: true, allowWorkflowControl: true });

        expect(screen.queryByRole('button', { name: /^Agent approval mode/ })).toBeNull();
        expect(screen.queryByText('Full control')).toBeNull();
    });

    it('disables the active-run approval selector when a run is completed', async () => {
        mocks.retrieve.mockResolvedValue({
            tool_approval_mode: 'ask',
            interactive: true,
            disabled_mcp_collections: undefined,
        });
        mockStreamState({
            messages: [createMessage(AgentMessageType.COMPLETE, 'done')],
            isCompleted: true,
            agentRunStatus: 'COMPLETED',
        });

        renderConversation({
            hideMessageInput: false,
            interactive: true,
            allowWorkflowControl: true,
            onRestart: vi.fn(),
        });

        const selector = await screen.findByRole('button', { name: /^Agent approval mode/ });
        expect((selector as HTMLButtonElement).disabled).toBe(true);
    });

    it('unlocks the composer when an idle marker arrives before the stream completion flag updates', () => {
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'What are the news headlines in Japan today?'),
                createMessage(AgentMessageType.THOUGHT, 'Searching for the latest news headlines from Japan...'),
                createMessage(AgentMessageType.ANSWER, 'Here are the top news headlines from Japan today.'),
                createMessage(AgentMessageType.IDLE, 'Waiting for your command...'),
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });
        mocks.sendSignal.mockReturnValue(new Promise(() => {}));

        renderConversation({ hideMessageInput: false });

        const latestMessageInputProps = mocks.messageInputProps.mock.lastCall?.[0] as {
            isCompleted?: boolean;
            isStreaming?: boolean;
        };

        expect(latestMessageInputProps.isCompleted).toBe(true);
        expect(latestMessageInputProps.isStreaming).toBe(false);
    });

    it.each([
        { state: 'idle', endType: AgentMessageType.IDLE },
        { state: 'completed', endType: AgentMessageType.COMPLETE },
    ])('keeps budget usage out of chat and preserves the $state state after late updates', async ({ endType }) => {
        const budgetDetails = {
            budget_mode: 'dollar',
            budget_limit_tokens: 1_000_000,
            budget_used_units: 1000,
            budget_limit_usd: 2,
            budget_reported_usd: 0,
            budget_estimated_usd: 0.025,
        };
        const conversation = [
            createMessage(AgentMessageType.QUESTION, 'Find the answer.'),
            {
                ...createMessage(AgentMessageType.UPDATE, 'Searching the document.'),
                details: budgetDetails,
            },
            createMessage(AgentMessageType.ANSWER, 'I found the answer.'),
            createMessage(endType, endType === AgentMessageType.IDLE ? 'Waiting for your command...' : 'Done.'),
        ];
        mockStreamState({
            messages: [
                ...conversation,
                {
                    ...createMessage(AgentMessageType.UPDATE, 'Run budget usage updated.'),
                    details: { ...budgetDetails, budget_estimated_usd: 0.05 },
                },
                ...(endType === AgentMessageType.COMPLETE
                    ? [
                          {
                              ...createMessage(
                                  AgentMessageType.UPDATE,
                                  'Run budget — approximate platform model usage: $0.0000 reported + $0.0500 estimated;',
                              ),
                              details: { ...budgetDetails, budget_estimated_usd: 0.05 },
                          },
                      ]
                    : []),
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        await act(async () => {
            renderConversation({ hideMessageInput: false, viewMode: 'sliding' });
        });

        expect(latestAllMessagesMixedProps()).toMatchObject({
            messages: conversation,
            workstreamSourceMessages: conversation,
            isCompleted: true,
        });
        if (endType === AgentMessageType.IDLE) {
            expect(mocks.messageInputProps.mock.lastCall?.[0]).toMatchObject({
                isCompleted: true,
                isStreaming: false,
                remainingBudget: { remainingUsd: 1.95 },
            });
        } else {
            expect(screen.getByText('Workflow completed')).not.toBeNull();
        }
    });

    it('keeps live run controls enabled while the agent is idle waiting for user input', async () => {
        mocks.retrieve.mockResolvedValue({
            tool_approval_mode: 'ask',
            interactive: true,
            disabled_mcp_collections: undefined,
        });
        mockStreamState({
            messages: [
                {
                    ...createMessage(AgentMessageType.THOUGHT, 'Planning the next tool call'),
                    details: {
                        token_usage: {
                            total: 50_000,
                        },
                        checkpoint_at: 100_000,
                    },
                },
                createMessage(AgentMessageType.IDLE, 'Waiting for your command...'),
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({
            hideMessageInput: false,
            interactive: true,
            allowWorkflowControl: true,
        });

        const selector = await screen.findByRole('button', { name: /^Agent approval mode/ });
        expect((selector as HTMLButtonElement).disabled).toBe(false);

        const latestMessageInputProps = mocks.messageInputProps.mock.lastCall?.[0] as {
            contextWindowUsage?: {
                usedTokens: number;
                checkpointTokens: number;
                usedPercent: number;
                remainingPercent: number;
            };
            onCompactContext?: () => void | Promise<void>;
        };

        expect(latestMessageInputProps.contextWindowUsage).toEqual({
            usedTokens: 50_000,
            checkpointTokens: 100_000,
            usedPercent: 50,
            remainingPercent: 50,
        });
        expect(latestMessageInputProps.onCompactContext).toBeTypeOf('function');
    });

    it.each([undefined, 'all', 'main', 'child'])(
        'passes the remaining budget to the composer for view %s',
        (initialWorkstream) => {
            const root = {
                ...createMessage(AgentMessageType.UPDATE, 'Waiting for input'),
                details: {
                    budget_mode: 'dollar',
                    budget_limit_tokens: 1_000_000,
                    budget_used_units: 20_000,
                    budget_limit_usd: 2,
                    budget_reported_usd: 0.1,
                    budget_estimated_usd: 0.15,
                },
            };
            mockStreamState({
                messages: [
                    root,
                    {
                        ...root,
                        workstream_id: 'child',
                        details: {
                            budget_limit_tokens: 1000,
                            budget_used_units: 100,
                        },
                    },
                ],
                isCompleted: false,
                agentRunStatus: 'RUNNING',
            });

            renderConversation({ hideMessageInput: false, initialWorkstream });

            expect(mocks.messageInputProps.mock.lastCall?.[0].remainingBudget).toEqual(
                initialWorkstream === 'child'
                    ? { limitTokens: 1000, remainingTokens: 900, incomplete: false }
                    : {
                          limitTokens: 1_000_000,
                          remainingTokens: 980_000,
                          limitUsd: 2,
                          remainingUsd: 1.75,
                          incomplete: false,
                      },
            );
        },
    );

    it('derives context usage from persisted messages and sends manual compact signal', async () => {
        mockStreamState({
            messages: [
                {
                    ...createMessage(AgentMessageType.THOUGHT, 'Planning the next tool call'),
                    details: {
                        token_usage: {
                            prompt: 40_000,
                            result: 10_000,
                            total: 50_000,
                        },
                        checkpoint_at: 100_000,
                    },
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ hideMessageInput: false });

        expect(mocks.messageInputProps).toHaveBeenCalled();

        const latestMessageInputProps = mocks.messageInputProps.mock.lastCall?.[0] as {
            contextWindowUsage?: {
                usedTokens: number;
                checkpointTokens: number;
                usedPercent: number;
                remainingPercent: number;
            };
            onCompactContext?: () => void | Promise<void>;
        };

        // Prompt-based, matching the server's checkpoint trigger: `total`
        // includes reasoning/result tokens that never re-enter context.
        expect(latestMessageInputProps.contextWindowUsage).toEqual({
            usedTokens: 40_000,
            checkpointTokens: 100_000,
            usedPercent: 40,
            remainingPercent: 60,
        });

        act(() => {
            void latestMessageInputProps.onCompactContext?.();
        });

        expect(mocks.sendSignal).toHaveBeenCalledWith('agent-run-1', 'TriggerCheckpoint', {
            reason: 'manual user request',
        });
    });

    it('derives context usage from approval request messages when no preamble was posted', () => {
        mockStreamState({
            messages: [
                {
                    ...createMessage(AgentMessageType.REQUEST_INPUT, 'Approve Create Document?'),
                    details: {
                        tool_approval: {
                            tool_name: 'create_document',
                            tool_title: 'Create Document',
                            target: 'name:Budget plan',
                        },
                        token_usage: {
                            total: 82_000,
                        },
                        checkpoint_threshold: 100_000,
                    },
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ hideMessageInput: false, interactive: true, allowWorkflowControl: true });

        const latestMessageInputProps = mocks.messageInputProps.mock.lastCall?.[0] as {
            contextWindowUsage?: {
                usedTokens: number;
                checkpointTokens: number;
                usedPercent: number;
                remainingPercent: number;
            };
            onCompactContext?: () => void | Promise<void>;
        };

        expect(latestMessageInputProps.contextWindowUsage).toEqual({
            usedTokens: 82_000,
            checkpointTokens: 100_000,
            usedPercent: 82,
            remainingPercent: 18,
        });
        expect(latestMessageInputProps.onCompactContext).toBeTypeOf('function');
    });

    it('makes it explicit that the composer still messages the main agent while viewing a workstream', async () => {
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'main request'),
                {
                    ...createMessage(AgentMessageType.UPDATE, 'France workstream launched'),
                    timestamp: 2_000,
                    workstream_id: 'france_news_agent',
                    details: {
                        event_class: 'activity',
                        workstream_event: 'launched',
                        workstream_id: 'france_news_agent',
                        interaction: 'sys:AdhocTaskAgent',
                    },
                },
                {
                    ...createMessage(AgentMessageType.THOUGHT, 'France internal search'),
                    timestamp: 3_000,
                    workstream_id: 'france_news_agent',
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ hideMessageInput: false });

        act(() => {
            latestAllMessagesMixedProps()?.onActiveWorkstreamChange?.('france_news_agent');
        });

        const latestMessageInputProps = mocks.messageInputProps.mock.lastCall?.[0] as {
            placeholder?: string;
        };

        expect(latestMessageInputProps.placeholder).toBe('Message @Main Agent (viewing France News Agent)...');

        fireEvent.click(screen.getByRole('button', { name: 'composer send' }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledWith(
                'agent-run-1',
                'UserInput',
                expect.objectContaining({ message: 'follow up' }),
            );
        });
        expect(mocks.addOptimisticMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                message: 'follow up',
                workstream_id: 'main',
            }),
        );
    });

    it('uses message-derived workstreams for panel history while the composer only counts active workstreams', async () => {
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'main request'),
                { ...createMessage(AgentMessageType.ANSWER, 'alpha update'), workstream_id: 'alpha' },
                { ...createMessage(AgentMessageType.ANSWER, 'beta update'), workstream_id: 'beta' },
                { ...createMessage(AgentMessageType.COMPLETE, 'gamma done'), workstream_id: 'gamma' },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({
            hideMessageInput: false,
            hideWorkstreamTabs: false,
            onRestart: vi.fn(),
            showRightPanel: true,
        });

        await waitFor(() => {
            expect(mocks.rightPanelProps).toHaveBeenCalled();
        });

        const latestRightPanelProps = mocks.rightPanelProps.mock.lastCall?.[0] as {
            activeWorkstreams?: Array<{ workstream_id: string; status: string }>;
            activeTab?: string;
        };
        const latestMessageInputProps = mocks.messageInputProps.mock.lastCall?.[0] as {
            activeTaskCount?: number;
            activeWorkstreams?: Array<{ workstream_id: string; status: string }>;
            onSelectWorkstream?: (workstreamId: string) => void;
        };

        expect(latestRightPanelProps.activeWorkstreams).toEqual([
            expect.objectContaining({ workstream_id: 'alpha', status: 'running' }),
            expect.objectContaining({ workstream_id: 'beta', status: 'running' }),
            expect.objectContaining({ workstream_id: 'gamma', status: 'completed' }),
        ]);
        expect(latestRightPanelProps.activeTab).toBe('workstreams');
        expect(latestMessageInputProps.activeTaskCount).toBe(2);
        expect(latestMessageInputProps.activeWorkstreams).toEqual([
            expect.objectContaining({ workstream_id: 'alpha', status: 'running' }),
            expect.objectContaining({ workstream_id: 'beta', status: 'running' }),
        ]);

        act(() => {
            latestMessageInputProps.onSelectWorkstream?.('beta');
        });

        expect(latestAllMessagesMixedProps()?.activeWorkstream).toBe('beta');
    });

    it('shows completed workstream lifecycle messages in the panel without counting them as active', async () => {
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'main request'),
                {
                    ...createMessage(AgentMessageType.UPDATE, 'Workstream "qa_tasks" launched'),
                    workstream_id: 'qa_tasks',
                    details: {
                        workstream_event: 'launched',
                        workstream_id: 'qa_tasks',
                        launch_id: 'launch-qa-tasks',
                    },
                },
                {
                    ...createMessage(AgentMessageType.UPDATE, 'Workstream "qa_tasks" completed'),
                    workstream_id: 'qa_tasks',
                    details: {
                        workstream_event: 'completed',
                        workstream_id: 'qa_tasks',
                        launch_id: 'launch-qa-tasks',
                        status: 'completed',
                    },
                },
                {
                    ...createMessage(AgentMessageType.UPDATE, 'Workstream "qa_assignee" launched'),
                    workstream_id: 'qa_assignee',
                    details: {
                        workstream_event: 'launched',
                        workstream_id: 'qa_assignee',
                        launch_id: 'launch-qa-assignee',
                    },
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({
            hideMessageInput: false,
            hideWorkstreamTabs: false,
            showRightPanel: true,
        });

        await waitFor(() => {
            expect(mocks.rightPanelProps).toHaveBeenCalled();
        });

        const latestRightPanelProps = mocks.rightPanelProps.mock.lastCall?.[0] as {
            activeWorkstreams?: Array<{ workstream_id: string; status: string }>;
        };
        const latestMessageInputProps = mocks.messageInputProps.mock.lastCall?.[0] as {
            activeTaskCount?: number;
            activeWorkstreams?: Array<{ workstream_id: string; status: string }>;
        };

        expect(latestRightPanelProps.activeWorkstreams).toEqual([
            expect.objectContaining({ workstream_id: 'qa_assignee', status: 'running' }),
            expect.objectContaining({ workstream_id: 'qa_tasks', status: 'completed' }),
        ]);
        expect(latestMessageInputProps.activeTaskCount).toBe(1);
        expect(latestMessageInputProps.activeWorkstreams).toEqual([
            expect.objectContaining({ workstream_id: 'qa_assignee', status: 'running' }),
        ]);
    });

    it('keeps message-derived workstream history when the live workstream query fails', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        mocks.getActiveWorkstreams.mockRejectedValueOnce(new Error('workflow no longer queryable'));
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'main request'),
                {
                    ...createMessage(AgentMessageType.UPDATE, 'Workstream "qa_tasks" launched'),
                    workstream_id: 'qa_tasks',
                    details: {
                        workstream_event: 'launched',
                        workstream_id: 'qa_tasks',
                        launch_id: 'launch-qa-tasks',
                    },
                },
                {
                    ...createMessage(AgentMessageType.UPDATE, 'Workstream "qa_tasks" completed'),
                    workstream_id: 'qa_tasks',
                    details: {
                        workstream_event: 'completed',
                        workstream_id: 'qa_tasks',
                        launch_id: 'launch-qa-tasks',
                        status: 'completed',
                    },
                },
                launched('qa_assignee'),
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        try {
            renderConversation({
                hideMessageInput: false,
                hideWorkstreamTabs: false,
                showRightPanel: true,
            });

            await waitFor(() => {
                expect(mocks.getActiveWorkstreams).toHaveBeenCalled();
                const latestRightPanelProps = mocks.rightPanelProps.mock.lastCall?.[0] as {
                    activeWorkstreams?: Array<{ workstream_id: string; status: string }>;
                };
                expect(latestRightPanelProps.activeWorkstreams).toEqual([
                    expect.objectContaining({ workstream_id: 'qa_assignee', status: 'running' }),
                    expect.objectContaining({ workstream_id: 'qa_tasks', status: 'completed' }),
                ]);
            });

            const latestMessageInputProps = mocks.messageInputProps.mock.lastCall?.[0] as {
                activeTaskCount?: number;
                activeWorkstreams?: Array<{ workstream_id: string; status: string }>;
            };
            expect(latestMessageInputProps.activeTaskCount).toBe(1);
        } finally {
            warn.mockRestore();
        }
    });

    it('shows a terminated workstream as terminated, not completed', async () => {
        const statuses = await renderPanelStatuses({
            messages: [launched('research'), lifecycle('completed', 'research', { status: 'terminated' })],
        });
        expect(statuses).toEqual([['research', 'terminated']]);
    });

    it.each([AgentMessageType.COMPLETE, AgentMessageType.TERMINATED])(
        'closes the workstreams still open at the %s of the main workstream',
        async (type) => {
            const statuses = await renderPanelStatuses({
                messages: [
                    launched('research'),
                    launched('invoices', { kind: 'process' }),
                    launched('done'),
                    lifecycle('completed', 'done', { status: 'completed' }),
                    createMessage(type, 'main end'),
                ],
            });
            expect(Object.fromEntries(statuses)).toEqual({
                research: 'canceled',
                invoices: 'unconfirmed',
                done: 'completed',
            });
        },
    );

    it('reopens an idle workstream that asks a question', async () => {
        const inResearch = (type: AgentMessageType) => ({ ...createMessage(type, 'text'), workstream_id: 'research' });
        const statuses = await renderPanelStatuses({
            messages: [
                launched('research'),
                inResearch(AgentMessageType.IDLE),
                inResearch(AgentMessageType.REQUEST_INPUT),
            ],
        });
        expect(statuses).toEqual([['research', 'running']]);
    });

    it('keeps the end a workstream reports after the main workstream ended', async () => {
        const statuses = await renderPanelStatuses({
            messages: [
                launched('research'),
                createMessage(AgentMessageType.COMPLETE, 'main end'),
                lifecycle('completed', 'research', { status: 'completed' }),
            ],
        });
        expect(statuses).toEqual([['research', 'completed']]);
    });

    it.each([AgentMessageType.COMPLETE, AgentMessageType.TERMINATED])(
        'does not close workstreams on the %s of a child process run',
        async (type) => {
            const end = { ...createMessage(type, 'process end'), details: { process_run_id: 'another-run' } };
            const statuses = await renderPanelStatuses({
                messages: [launched('research'), end],
                agentRunStatus: 'RUNNING',
            });
            expect(statuses).toEqual([['research', 'running']]);
        },
    );

    it('closes open workstreams when only the run status tells that the run ended', async () => {
        const statuses = await renderPanelStatuses({ messages: [launched('research')], agentRunStatus: 'FAILED' });
        expect(statuses).toEqual([['research', 'canceled']]);
    });

    it('marks failed pre-launch workstream activities as failed instead of active', async () => {
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'main request'),
                {
                    ...createMessage(AgentMessageType.UPDATE, 'Provisioning browser sandbox for "Create Bookmark"...'),
                    workstream_id: 'create_bookmark',
                    details: {
                        event_class: 'activity',
                        workstream_id: 'create_bookmark',
                    },
                },
                {
                    ...createMessage(
                        AgentMessageType.ERROR,
                        'Failed to provision browser sandbox: Request failed with status code 502',
                    ),
                    workstream_id: 'create_bookmark',
                    details: {
                        event_class: 'activity',
                        workstream_id: 'create_bookmark',
                    },
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({
            hideMessageInput: false,
            hideWorkstreamTabs: false,
            showRightPanel: true,
        });

        await waitFor(() => {
            const latestRightPanelProps = mocks.rightPanelProps.mock.lastCall?.[0] as {
                activeWorkstreams?: Array<{ workstream_id: string; status: string }>;
            };
            expect(latestRightPanelProps.activeWorkstreams).toEqual([
                expect.objectContaining({ workstream_id: 'create_bookmark', status: 'failed' }),
            ]);
        });

        const latestMessageInputProps = mocks.messageInputProps.mock.lastCall?.[0] as {
            activeTaskCount?: number;
            activeWorkstreams?: Array<{ workstream_id: string; status: string }>;
        };
        expect(latestMessageInputProps.activeTaskCount).toBe(0);
        expect(latestMessageInputProps.activeWorkstreams).toEqual([]);
    });

    it('does not let stale active workstream queries override terminal message-derived state', async () => {
        mocks.getActiveWorkstreams.mockResolvedValue({
            running: [
                {
                    launch_id: 'launch-create-bookmark',
                    workstream_id: 'create_bookmark',
                    interaction: 'sys:BrowserAgent',
                    started_at: Date.now() - 5000,
                    elapsed_ms: 5000,
                    deadline_ms: 30000,
                    status: 'running',
                },
            ],
        });
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'main request'),
                launched('research'),
                {
                    ...createMessage(AgentMessageType.UPDATE, 'Provisioning browser sandbox for "Create Bookmark"...'),
                    workstream_id: 'create_bookmark',
                    details: {
                        event_class: 'activity',
                        workstream_id: 'create_bookmark',
                    },
                },
                {
                    ...createMessage(
                        AgentMessageType.ERROR,
                        'Failed to provision browser sandbox: Request failed with status code 502',
                    ),
                    workstream_id: 'create_bookmark',
                    details: {
                        event_class: 'activity',
                        workstream_id: 'create_bookmark',
                    },
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({
            hideMessageInput: false,
            hideWorkstreamTabs: false,
            showRightPanel: true,
        });

        await waitFor(() => {
            const latestRightPanelProps = mocks.rightPanelProps.mock.lastCall?.[0] as {
                activeWorkstreams?: Array<{ workstream_id: string; status: string; interaction?: string }>;
            };
            expect(latestRightPanelProps.activeWorkstreams).toEqual([
                expect.objectContaining({ workstream_id: 'research', status: 'running' }),
                expect.objectContaining({
                    workstream_id: 'create_bookmark',
                    status: 'failed',
                    interaction: 'sys:BrowserAgent',
                }),
            ]);
        });

        const latestMessageInputProps = mocks.messageInputProps.mock.lastCall?.[0] as {
            activeTaskCount?: number;
            activeWorkstreams?: Array<{ workstream_id: string; status: string }>;
        };
        expect(latestMessageInputProps.activeWorkstreams).toEqual([
            expect.objectContaining({ workstream_id: 'research', status: 'running' }),
        ]);
    });

    it('uses the live workstream query to enrich message-derived running workstreams', async () => {
        mocks.getActiveWorkstreams.mockResolvedValue({
            running: [
                {
                    launch_id: 'launch-alpha',
                    workstream_id: 'alpha',
                    interaction: 'sys:AlphaAgent',
                    started_at: Date.now() - 5000,
                    elapsed_ms: 5000,
                    deadline_ms: 30000,
                    status: 'running',
                    latest_progress: {
                        launch_id: 'launch-alpha',
                        workstream_id: 'alpha',
                        phase: 'executing_tool',
                        updated_at: Date.now(),
                    },
                    child_workflow_id: 'child-alpha',
                    child_workflow_run_id: 'child-run-alpha',
                },
            ],
        });
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'main request'),
                {
                    ...createMessage(AgentMessageType.UPDATE, 'Workstream "alpha" launched'),
                    workstream_id: 'alpha',
                    details: {
                        workstream_event: 'launched',
                        workstream_id: 'alpha',
                        launch_id: 'launch-alpha',
                    },
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({
            hideMessageInput: false,
            hideWorkstreamTabs: false,
            showRightPanel: true,
        });

        await waitFor(() => {
            const latestRightPanelProps = mocks.rightPanelProps.mock.lastCall?.[0] as {
                activeWorkstreams?: Array<{
                    workstream_id: string;
                    status: string;
                    elapsed_ms?: number;
                    phase?: string;
                    child_workflow_run_id?: string;
                }>;
            };
            expect(latestRightPanelProps.activeWorkstreams).toEqual([
                expect.objectContaining({
                    workstream_id: 'alpha',
                    status: 'running',
                    elapsed_ms: 5000,
                    phase: 'executing_tool',
                    child_workflow_run_id: 'child-run-alpha',
                }),
            ]);
        });
    });

    it('keeps launched workstreams active when their child transcript emits JSON results', async () => {
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'main request'),
                {
                    ...createMessage(
                        AgentMessageType.UPDATE,
                        'Workstream "ImageGeneratorAgent-16b7f73a-8e8e-40b7-b891-cb47a78c38c6" launched',
                    ),
                    workstream_id: 'ImageGeneratorAgent-16b7f73a-8e8e-40b7-b891-cb47a78c38c6',
                    details: {
                        workstream_event: 'launched',
                        workstream_id: 'ImageGeneratorAgent-16b7f73a-8e8e-40b7-b891-cb47a78c38c6',
                        launch_id: 'launch-image',
                        interaction: 'ImageGeneratorAgent',
                    },
                },
                {
                    ...createMessage(
                        AgentMessageType.COMPLETE,
                        '{\n  "generated_images": ["store:65dbb885-d76f-431a-a01e-0511d70730a5"]\n}',
                    ),
                    workstream_id: 'ImageGeneratorAgent-16b7f73a-8e8e-40b7-b891-cb47a78c38c6',
                    details: {
                        event_class: 'user_content',
                        streamed: true,
                    },
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({
            hideMessageInput: false,
            hideWorkstreamTabs: false,
            showRightPanel: true,
        });

        await waitFor(() => {
            expect(mocks.rightPanelProps).toHaveBeenCalled();
        });

        const latestMessageInputProps = mocks.messageInputProps.mock.lastCall?.[0] as {
            activeTaskCount?: number;
            activeWorkstreams?: Array<{ workstream_id: string; status: string; interaction?: string }>;
        };

        expect(latestMessageInputProps.activeTaskCount).toBe(1);
        expect(latestMessageInputProps.activeWorkstreams).toEqual([
            expect.objectContaining({
                workstream_id: 'ImageGeneratorAgent-16b7f73a-8e8e-40b7-b891-cb47a78c38c6',
                interaction: 'ImageGeneratorAgent',
                status: 'running',
            }),
        ]);
    });

    it('shows a bottom request overlay for pending ask input even when normal input is hidden', async () => {
        mockStreamState({
            messages: [
                {
                    ...createMessage(AgentMessageType.REQUEST_INPUT, 'What is your favorite color?'),
                    details: {
                        ux: {
                            options: [
                                { id: 'red', label: 'Red' },
                                { id: 'blue', label: 'Blue' },
                            ],
                        },
                    },
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation();

        expect(screen.queryByRole('button', { name: 'composer send' })).toBeNull();
        expect(screen.getByText('What is your favorite color?')).not.toBeNull();
        expect(screen.getByRole('button', { name: /Blue/ })).not.toBeNull();
        expect(mocks.allMessagesMixedProps.mock.lastCall?.[0]).toEqual(
            expect.objectContaining({ renderRequestInputControls: false }),
        );

        fireEvent.click(screen.getByRole('button', { name: /Blue/ }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledTimes(1);
        });
        expect(mocks.sendSignal).toHaveBeenCalledWith(
            'agent-run-1',
            'UserInput',
            expect.objectContaining({
                message: 'blue',
                client_message_id: expect.any(String),
                metadata: expect.objectContaining({
                    id: expect.any(String),
                    _messageId: expect.any(String),
                }),
            }),
        );
    });

    it('restores the composer draft after an option response without sending it as part of that response', async () => {
        const requestMessage = {
            ...createMessage(AgentMessageType.REQUEST_INPUT, 'What is your favorite color?'),
            details: {
                request_id: 'ask-user-1',
                ux: {
                    options: [
                        { id: 'red', label: 'Red' },
                        { id: 'blue', label: 'Blue' },
                    ],
                },
            },
        };
        mockStreamState({ messages: [], isCompleted: false, agentRunStatus: 'RUNNING' });

        const view = renderConversation({ hideMessageInput: false });
        fireEvent.change(screen.getByRole('textbox', { name: 'composer draft' }), {
            target: { value: 'My pending message' },
        });

        mockStreamState({ messages: [requestMessage], isCompleted: false, agentRunStatus: 'RUNNING' });
        view.rerender(
            <ModernAgentConversation
                agentRunId="agent-run-1"
                title="Agent"
                hideHeader
                hideMessageInput={false}
                showRightPanel={false}
            />,
        );

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Blue' }));
            await Promise.resolve();
        });
        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledWith(
                'agent-run-1',
                'UserInput',
                expect.objectContaining({ message: 'blue' }),
            );
        });

        mockStreamState({
            messages: [
                requestMessage,
                {
                    ...createMessage(AgentMessageType.QUESTION, 'blue'),
                    details: { request_input_response: { request_id: 'ask-user-1' } },
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });
        view.rerender(
            <ModernAgentConversation
                agentRunId="agent-run-1"
                title="Agent"
                hideHeader
                hideMessageInput={false}
                showRightPanel={false}
            />,
        );

        expect((screen.getByRole('textbox', { name: 'composer draft' }) as HTMLTextAreaElement).value).toBe(
            'My pending message',
        );
        expect(mocks.sendSignal).not.toHaveBeenCalledWith(
            'agent-run-1',
            'UserInput',
            expect.objectContaining({ message: 'My pending message' }),
        );
    });

    it('does not resurrect an answered request overlay after remounting before the persisted echo arrives', async () => {
        const requestMessage = {
            ...createMessage(AgentMessageType.REQUEST_INPUT, 'What is your favorite color?'),
            details: {
                request_id: 'ask-user-1',
                ux: {
                    options: [
                        { id: 'red', label: 'Red' },
                        { id: 'blue', label: 'Blue' },
                    ],
                },
            },
        };
        mockStreamState({
            messages: [requestMessage],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        const firstView = renderConversation();
        fireEvent.click(screen.getByRole('button', { name: /Blue/ }));

        await waitFor(() => expect(mocks.sendSignal).toHaveBeenCalledTimes(1));
        expect(mocks.sendSignal).toHaveBeenCalledWith(
            'agent-run-1',
            'UserInput',
            expect.objectContaining({
                metadata: expect.objectContaining({
                    request_input_response: { request_id: 'ask-user-1' },
                }),
            }),
        );

        firstView.unmount();
        renderConversation();

        expect(screen.queryByText('What is your favorite color?')).toBeNull();
        expect(screen.queryByRole('button', { name: /Blue/ })).toBeNull();
        await waitFor(() => expect(screen.getByTestId('agent-status').textContent).toBe('The agent is working'));
    });

    it('restores a request overlay after its response fails to send', async () => {
        mocks.sendSignal.mockRejectedValueOnce(new Error('offline'));
        const requestMessage = {
            ...createMessage(AgentMessageType.REQUEST_INPUT, 'What is your favorite color?'),
            details: {
                request_id: 'ask-user-1',
                ux: {
                    options: [
                        { id: 'red', label: 'Red' },
                        { id: 'blue', label: 'Blue' },
                    ],
                },
            },
        };
        mockStreamState({
            messages: [requestMessage],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        const firstView = renderConversation();
        fireEvent.click(screen.getByRole('button', { name: /Blue/ }));

        await waitFor(() => {
            expect(mocks.updateOptimisticMessageStatus).toHaveBeenCalledWith(expect.any(String), 'failed');
        });

        firstView.unmount();
        renderConversation();

        expect(screen.getByText('What is your favorite color?')).not.toBeNull();
        expect(screen.getByRole('button', { name: /Blue/ })).not.toBeNull();
    });

    describe('what was typed in the form of a question', () => {
        const formQuestion = (requestId: string, label: string): AgentMessage => ({
            ...createMessage(AgentMessageType.REQUEST_INPUT, `Question about ${label}`),
            details: {
                request_id: requestId,
                prompt: `Question about ${label}`,
                response_schema: { type: 'object', properties: { value: { type: 'string', title: label } } },
            },
        });
        const answer = (requestId: string, delivery: Record<string, unknown>): AgentMessage => ({
            ...createMessage(AgentMessageType.QUESTION, 'eu'),
            details: { request_input_response: { request_id: requestId }, ...delivery },
        });
        const typed = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value;

        function setup(first: AgentMessage[]) {
            const show = (messages: AgentMessage[]) =>
                mockStreamState({ messages, isCompleted: false, agentRunStatus: 'RUNNING' });
            show(first);
            const view = renderConversation();
            return (messages: AgentMessage[]) => {
                show(messages);
                view.rerender(
                    <ModernAgentConversation
                        agentRunId="agent-run-1"
                        title="Agent"
                        hideHeader
                        hideMessageInput
                        showRightPanel={false}
                    />,
                );
            };
        }

        it('comes back when the answer could not be sent, and is dropped once it was', () => {
            const region = formQuestion('ask-region', 'Region');
            const update = setup([region]);
            fireEvent.change(screen.getByLabelText('Region'), { target: { value: 'eu' } });

            update([region, answer('ask-region', { _optimistic: true, _deliveryStatus: 'sending' })]);
            expect(screen.queryByLabelText('Region')).toBeNull();

            update([region, answer('ask-region', { _optimistic: true, _deliveryStatus: 'failed' })]);
            expect(typed('Region')).toBe('eu');

            update([region, answer('ask-region', {})]);
            update([region]);
            expect(typed('Region')).toBe('');
        });

        it('comes back after a newer question took its place', () => {
            const region = formQuestion('ask-region', 'Region');
            const size = formQuestion('ask-size', 'Size');
            const update = setup([region]);
            fireEvent.change(screen.getByLabelText('Region'), { target: { value: 'eu' } });

            update([region, size]);
            expect(typed('Size')).toBe('');

            update([region, size, answer('ask-size', {})]);
            expect(typed('Region')).toBe('eu');
        });
    });

    it('hides a stale request overlay when a terminal run cannot continue', () => {
        mockStreamState({
            messages: [
                {
                    ...createMessage(AgentMessageType.REQUEST_INPUT, 'What is your favorite color?'),
                    details: {
                        ux: {
                            options: [
                                { id: 'red', label: 'Red' },
                                { id: 'blue', label: 'Blue' },
                            ],
                        },
                    },
                },
            ],
            agentRunStatus: 'COMPLETED',
        });

        renderConversation();

        expect(screen.queryByText('What is your favorite color?')).toBeNull();
        expect(screen.queryByRole('button', { name: /Blue/ })).toBeNull();
    });

    it('lets the messages of an ended run send something only when the run can continue', () => {
        mockStreamState({
            messages: [
                {
                    ...createMessage(AgentMessageType.REQUEST_INPUT, 'Where should it run?'),
                    details: {
                        request_id: 'ask-1',
                        response_schema: { type: 'object', properties: { region: { type: 'string' } } },
                    },
                },
            ],
            agentRunStatus: 'COMPLETED',
        });

        const view = renderConversation();
        expect(mocks.allMessagesMixedProps.mock.lastCall?.[0]).toMatchObject({ onSendMessage: undefined });

        view.unmount();
        renderConversation({ onRestart: vi.fn() });
        expect(mocks.allMessagesMixedProps.mock.lastCall?.[0]).toMatchObject({ onSendMessage: expect.any(Function) });
    });

    it('keeps a pending request overlay when a terminal run can restart', () => {
        mockStreamState({
            messages: [
                {
                    ...createMessage(AgentMessageType.REQUEST_INPUT, 'What is your favorite color?'),
                    details: {
                        ux: {
                            options: [
                                { id: 'red', label: 'Red' },
                                { id: 'blue', label: 'Blue' },
                            ],
                        },
                    },
                },
            ],
            agentRunStatus: 'COMPLETED',
        });

        renderConversation({ onRestart: vi.fn() });

        expect(screen.getByText('What is your favorite color?')).not.toBeNull();
        expect(screen.getByRole('button', { name: /Blue/ })).not.toBeNull();
    });

    it('passes commented approval denial metadata through the request overlay signal', async () => {
        mockStreamState({
            messages: [
                {
                    ...createMessage(AgentMessageType.REQUEST_INPUT, 'Approve Write Artifact: quotes.md?'),
                    details: {
                        tool_approval: {
                            tool_name: 'write_artifact',
                            approval_key: 'write_artifact:name:quotes.md',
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
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation();

        fireEvent.change(screen.getByPlaceholderText('No, and tell the agent what to do differently'), {
            target: { value: 'Do not write a file. Put the summary in chat.' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledTimes(1);
        });
        expect(mocks.sendSignal).toHaveBeenCalledWith(
            'agent-run-1',
            'UserInput',
            expect.objectContaining({
                message: 'Do not write a file. Put the summary in chat.',
                metadata: expect.objectContaining({
                    tool_approval_response: {
                        decision: 'deny_with_feedback',
                        approval_key: 'write_artifact:name:quotes.md',
                    },
                    id: expect.any(String),
                    _messageId: expect.any(String),
                }),
            }),
        );
    });

    describe('when the viewer cannot signal the run', () => {
        function mockPendingToolApproval() {
            mockStreamState({
                messages: [
                    {
                        ...createMessage(AgentMessageType.REQUEST_INPUT, 'Approve Delete Prompt?'),
                        details: {
                            tool_approval: {
                                tool_name: 'delete_prompt',
                                approval_key: 'delete_prompt:id:prompt-1',
                            },
                            ux: {
                                options: [
                                    { id: 'allow_once', label: 'Allow once' },
                                    { id: 'deny', label: 'Deny' },
                                ],
                                free_response: {
                                    placeholder: 'No, and tell the agent what to do differently',
                                    submit_label: 'Submit',
                                },
                            },
                        },
                    },
                ],
                isCompleted: false,
                agentRunStatus: 'RUNNING',
            });
        }

        function renderWithPermissions(permissions: Permission[]) {
            const token = {
                permissions,
                account_permissions: [],
                account_roles: [],
                project_roles: [],
            } as unknown as AuthTokenPayload;
            return renderWithProviders(
                <UserPermissionsContext.Provider value={new UserPermissions(token)}>
                    <ModernAgentConversation
                        agentRunId="agent-run-1"
                        title="Agent"
                        hideHeader
                        hideMessageInput
                        showRightPanel={false}
                    />
                </UserPermissionsContext.Provider>,
            );
        }

        function latestInlineSendHandler() {
            const calls = mocks.allMessagesMixedProps.mock.calls;
            return (calls[calls.length - 1]?.[0] as { onSendMessage?: unknown } | undefined)?.onSendMessage;
        }

        it('shows a pending tool approval without answer controls to a viewer lacking workflow_run', () => {
            mockPendingToolApproval();

            renderWithPermissions([Permission.agent_run_read, Permission.workflow_read]);

            expect(screen.getByText('Approve Delete Prompt?')).not.toBeNull();
            expect(
                screen.getByText('The agent is waiting for a response from someone allowed to act on this run.'),
            ).not.toBeNull();
            expect(screen.queryByRole('button', { name: /Allow once/ })).toBeNull();
            expect(screen.queryByRole('button', { name: /Deny/ })).toBeNull();
            expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
            expect(screen.queryByPlaceholderText('No, and tell the agent what to do differently')).toBeNull();
            expect(latestInlineSendHandler()).toBeUndefined();
            expect(mocks.sendSignal).not.toHaveBeenCalled();
        });

        it('keeps the answer controls for a viewer holding workflow_run', () => {
            mockPendingToolApproval();

            renderWithPermissions([Permission.agent_run_read, Permission.workflow_run]);

            expect(screen.getByRole('button', { name: /Allow once/ })).not.toBeNull();
            expect(screen.getByRole('button', { name: 'Submit' })).not.toBeNull();
            expect(latestInlineSendHandler()).toBeTypeOf('function');
        });
    });

    it('passes approval option metadata through the request overlay signal', async () => {
        mockStreamState({
            messages: [
                {
                    ...createMessage(AgentMessageType.REQUEST_INPUT, 'Approve Write Artifact: quotes.md?'),
                    details: {
                        tool_approval: {
                            tool_name: 'write_artifact',
                            approval_key: 'write_artifact:name:quotes.md',
                        },
                        ux: {
                            options: [
                                { id: 'allow_once', label: 'Allow once' },
                                { id: 'allow_for_run', label: 'Allow this action for this run' },
                                { id: 'deny', label: 'Deny' },
                            ],
                        },
                    },
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation();

        fireEvent.click(screen.getByRole('button', { name: 'Allow this action for this run' }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledTimes(1);
        });
        expect(mocks.sendSignal).toHaveBeenCalledWith(
            'agent-run-1',
            'UserInput',
            expect.objectContaining({
                message: 'allow_for_run',
                metadata: expect.objectContaining({
                    tool_approval_response: {
                        decision: 'allow_for_run',
                        approval_key: 'write_artifact:name:quotes.md',
                    },
                    id: expect.any(String),
                    _messageId: expect.any(String),
                }),
            }),
        );
    });

    it('sends directly without restart while the run is active', async () => {
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ onRestart: vi.fn() });

        fireEvent.click(screen.getByRole('button', { name: 'inline send' }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledTimes(1);
        });

        expect(mocks.restart).not.toHaveBeenCalled();
        expect(mocks.reconnect).not.toHaveBeenCalled();
        expect(mocks.sendSignal).toHaveBeenCalledWith(
            'agent-run-1',
            'UserInput',
            expect.objectContaining({ message: 'follow up' }),
        );
    });

    it('continues a run that ended while shown as running when the send is rejected with 409', async () => {
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
            agentRunStatus: 'RUNNING',
        });
        mocks.sendSignal
            .mockRejectedValueOnce(Object.assign(new Error('This agent run has ended.'), { status: 409 }))
            .mockResolvedValueOnce({});

        renderConversation({ onRestart: vi.fn() });
        mocks.retrieve.mockResolvedValue({ status: 'completed' });

        fireEvent.click(screen.getByRole('button', { name: 'inline send' }));

        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledTimes(2);
        });

        expect(mocks.restart).toHaveBeenCalledWith('agent-run-1');
        expect(mocks.reconnect).toHaveBeenCalledTimes(1);
        expect(mocks.restart.mock.invocationCallOrder[0]).toBeLessThan(mocks.sendSignal.mock.invocationCallOrder[1]);
        await waitFor(() => {
            expect(mocks.updateOptimisticMessageStatus).toHaveBeenCalledWith(expect.any(String), 'received');
        });
        expect(mocks.updateOptimisticMessageStatus).not.toHaveBeenCalledWith(expect.any(String), 'failed');
    });

    it('shows how the run ended instead of continuing it when it failed', async () => {
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
            agentRunStatus: 'RUNNING',
        });
        mocks.sendSignal.mockRejectedValue(Object.assign(new Error('This agent run has ended.'), { status: 409 }));

        renderConversation({ onRestart: vi.fn() });
        mocks.retrieve.mockResolvedValue({ status: 'failed' });

        fireEvent.click(screen.getByRole('button', { name: 'inline send' }));

        await waitFor(() => {
            expect(mocks.updateOptimisticMessageStatus).toHaveBeenCalledWith(expect.any(String), 'failed');
        });
        expect(mocks.restart).not.toHaveBeenCalled();
        expect(mocks.reconnect).toHaveBeenCalledTimes(1);
        expect(mocks.sendSignal).toHaveBeenCalledTimes(1);
    });

    it('does not restart a run that answers 409 while still running', async () => {
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
            agentRunStatus: 'RUNNING',
        });
        mocks.sendSignal.mockRejectedValue(
            Object.assign(new Error('Agent run workflow is not ready yet; retry shortly.'), { status: 409 }),
        );

        renderConversation({ onRestart: vi.fn() });
        mocks.retrieve.mockResolvedValue({ status: 'running' });

        fireEvent.click(screen.getByRole('button', { name: 'inline send' }));

        await waitFor(() => {
            expect(mocks.updateOptimisticMessageStatus).toHaveBeenCalledWith(expect.any(String), 'failed');
        });
        expect(mocks.restart).not.toHaveBeenCalled();
        expect(mocks.reconnect).not.toHaveBeenCalled();
    });

    it('marks a sent message as sending and then received', async () => {
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ onRestart: vi.fn() });

        fireEvent.click(screen.getByRole('button', { name: 'inline send' }));

        const optimisticMessage = mocks.addOptimisticMessage.mock.calls[0]?.[0] as AgentMessage | undefined;
        expect(optimisticMessage).toEqual(
            expect.objectContaining({
                type: AgentMessageType.QUESTION,
                message: 'follow up',
                details: expect.objectContaining({
                    _optimistic: true,
                    _messageId: expect.any(String),
                    _deliveryStatus: 'sending',
                }),
            }),
        );

        await waitFor(() => {
            expect(mocks.updateOptimisticMessageStatus).toHaveBeenCalledWith(
                optimisticMessage?.details?._messageId,
                'received',
            );
        });
    });

    it('marks a failed send without removing the optimistic message', async () => {
        mocks.sendSignal.mockRejectedValueOnce(new Error('signal failed'));
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'still running')],
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ onRestart: vi.fn() });

        fireEvent.click(screen.getByRole('button', { name: 'inline send' }));

        const optimisticMessage = mocks.addOptimisticMessage.mock.calls[0]?.[0] as AgentMessage | undefined;

        await waitFor(() => {
            expect(mocks.updateOptimisticMessageStatus).toHaveBeenCalledWith(
                optimisticMessage?.details?._messageId,
                'failed',
            );
        });
        expect(mocks.removeOptimisticMessages).not.toHaveBeenCalled();
    });

    it('adds an optimistic stop marker and marks it received when Stop is signaled', async () => {
        const stopRef = { current: null } as React.MutableRefObject<(() => void) | null>;
        mockStreamState({
            messages: [createMessage(AgentMessageType.THOUGHT, 'working')],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ stopRef });

        await waitFor(() => {
            expect(stopRef.current).toBeTypeOf('function');
        });

        act(() => {
            stopRef.current?.();
        });

        const optimisticMessage = mocks.addOptimisticMessage.mock.calls[0]?.[0] as AgentMessage | undefined;
        expect(optimisticMessage).toEqual(
            expect.objectContaining({
                type: AgentMessageType.IDLE,
                message: 'Stopped. Waiting for your command...',
                details: expect.objectContaining({
                    _optimistic: true,
                    _messageId: expect.any(String),
                    _deliveryStatus: 'sending',
                    status_reason: 'user_stopped',
                }),
            }),
        );
        await waitFor(() => {
            expect(mocks.sendSignal).toHaveBeenCalledWith(
                'agent-run-1',
                'Stop',
                expect.objectContaining({
                    client_message_id: optimisticMessage?.details?._messageId,
                    metadata: expect.objectContaining({
                        id: optimisticMessage?.details?._messageId,
                        _messageId: optimisticMessage?.details?._messageId,
                    }),
                }),
            );
        });
        expect(mocks.updateOptimisticMessageStatus).toHaveBeenCalledWith(
            optimisticMessage?.details?._messageId,
            'received',
        );
    });

    it('marks an optimistic stop marker failed when Stop signaling fails', async () => {
        const stopRef = { current: null } as React.MutableRefObject<(() => void) | null>;
        mocks.sendSignal.mockRejectedValueOnce(new Error('stop failed'));
        mockStreamState({
            messages: [createMessage(AgentMessageType.THOUGHT, 'working')],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ stopRef });

        await waitFor(() => {
            expect(stopRef.current).toBeTypeOf('function');
        });

        act(() => {
            stopRef.current?.();
        });

        const optimisticMessage = mocks.addOptimisticMessage.mock.calls[0]?.[0] as AgentMessage | undefined;
        await waitFor(() => {
            expect(mocks.updateOptimisticMessageStatus).toHaveBeenCalledWith(
                optimisticMessage?.details?._messageId,
                'failed',
            );
        });
    });

    it('playback controls slice rendered messages and scroll forward without mutating the live stream', async () => {
        const originalScrollIntoView = Element.prototype.scrollIntoView;
        const scrollIntoView = vi.fn();
        Element.prototype.scrollIntoView = scrollIntoView;

        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'first question'),
                createMessage(AgentMessageType.ANSWER, 'first answer'),
                createMessage(AgentMessageType.QUESTION, 'second question'),
                createMessage(AgentMessageType.ANSWER, 'second answer'),
                createMessage(AgentMessageType.COMPLETE, 'done'),
            ],
            streamingMessages: new Map([
                [
                    'stream-1',
                    {
                        text: 'live stream',
                        startTimestamp: Date.now(),
                    },
                ],
            ]),
        });

        try {
            renderConversation({ enablePlayback: true });

            expect(screen.getByTestId('rendered-message-count').textContent).toBe('5');
            expect(screen.getByTestId('rendered-streaming-count').textContent).toBe('1');

            fireEvent.click(screen.getByRole('button', { name: 'Jump to first message' }));

            expect(screen.getByTestId('rendered-message-count').textContent).toBe('1');
            expect(screen.getByTestId('rendered-streaming-count').textContent).toBe('0');
            expect(latestAllMessagesMixedProps()?.isCompleted).toBe(false);
            expect(scrollIntoView).not.toHaveBeenCalled();

            const playbackPositionInput = screen.getByRole('textbox', { name: 'Playback position' });
            fireEvent.change(playbackPositionInput, {
                target: { value: '3' },
            });
            fireEvent.blur(playbackPositionInput, {
                target: { value: '3' },
            });

            expect(screen.getByTestId('rendered-message-count').textContent).toBe('3');
            await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
            scrollIntoView.mockClear();

            fireEvent.click(screen.getByRole('button', { name: 'Previous message' }));

            expect(screen.getByTestId('rendered-message-count').textContent).toBe('2');
            expect(scrollIntoView).not.toHaveBeenCalled();

            fireEvent.click(screen.getByRole('button', { name: 'Jump to latest message' }));

            expect(screen.getByTestId('rendered-message-count').textContent).toBe('5');
            expect(screen.getByTestId('rendered-streaming-count').textContent).toBe('0');
            expect(latestAllMessagesMixedProps()?.isCompleted).toBe(true);
            await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
            scrollIntoView.mockClear();

            fireEvent.click(screen.getByRole('button', { name: 'Jump to live' }));

            expect(screen.getByTestId('rendered-message-count').textContent).toBe('5');
            expect(screen.getByTestId('rendered-streaming-count').textContent).toBe('1');
            await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
        } finally {
            Element.prototype.scrollIntoView = originalScrollIntoView;
        }
    });

    it('scopes playback controls to the active workstream', () => {
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'Compare France and Japan news.'),
                {
                    ...createMessage(AgentMessageType.UPDATE, 'Japan workstream launched.'),
                    timestamp: 2_000,
                    workstream_id: 'japan_news',
                    details: {
                        event_class: 'activity',
                        workstream_event: 'launched',
                        workstream_id: 'japan_news',
                        interaction: 'sys:AdhocTaskAgent',
                    },
                },
                {
                    ...createMessage(AgentMessageType.THOUGHT, 'Japan internal search.'),
                    timestamp: 3_000,
                    workstream_id: 'japan_news',
                },
                {
                    ...createMessage(AgentMessageType.ANSWER, 'Japan internal answer.'),
                    timestamp: 4_000,
                    workstream_id: 'japan_news',
                },
                {
                    ...createMessage(AgentMessageType.UPDATE, 'France workstream launched.'),
                    timestamp: 5_000,
                    workstream_id: 'france_news',
                    details: {
                        event_class: 'activity',
                        workstream_event: 'launched',
                        workstream_id: 'france_news',
                        interaction: 'sys:AdhocTaskAgent',
                    },
                },
                {
                    ...createMessage(AgentMessageType.THOUGHT, 'France internal search.'),
                    timestamp: 6_000,
                    workstream_id: 'france_news',
                },
                createMessage(AgentMessageType.ANSWER, 'Main monitoring update.'),
            ],
        });

        renderConversation({ enablePlayback: true });

        const controls = screen.getByTestId('agent-test-playback-controls');
        expect(controls.getAttribute('data-live-message-count')).toBe('4');
        expect(screen.getByTestId('rendered-message-count').textContent).toBe('4');

        act(() => {
            latestAllMessagesMixedProps()?.onActiveWorkstreamChange?.('japan_news');
        });

        expect(screen.getByTestId('agent-test-playback-controls').getAttribute('data-live-message-count')).toBe('2');
        expect(screen.getByTestId('rendered-message-count').textContent).toBe('2');
        expect(latestAllMessagesMixedProps()?.activeWorkstream).toBe('japan_news');

        fireEvent.click(screen.getByRole('button', { name: 'Jump to first message' }));

        expect(screen.getByTestId('rendered-message-count').textContent).toBe('1');
    });

    it('only enables the synthetic initial request after empty history while no real messages exist', () => {
        mockStreamState({
            messages: [],
            isCompleted: false,
            initialHistoryStatus: 'empty',
            agentRunStatus: 'RUNNING',
        });

        renderConversation({
            initialRequestData: { task: 'What are the news headlines in France today?' },
        });

        expect(latestAllMessagesMixedProps()?.showInitialRequest).toBe(true);
    });

    it('disables the synthetic initial request when real messages arrive after an empty history race', () => {
        mockStreamState({
            messages: [createMessage(AgentMessageType.ANSWER, 'Current French headlines...')],
            isCompleted: true,
            initialHistoryStatus: 'empty',
            agentRunStatus: 'COMPLETED',
        });

        renderConversation({
            initialRequestData: { task: 'What are the news headlines in France today?' },
        });

        expect(latestAllMessagesMixedProps()?.showInitialRequest).toBe(false);
    });

    it('does not enable the synthetic initial request while history is still loading', () => {
        mockStreamState({
            messages: [],
            isCompleted: false,
            initialHistoryStatus: 'loading',
            agentRunStatus: 'RUNNING',
        });

        renderConversation({
            initialRequestData: { task: 'What are the news headlines in France today?' },
        });

        expect(latestAllMessagesMixedProps()?.showInitialRequest).toBe(false);
    });

    it('does not poll live workstreams while initial history is loading', () => {
        mockStreamState({
            messages: [],
            isCompleted: false,
            initialHistoryStatus: 'loading',
            agentRunStatus: 'RUNNING',
        });

        renderConversation();

        expect(mocks.getActiveWorkstreams).not.toHaveBeenCalled();
    });

    /** Renders with fake timers and returns how often the run was asked for its workstreams, now and 30 s later. */
    async function countWorkstreamQueries(messages: AgentMessage[]) {
        vi.useFakeTimers();
        try {
            mockStreamState({ messages, isCompleted: false, agentRunStatus: 'RUNNING' });
            renderConversation();
            await act(async () => {
                await vi.advanceTimersByTimeAsync(0);
            });
            const onLoad = mocks.getActiveWorkstreams.mock.calls.length;
            await act(async () => {
                await vi.advanceTimersByTimeAsync(30_000);
            });
            return { onLoad, after30s: mocks.getActiveWorkstreams.mock.calls.length };
        } finally {
            vi.useRealTimers();
        }
    }

    it('asks the run once on load when it posts how its open workstreams end', async () => {
        const counts = await countWorkstreamQueries([
            createMessage(AgentMessageType.QUESTION, 'main request'),
            launched('research', { reports_end: true }),
        ]);
        expect(counts).toEqual({ onLoad: 1, after30s: 1 });
    });

    it('does not ask the run when its messages leave no workstream open', async () => {
        const counts = await countWorkstreamQueries([
            createMessage(AgentMessageType.QUESTION, 'main request'),
            launched('research'),
            lifecycle('completed', 'research', { status: 'completed' }),
        ]);
        expect(counts).toEqual({ onLoad: 0, after30s: 0 });
    });

    it('keeps polling a run that posts an end late, as before lifecycle events', async () => {
        const counts = await countWorkstreamQueries([
            createMessage(AgentMessageType.QUESTION, 'main request'),
            launched('research'),
        ]);
        expect(counts).toEqual({ onLoad: 1, after30s: 4 });
    });

    it('keeps polling after one query failed', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        mocks.getActiveWorkstreams.mockRejectedValueOnce(new Error('unreachable'));
        const counts = await countWorkstreamQueries([
            createMessage(AgentMessageType.QUESTION, 'main request'),
            launched('research'),
        ]);
        warn.mockRestore();
        expect(counts).toEqual({ onLoad: 1, after30s: 4 });
    });

    it('shows the end the run reports for a workstream whose finish message is missing', async () => {
        mocks.getActiveWorkstreams.mockResolvedValue({
            running: [],
            completed: [
                { launch_id: 'launch-research', workstream_id: 'research', status: 'failed', child_workflow_id: 'c' },
            ],
        });
        await renderPanelStatuses({ messages: [launched('research', { reports_end: true })] });
        await waitFor(() => expect(panelStatuses()).toEqual([['research', 'failed']]));
    });

    it('polls again when an older worker resumes a workstream that an earlier answer ended', async () => {
        const messages = [
            createMessage(AgentMessageType.QUESTION, 'main request'),
            launched('research', { child_workflow_run_id: 'child-run-1' }),
        ];
        mocks.getActiveWorkstreams.mockResolvedValue({
            running: [],
            completed: [{ launch_id: 'launch-research', workstream_id: 'research', status: 'completed' }],
        });
        mockStreamState({ messages, isCompleted: false, agentRunStatus: 'RUNNING' });
        const view = renderConversation({ showRightPanel: true });
        await waitFor(() => expect(panelStatuses()).toEqual([['research', 'completed']]));
        const queries = mocks.getActiveWorkstreams.mock.calls.length;

        mocks.getActiveWorkstreams.mockResolvedValue({ running: [], completed: [] });
        mockStreamState({
            messages: [...messages, launched('research', { child_workflow_run_id: 'child-run-2' })],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });
        view.rerender(<ModernAgentConversation agentRunId="agent-run-1" title="Agent" hideHeader hideMessageInput />);

        await waitFor(() => expect(panelStatuses()).toEqual([['research', 'running']]));
        await waitFor(() => expect(mocks.getActiveWorkstreams.mock.calls.length).toBeGreaterThan(queries));
    });

    it('stops polling live workstreams when the server marks the query unavailable', async () => {
        vi.useFakeTimers();
        mocks.getActiveWorkstreams.mockResolvedValue({ running: [], completed: [], unavailable: true });
        mockStreamState({
            messages: [createMessage(AgentMessageType.QUESTION, 'main request'), launched('research')],
            isCompleted: false,
            initialHistoryStatus: 'has_messages',
            agentRunStatus: 'RUNNING',
        });

        try {
            renderConversation();

            await act(async () => {
                await Promise.resolve();
            });
            const callCountAfterUnavailable = mocks.getActiveWorkstreams.mock.calls.length;
            expect(callCountAfterUnavailable).toBeGreaterThan(0);

            await act(async () => {
                vi.advanceTimersByTime(10_000);
            });
            expect(mocks.getActiveWorkstreams).toHaveBeenCalledTimes(callCountAfterUnavailable);
        } finally {
            vi.useRealTimers();
        }
    });

    it('does not overlap live workstream polls while a previous request is pending', async () => {
        vi.useFakeTimers();
        const resolveQueries: Array<(value: { running: [] }) => void> = [];
        mocks.getActiveWorkstreams.mockImplementation(
            () =>
                new Promise<{ running: [] }>((resolve) => {
                    resolveQueries.push(resolve);
                }),
        );
        mockStreamState({
            messages: [createMessage(AgentMessageType.QUESTION, 'main request'), launched('research')],
            isCompleted: false,
            initialHistoryStatus: 'has_messages',
            agentRunStatus: 'RUNNING',
        });

        try {
            renderConversation();

            const initialCallCount = mocks.getActiveWorkstreams.mock.calls.length;
            expect(initialCallCount).toBeGreaterThan(0);

            await act(async () => {
                vi.advanceTimersByTime(10_000);
            });
            expect(mocks.getActiveWorkstreams).toHaveBeenCalledTimes(initialCallCount);

            await act(async () => {
                for (const resolveQuery of resolveQueries) {
                    resolveQuery({ running: [] });
                }
            });
            await act(async () => {
                vi.advanceTimersByTime(10_000);
            });
            expect(mocks.getActiveWorkstreams.mock.calls.length).toBeGreaterThan(initialCallCount);
        } finally {
            vi.useRealTimers();
        }
    });

    it('hides the composer while viewing rewound playback history', () => {
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'first question'),
                createMessage(AgentMessageType.ANSWER, 'first answer'),
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ enablePlayback: true, hideMessageInput: false });

        expect(screen.getByRole('button', { name: 'composer send' })).not.toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Jump to first message' }));

        expect(screen.queryByRole('button', { name: 'composer send' })).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Jump to live' }));

        expect(screen.getByRole('button', { name: 'composer send' })).not.toBeNull();
    });

    it('shows a disabled MCP request overlay while viewing rewound playback history', async () => {
        mockStreamState({
            messages: [
                {
                    ...createMessage(AgentMessageType.REQUEST_INPUT, 'Connect to Jira to continue.'),
                    timestamp: 1_000,
                    details: {
                        ux: {
                            mcp_connect: {
                                app_install_id: 'app1',
                                collection_id: 'jira',
                                name: 'Jira',
                            },
                        },
                    },
                },
                {
                    ...createMessage(AgentMessageType.QUESTION, "I've connected to Jira."),
                    timestamp: 2_000,
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ enablePlayback: true, hideMessageInput: false });

        expect(screen.getByRole('button', { name: 'composer send' })).not.toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Jump to first message' }));

        await waitFor(() => {
            expect(screen.getByText('Connect to Jira to continue.')).not.toBeNull();
        });
        expect(screen.queryByRole('button', { name: 'composer send' })).toBeNull();
        expect((screen.getByRole('button', { name: /connect/i }) as HTMLButtonElement).disabled).toBe(true);
        expect((screen.getByRole('button', { name: /decline/i }) as HTMLButtonElement).disabled).toBe(true);
        expect(mocks.allMessagesMixedProps.mock.lastCall?.[0]).toEqual(
            expect.objectContaining({ renderRequestInputControls: false }),
        );
    });

    it('shows active workstreams for the rewound playback cursor', () => {
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'Compare France and Japan news.'),
                {
                    ...createMessage(AgentMessageType.UPDATE, 'Japan workstream launched.'),
                    timestamp: 2_000,
                    workstream_id: 'japan_news',
                    details: {
                        event_class: 'activity',
                        workstream_event: 'launched',
                        workstream_id: 'japan_news',
                        interaction: 'sys:AdhocTaskAgent',
                    },
                },
                {
                    ...createMessage(AgentMessageType.THOUGHT, 'Japan internal search.'),
                    timestamp: 3_000,
                    workstream_id: 'japan_news',
                },
                {
                    ...createMessage(AgentMessageType.UPDATE, 'France workstream launched.'),
                    timestamp: 4_000,
                    workstream_id: 'france_news',
                    details: {
                        event_class: 'activity',
                        workstream_event: 'launched',
                        workstream_id: 'france_news',
                        interaction: 'sys:AdhocTaskAgent',
                    },
                },
            ],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ enablePlayback: true, hideMessageInput: false });

        expect(document.querySelector('[data-agent-active-workstreams]')).toBeNull();

        const playbackPositionInput = screen.getByRole('textbox', { name: 'Playback position' });
        fireEvent.change(playbackPositionInput, {
            target: { value: '2' },
        });
        fireEvent.blur(playbackPositionInput, {
            target: { value: '2' },
        });

        expect(document.querySelector('[data-agent-active-workstreams]')).not.toBeNull();
        expect(screen.getByText('Japan News')).not.toBeNull();
        expect(screen.queryByRole('button', { name: 'composer send' })).toBeNull();
    });

    it('exposes a local header toggle for playback controls', () => {
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'first question'),
                createMessage(AgentMessageType.ANSWER, 'first answer'),
            ],
        });

        renderConversation({ hideHeader: false, showPlaybackToggle: true });

        const calls = mocks.headerProps.mock.calls;
        const headerProps = calls[calls.length - 1][0] as {
            showPlaybackButton?: boolean;
            isPlaybackEnabled?: boolean;
            onTogglePlayback?: () => void;
        };

        expect(headerProps.showPlaybackButton).toBe(true);
        expect(headerProps.isPlaybackEnabled).toBe(false);
        expect(screen.queryByTestId('agent-test-playback-controls')).toBeNull();

        act(() => {
            headerProps.onTogglePlayback?.();
        });

        expect(screen.getByTestId('agent-test-playback-controls')).toBeTruthy();
        expect(mocks.headerProps).toHaveBeenLastCalledWith(
            expect.objectContaining({
                isPlaybackEnabled: true,
            }),
        );
    });

    it('hides the debug button when the playback toggle is disabled', () => {
        mockStreamState({
            messages: [
                createMessage(AgentMessageType.QUESTION, 'first question'),
                createMessage(AgentMessageType.ANSWER, 'first answer'),
            ],
        });

        renderConversation({ hideHeader: false, showPlaybackToggle: false });

        expect(mocks.headerProps).toHaveBeenLastCalledWith(
            expect.objectContaining({
                showPlaybackButton: false,
            }),
        );
    });

    it('filters transcript messages as conversation history updates', () => {
        const question = createMessage(AgentMessageType.QUESTION, 'Summarize the launch plan.');
        const internalUpdate = createMessage(AgentMessageType.UPDATE, 'Inspecting internal records.');
        const answer = createMessage(AgentMessageType.ANSWER, 'The launch plan is ready.');
        const messageFilter = (message: AgentMessage) => message.type !== AgentMessageType.UPDATE;

        mockStreamState({ messages: [question, internalUpdate] });
        const view = renderConversation({ messageFilter });

        expect(latestAllMessagesMixedProps()?.messages).toEqual([question]);
        expect(latestAllMessagesMixedProps()?.workstreamSourceMessages).toEqual([question]);

        mockStreamState({ messages: [question, internalUpdate, answer] });
        view.rerender(
            <ModernAgentConversation
                agentRunId="agent-run-1"
                title="Agent"
                hideHeader
                hideMessageInput
                showRightPanel={false}
                messageFilter={messageFilter}
            />,
        );

        expect(latestAllMessagesMixedProps()?.messages).toEqual([question, answer]);
        expect(latestAllMessagesMixedProps()?.workstreamSourceMessages).toEqual([question, answer]);
        expect(document.querySelector('[data-agent-live-message-count="3"]')).not.toBeNull();
        expect(document.querySelector('[data-agent-rendered-message-count="2"]')).not.toBeNull();
    });

    it('keeps pending request input actionable when its transcript row is filtered out', () => {
        const requestMessage = {
            ...createMessage(AgentMessageType.REQUEST_INPUT, 'Choose a deployment region.'),
            details: {
                ux: {
                    options: [
                        { id: 'us', label: 'United States' },
                        { id: 'eu', label: 'Europe' },
                    ],
                },
            },
        };
        mockStreamState({
            messages: [requestMessage],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ messageFilter: () => false });

        expect(latestAllMessagesMixedProps()?.messages).toEqual([]);
        expect(screen.getByText('Choose a deployment region.')).not.toBeNull();
        expect(screen.getByRole('button', { name: /Europe/ })).not.toBeNull();
    });

    it('keeps the replay fixture export action available while messages are empty', () => {
        mockStreamState({
            messages: [],
            isCompleted: false,
            agentRunStatus: 'RUNNING',
        });

        renderConversation({ hideHeader: false });

        expect(mocks.headerProps).toHaveBeenCalledWith(
            expect.objectContaining({
                onExportFixture: expect.any(Function),
            }),
        );
    });
});
