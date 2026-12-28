import { act, renderHook, waitFor } from '@testing-library/react';
import type { AgentRunStreamMessageInfo, AgentRunStreamMessagesOptions, VertesiaClient } from '@vertesia/client';
import { type AgentMessage, AgentMessageType, FileProcessingStatus } from '@vertesia/common';
import { Env } from '@vertesia/ui/env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgentStream } from './useAgentStream';

type StreamCallback = (
    message: AgentMessage,
    exitFn?: (payload: unknown) => void,
    info?: AgentRunStreamMessageInfo,
) => void;

/** How the SDK tags a message of the history a stream starts with, and of the history a continuation reads. */
const HISTORY: AgentRunStreamMessageInfo = { source: 'history' };
const RECOVERED: AgentRunStreamMessageInfo = { source: 'recovered' };

type StreamMessagesMock = ReturnType<
    typeof vi.fn<
        (
            id: string,
            onMessage?: StreamCallback,
            since?: number,
            signal?: AbortSignal,
            options?: AgentRunStreamMessagesOptions,
        ) => Promise<unknown>
    >
>;

function createMessage(type: AgentMessageType, timestamp: number, message: string): AgentMessage {
    return {
        timestamp,
        workflow_run_id: 'run-1',
        type,
        message,
        workstream_id: 'main',
    };
}

function createClient(streamMessages: StreamMessagesMock): VertesiaClient {
    return {
        agents: {
            getInternals: vi.fn().mockResolvedValue({
                status: 'RUNNING',
                first_workflow_run_id: 'workflow-run-1',
            }),
            streamMessages,
        },
    } as unknown as VertesiaClient;
}

describe('useAgentStream', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('keeps the stream subscribed while an interactive conversation is idle', async () => {
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(() => new Promise(() => {}));
        const client = createClient(streamMessages);

        renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => expect(streamMessages).toHaveBeenCalled());
        expect(streamMessages.mock.calls[0][4]).toMatchObject({ closeOnIdle: false });
    });

    it('does not warn when agent internals briefly return 404 during startup', async () => {
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(() => new Promise(() => {}));
        const client = createClient(streamMessages);
        vi.mocked(client.agents.getInternals).mockRejectedValue({ status: 404 });
        const warn = vi.spyOn(Env.logger, 'warn');
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

        renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => expect(client.agents.getInternals).toHaveBeenCalled());
        await act(async () => undefined);
        expect(warn).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
    });

    it('warns once when the auxiliary agent status check fails unexpectedly', async () => {
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(() => new Promise(() => {}));
        const client = createClient(streamMessages);
        vi.mocked(client.agents.getInternals).mockRejectedValue({ status: 503 });
        const warn = vi.spyOn(Env.logger, 'warn');

        renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => expect(warn).toHaveBeenCalledOnce());
        expect(warn).toHaveBeenCalledWith(
            'Failed to check agent run status; continuing with the message stream',
            expect.objectContaining({
                vertesia: expect.objectContaining({ agent_run_id: 'agent-run-1', status: 503 }),
            }),
        );
    });

    it('marks initial history as empty when the history fetch returns no messages', async () => {
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, _onMessage, _since, _signal, options) => {
            options?.onHistoryLoaded?.([]);
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(result.current.initialHistoryStatus).toBe('empty');
        });
    });

    it('marks initial history as present when the history fetch returns messages', async () => {
        const historicalMessage = createMessage(AgentMessageType.ANSWER, 1_000, 'from history');
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, onMessage, _since, _signal, options) => {
            options?.onHistoryLoaded?.([historicalMessage]);
            onMessage?.(historicalMessage, undefined, HISTORY);
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(result.current.initialHistoryStatus).toBe('has_messages');
            expect(result.current.messages.map((message) => message.message)).toEqual(['from history']);
        });
    });

    it('seeds messages from loaded history even if the stream callback does not replay them', async () => {
        const historicalMessages = [
            createMessage(AgentMessageType.QUESTION, 1_000, 'question from history'),
            createMessage(AgentMessageType.THOUGHT, 1_100, 'thinking from history'),
            createMessage(AgentMessageType.ANSWER, 1_200, 'answer from history'),
            createMessage(AgentMessageType.IDLE, 1_300, 'Waiting for your command...'),
        ];
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, _onMessage, _since, _signal, options) => {
            options?.onHistoryLoaded?.(historicalMessages);
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(result.current.initialHistoryStatus).toBe('has_messages');
            expect(result.current.messages.map((message) => message.message)).toEqual([
                'question from history',
                'thinking from history',
                'answer from history',
                'Waiting for your command...',
            ]);
        });
    });

    it('retains structured update events even when their display message is empty', async () => {
        const structuredUpdate: AgentMessage = {
            ...createMessage(AgentMessageType.UPDATE, 1_000, ''),
            details: { event_class: 'document_updated', document_id: 'document-1' },
        };
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, _onMessage, _since, _signal, options) => {
            options?.onHistoryLoaded?.([structuredUpdate]);
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(result.current.messages).toEqual([structuredUpdate]);
        });
    });

    it('retains resource-bearing lifecycle messages loaded from history even when their text is empty', async () => {
        const resourceMessage: AgentMessage = {
            ...createMessage(AgentMessageType.THOUGHT, 1_000, ''),
            details: {
                event_class: 'activity',
                tool: 'create_document',
                tool_event: 'completed',
                resources: [{ type: 'document', id: 'doc-1', label: 'Doc One', action: 'created' }],
            },
        };
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, _onMessage, _since, _signal, options) => {
            options?.onHistoryLoaded?.([resourceMessage]);
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(result.current.messages).toEqual([resourceMessage]);
        });
    });

    it('retains resource-bearing lifecycle messages received from the live stream', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (id: string, onMessage?: StreamCallback, since?: number, signal?: AbortSignal) => Promise<unknown>
        >(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);
        const resourceMessage: AgentMessage = {
            ...createMessage(AgentMessageType.THOUGHT, 1_000, ''),
            details: {
                event_class: 'activity',
                tool: 'create_interaction',
                tool_event: 'completed',
                resources: [{ type: 'interaction', id: 'interaction-1', label: 'Daily News Agent', action: 'created' }],
            },
        };

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });

        act(() => {
            onStreamMessage?.(resourceMessage);
        });

        await waitFor(() => {
            expect(result.current.messages).toEqual([resourceMessage]);
        });
    });

    it.each(['history', 'live'] as const)('retains the end of a call whose outcome is unknown (%s)', async (source) => {
        const callEnd = (observation: string, timestamp: number): AgentMessage => ({
            ...createMessage(AgentMessageType.THOUGHT, timestamp, ''),
            details: { event_class: 'activity', tool: 'send_email', tool_status: 'error', observation },
        });
        const unknown = callEnd('tool_outcome_unknown: The send_email call was sent, but no reply came back.', 1_000);
        const messages = [unknown, callEnd('HTTP 422', 2_000)];
        const streamMessages: StreamMessagesMock = vi.fn(async (_id, onMessage, _since, _signal, options) => {
            if (source === 'history') options?.onHistoryLoaded?.(messages);
            else for (const message of messages) onMessage?.(message);
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => expect(result.current.messages).toEqual([unknown]));
    });

    it('continues to discard empty housekeeping messages without resources', async () => {
        const emptyThought = createMessage(AgentMessageType.THOUGHT, 1_000, '');
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, onMessage, _since, _signal, options) => {
            options?.onHistoryLoaded?.([emptyThought]);
            onMessage?.(emptyThought);
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(result.current.initialHistoryStatus).toBe('has_messages');
        });
        expect(result.current.messages).toEqual([]);
    });

    it('forwards delivered stream messages without reconnecting when the callback changes', async () => {
        let deliver: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, onMessage, _since, _signal, options) => {
            deliver = onMessage;
            options?.onHistoryLoaded?.([]);
            return null;
        });
        const client = createClient(streamMessages);
        const firstCallback = vi.fn();
        const secondCallback = vi.fn();
        const { rerender } = renderHook(
            ({ onMessage }: { onMessage: (message: AgentMessage) => void }) =>
                useAgentStream(client, 'agent-run-1', onMessage),
            { initialProps: { onMessage: firstCallback } },
        );

        await waitFor(() => expect(deliver).toBeDefined());
        act(() => deliver?.(createMessage(AgentMessageType.UPDATE, 1_000, 'first update')));
        expect(firstCallback).toHaveBeenCalledTimes(1);

        rerender({ onMessage: secondCallback });
        act(() => deliver?.(createMessage(AgentMessageType.UPDATE, 1_100, 'second update')));

        expect(firstCallback).toHaveBeenCalledTimes(1);
        expect(secondCallback).toHaveBeenCalledTimes(1);
        expect(streamMessages).toHaveBeenCalledTimes(1);
    });

    it('does not forward replayed history deliveries to onMessage', async () => {
        let deliver: ((message: AgentMessage) => void) | undefined;
        const historical = createMessage(AgentMessageType.UPDATE, 1_000, 'historical update');
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, onMessage, _since, _signal, options) => {
            deliver = onMessage;
            const older = createMessage(AgentMessageType.UPDATE, 900, 'older replay');
            options?.onHistoryLoaded?.([historical, older]);
            // Mirror completed-run behavior where archived events can be replayed
            // immediately, before React has rendered the history state update.
            onMessage?.(historical, undefined, HISTORY);
            onMessage?.(older, undefined, HISTORY);
            return null;
        });
        const client = createClient(streamMessages);
        const onMessage = vi.fn();
        renderHook(() => useAgentStream(client, 'agent-run-1', onMessage));

        await waitFor(() => expect(deliver).toBeDefined());
        expect(onMessage).not.toHaveBeenCalled();

        act(() => deliver?.(createMessage(AgentMessageType.UPDATE, 1_100, 'live update')));
        expect(onMessage).toHaveBeenCalledTimes(1);
    });

    it('keeps two stored messages of the same millisecond', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const forwarded: string[] = [];
        const streamMessages: StreamMessagesMock = vi.fn(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() =>
            useAgentStream(client, 'agent-run-1', (message) => forwarded.push(message.message)),
        );

        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });

        const first = { ...createMessage(AgentMessageType.UPDATE, 1_000, 'first'), seq: 1 };
        const second = { ...createMessage(AgentMessageType.ANSWER, 1_000, 'second'), seq: 2 };
        act(() => {
            onStreamMessage?.(first);
            onStreamMessage?.(second);
        });

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual(['first', 'second']);
        });
        // The second message shares the first one's timestamp but is new: it reaches onMessage once.
        expect(forwarded).toEqual(['first', 'second']);
    });

    it('keeps distinct messages without a seq that share a timestamp', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages: StreamMessagesMock = vi.fn(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });

        act(() => {
            onStreamMessage?.(createMessage(AgentMessageType.UPDATE, 1_000, 'legacy'));
            onStreamMessage?.(createMessage(AgentMessageType.UPDATE, 1_000, 'legacy again'));
        });

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual(['legacy', 'legacy again']);
        });
    });

    it('forwards a message stored late with an older timestamp as new', async () => {
        let deliver: ((message: AgentMessage) => void) | undefined;
        const streamMessages: StreamMessagesMock = vi.fn(async (_id, onMessage, _since, _signal, options) => {
            deliver = onMessage;
            const historical = createMessage(AgentMessageType.UPDATE, 1_000, 'historical');
            options?.onHistoryLoaded?.([historical]);
            onMessage?.(historical, undefined, HISTORY);
            return null;
        });
        const client = createClient(streamMessages);
        const forwarded: string[] = [];
        renderHook(() => useAgentStream(client, 'agent-run-1', (message) => forwarded.push(message.message)));
        await waitFor(() => expect(deliver).toBeDefined());

        const late = { ...createMessage(AgentMessageType.UPDATE, 1_050, 'late'), seq: 3 };
        act(() => {
            deliver?.({ ...createMessage(AgentMessageType.UPDATE, 1_100, 'live'), seq: 4 });
            deliver?.(late);
        });
        expect(forwarded).toEqual(['live', 'late']);
    });

    it('keeps a message that reuses a seq after the run counter restarted', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages: StreamMessagesMock = vi.fn(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);
        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));
        await waitFor(() => expect(onStreamMessage).toBeDefined());
        act(() => {
            onStreamMessage?.({ ...createMessage(AgentMessageType.ANSWER, 1_000, 'before the wait'), seq: 1 });
            onStreamMessage?.({ ...createMessage(AgentMessageType.ANSWER, 9_000, 'after the wait'), seq: 1 });
        });
        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual([
                'before the wait',
                'after the wait',
            ]);
        });
    });

    it('keeps the newer file snapshot when an older one is delivered late', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages: StreamMessagesMock = vi.fn(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);
        const snapshot = (timestamp: number, seq: number, fileIds: string[]): AgentMessage => ({
            ...createMessage(AgentMessageType.SYSTEM, timestamp, 'files'),
            seq,
            details: {
                system_type: 'file_processing',
                batch_id: 'batch-1',
                files: fileIds.map((id) => ({
                    id,
                    name: `${id}.png`,
                    content_type: 'image/png',
                    size: 1,
                    status: FileProcessingStatus.READY,
                    started_at: timestamp,
                })),
                pending_count: 0,
                ready_count: fileIds.length,
                error_count: 0,
            },
        });

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));
        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });

        act(() => {
            onStreamMessage?.(snapshot(1_200, 7, ['file-1', 'file-2']));
            // Stored late, and read again by the resume overlap: an older timestamp describes an older state.
            onStreamMessage?.(snapshot(1_100, 8, ['file-1']));
        });

        expect([...result.current.serverFileUpdates.keys()]).toEqual(['file-1', 'file-2']);
    });

    it('does not apply replayed file_processing snapshots to server file updates', async () => {
        let deliver: ((message: AgentMessage) => void) | undefined;
        const fileSnapshot = (timestamp: number, id: string): AgentMessage => ({
            timestamp,
            workflow_run_id: 'run-1',
            type: AgentMessageType.SYSTEM,
            message: '',
            workstream_id: 'main',
            details: {
                system_type: 'file_processing',
                batch_id: 'batch-1',
                files: [
                    {
                        id,
                        name: `${id}.pdf`,
                        content_type: 'application/pdf',
                        size: 1,
                        status: FileProcessingStatus.READY,
                        artifact_path: `files/${id}.pdf`,
                        reference: `artifact:files/${id}.pdf`,
                        started_at: timestamp,
                    },
                ],
                pending_count: 0,
                ready_count: 1,
                error_count: 0,
            },
        });
        const historical = fileSnapshot(1_000, 'old-upload');
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, onMessage, _since, _signal, options) => {
            deliver = onMessage;
            options?.onHistoryLoaded?.([historical]);
            // Completed runs replay archived file_processing snapshots through the
            // live callback; applying them would rehydrate every historical upload
            // as a staged composer chip on reopen.
            onMessage?.(historical, undefined, HISTORY);
            return null;
        });
        const client = createClient(streamMessages);
        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1', vi.fn()));

        await waitFor(() => expect(deliver).toBeDefined());
        // History hydrates the latest archived inventory once so an unconsumed staged file
        // survives a reload; the live replay of that same snapshot is ignored, leaving the
        // hydrated entry untouched. Already-delivered files are dropped downstream by
        // useFileProcessing (consumed_at + delivered artifact refs), not by refusing to hydrate.
        expect(result.current.serverFileUpdates.size).toBe(1);
        expect(result.current.serverFileUpdates.has('old-upload')).toBe(true);

        act(() => deliver?.(fileSnapshot(1_100, 'new-upload')));
        expect(result.current.serverFileUpdates.size).toBe(1);
        expect(result.current.serverFileUpdates.has('new-upload')).toBe(true);
    });

    it('marks initial history as errored when the history fetch fails', async () => {
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, _onMessage, _since, _signal, options) => {
            options?.onHistoryError?.(new Error('history failed'));
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(result.current.initialHistoryStatus).toBe('error');
        });
    });

    it('reconnects the same agent run as a continuation of the previous read, without clearing messages', async () => {
        const complete = createMessage(AgentMessageType.COMPLETE, 1_000, 'done');
        const answer = createMessage(AgentMessageType.ANSWER, 1_100, 'continued');
        const streamMessages = vi
            .fn<
                (
                    id: string,
                    onMessage?: StreamCallback,
                    since?: number,
                    signal?: AbortSignal,
                    options?: AgentRunStreamMessagesOptions,
                ) => Promise<unknown>
            >()
            .mockImplementationOnce(async (_id, onMessage) => {
                onMessage?.(complete);
                // A streaming chunk's timestamp is this browser's clock: it must not move the reconnect position.
                onMessage?.({ ...createMessage(AgentMessageType.STREAMING_CHUNK, 9_999, 'chunk') });
                return null;
            })
            .mockImplementationOnce(async (_id, onMessage) => {
                onMessage?.(answer);
                return null;
            });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual(['done']);
        });

        act(() => {
            result.current.reconnect();
        });

        await waitFor(() => {
            expect(streamMessages).toHaveBeenCalledTimes(2);
        });

        expect(streamMessages.mock.calls[0][2]).toBeUndefined();
        // Every read of the run shares one SDK record, so a reconnect keeps the floor where the first read started.
        expect(streamMessages.mock.calls[0][4]?.resume?.delivered).toBe(
            streamMessages.mock.calls[1][4]?.resume?.delivered,
        );
        // No caller floor: the reconnect reads the overlap before the last delivered stored message, with the SDK's
        // record of what it delivered, instead of clamping at that message.
        expect(streamMessages.mock.calls[1][2]).toBeUndefined();
        expect(streamMessages.mock.calls[1][4]?.resume?.delivered).toBeDefined();

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual(['done', 'continued']);
        });
    });

    it('forwards a message a reconnect recovers in the overlap, while the first history stays silent', async () => {
        const first = createMessage(AgentMessageType.ANSWER, 1_000, 'first');
        const recovered = createMessage(AgentMessageType.UPDATE, 990, 'recovered');
        const streamMessages = vi
            .fn<
                (
                    id: string,
                    onMessage?: StreamCallback,
                    since?: number,
                    signal?: AbortSignal,
                    options?: AgentRunStreamMessagesOptions,
                ) => Promise<unknown>
            >()
            .mockImplementationOnce(async (_id, onMessage, _since, _signal, options) => {
                options?.onHistoryLoaded?.([first]);
                onMessage?.(first, undefined, HISTORY);
                return null;
            })
            // The overlap read returns the delivered message and one stored late; the SDK hands over only the new one.
            .mockImplementationOnce(async (_id, onMessage, _since, _signal, options) => {
                options?.onHistoryLoaded?.([recovered]);
                onMessage?.(recovered, undefined, RECOVERED);
                return null;
            });
        const client = createClient(streamMessages);
        const onMessage = vi.fn();

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1', onMessage));

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual(['first']);
        });
        expect(onMessage).not.toHaveBeenCalled();

        act(() => {
            result.current.reconnect();
        });

        await waitFor(() => {
            expect(onMessage.mock.calls.map(([message]) => message.message)).toEqual(['recovered']);
        });
        expect(result.current.messages.map((message) => message.message)).toEqual(['recovered', 'first']);
    });

    it('resets state and fetches full history when the agent run id changes', async () => {
        const firstRunMessage = createMessage(AgentMessageType.ANSWER, 1_000, 'first run');
        const secondRunMessage = {
            ...createMessage(AgentMessageType.ANSWER, 2_000, 'second run'),
            workflow_run_id: 'run-2',
        };
        const streamMessages = vi
            .fn<(id: string, onMessage?: StreamCallback, since?: number, signal?: AbortSignal) => Promise<unknown>>()
            .mockImplementationOnce(async (_id, onMessage) => {
                onMessage?.(firstRunMessage);
                return null;
            })
            .mockImplementationOnce(async (_id, onMessage) => {
                onMessage?.(secondRunMessage);
                return null;
            });
        const client = createClient(streamMessages);

        const { result, rerender } = renderHook(({ agentRunId }) => useAgentStream(client, agentRunId), {
            initialProps: { agentRunId: 'agent-run-1' },
        });

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual(['first run']);
        });

        rerender({ agentRunId: 'agent-run-2' });

        await waitFor(() => {
            expect(streamMessages).toHaveBeenCalledTimes(2);
        });

        expect(streamMessages.mock.calls[1][0]).toBe('agent-run-2');
        expect(streamMessages.mock.calls[1][2]).toBeUndefined();

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual(['second run']);
        });
    });

    it('replaces ack-matched optimistic questions', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (id: string, onMessage?: StreamCallback, since?: number, signal?: AbortSignal) => Promise<unknown>
        >(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });

        act(() => {
            result.current.addOptimisticMessage({
                ...createMessage(AgentMessageType.QUESTION, 1_000, 'optimistic'),
                details: { _optimistic: true, _messageId: 'message-1', _deliveryStatus: 'sending' },
            });
        });

        expect(result.current.messages).toHaveLength(1);

        act(() => {
            onStreamMessage?.({
                ...createMessage(AgentMessageType.QUESTION, 1_100, 'server question'),
                details: { ack: 'message-1' },
            });
        });

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual(['server question']);
            expect(result.current.messages[0]?.details?._deliveryStatus).toBe('consumed');
        });

        const answer = createMessage(AgentMessageType.ANSWER, 1_200, 'answer');
        act(() => {
            onStreamMessage?.(answer);
        });

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual(['server question', 'answer']);
        });
    });

    it('replaces an ack-matched optimistic stop marker when the workflow consumes Stop', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (id: string, onMessage?: StreamCallback, since?: number, signal?: AbortSignal) => Promise<unknown>
        >(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });

        act(() => {
            result.current.addOptimisticMessage({
                ...createMessage(AgentMessageType.IDLE, 1_000, 'Stopped. Waiting for your command...'),
                details: {
                    _optimistic: true,
                    _messageId: 'stop-1',
                    _deliveryStatus: 'received',
                    status_reason: 'user_stopped',
                },
            });
        });

        act(() => {
            onStreamMessage?.({
                ...createMessage(AgentMessageType.IDLE, 1_100, 'Stopped. Waiting for your command...'),
                details: { ack: 'stop-1', status_reason: 'user_stopped' },
            });
        });

        await waitFor(() => {
            expect(result.current.messages).toHaveLength(1);
            expect(result.current.messages[0]?.timestamp).toBe(1_100);
            expect(result.current.messages[0]?.details?._deliveryStatus).toBe('consumed');
        });
    });

    it('keeps non-matching optimistic questions when an acknowledged server question arrives', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (id: string, onMessage?: StreamCallback, since?: number, signal?: AbortSignal) => Promise<unknown>
        >(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });

        act(() => {
            result.current.addOptimisticMessage({
                ...createMessage(AgentMessageType.QUESTION, 1_000, 'first optimistic'),
                details: { _optimistic: true, _messageId: 'message-1', _deliveryStatus: 'sending' },
            });
            result.current.addOptimisticMessage({
                ...createMessage(AgentMessageType.QUESTION, 1_050, 'second optimistic'),
                details: { _optimistic: true, _messageId: 'message-2', _deliveryStatus: 'sending' },
            });
        });

        act(() => {
            onStreamMessage?.({
                ...createMessage(AgentMessageType.QUESTION, 1_100, 'server second question'),
                details: { ack: 'message-2' },
            });
        });

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual([
                'first optimistic',
                'server second question',
            ]);
        });
        expect(result.current.messages[0]?.details?._deliveryStatus).toBe('sending');
        expect(result.current.messages[1]?.details?._deliveryStatus).toBe('consumed');
    });

    it('updates optimistic message delivery status', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (id: string, onMessage?: StreamCallback, since?: number, signal?: AbortSignal) => Promise<unknown>
        >(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });

        act(() => {
            result.current.addOptimisticMessage({
                ...createMessage(AgentMessageType.QUESTION, 1_000, 'optimistic'),
                details: { _optimistic: true, _messageId: 'message-1', _deliveryStatus: 'sending' },
            });
        });

        act(() => {
            result.current.updateOptimisticMessageStatus('message-1', 'received');
        });

        expect(result.current.messages[0]?.details?._deliveryStatus).toBe('received');
    });

    it('uses workflow-run scoped streaming ids so reused activity ids do not collide', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (id: string, onMessage?: StreamCallback, since?: number, signal?: AbortSignal) => Promise<unknown>
        >(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });

        act(() => {
            onStreamMessage?.({
                ...createMessage(AgentMessageType.STREAMING_CHUNK, 1_000, 'first'),
                details: {
                    streaming_id: 'run-a-activity-7',
                    streaming_id_scope: 'workflow_run',
                    activity_id: 'activity-7',
                    is_final: false,
                },
            });
            onStreamMessage?.({
                ...createMessage(AgentMessageType.STREAMING_CHUNK, 1_010, 'second'),
                details: {
                    streaming_id: 'run-b-activity-7',
                    streaming_id_scope: 'workflow_run',
                    activity_id: 'activity-7',
                    is_final: false,
                },
            });
        });

        await waitFor(() => {
            expect([...result.current.streamingMessages.keys()].sort()).toEqual([
                'run-a-activity-7',
                'run-b-activity-7',
            ]);
        });

        act(() => {
            onStreamMessage?.({
                ...createMessage(AgentMessageType.ANSWER, 1_100, 'final first'),
                details: {
                    streaming_id: 'run-a-activity-7',
                    streaming_id_scope: 'workflow_run',
                    activity_id: 'activity-7',
                },
            });
        });

        await waitFor(() => {
            expect([...result.current.streamingMessages.keys()]).toEqual(['run-b-activity-7']);
        });
    });

    it('drops the text of a failed attempt when the server discards its stream', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (id: string, onMessage?: StreamCallback, since?: number, signal?: AbortSignal) => Promise<unknown>
        >(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);
        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));
        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });

        const sendChunk = (text: string, streamingId: string, details = {}) =>
            act(() => {
                onStreamMessage?.({
                    ...createMessage(AgentMessageType.STREAMING_CHUNK, 1_000, text),
                    details: {
                        streaming_id: streamingId,
                        streaming_id_scope: 'workflow_run',
                        activity_id: 'activity-7',
                        is_final: false,
                        ...details,
                    },
                });
            });

        sendChunk('partial', 'attempt-1');
        await waitFor(() => {
            expect(result.current.streamingMessages.get('attempt-1')?.text).toBe('partial');
        });

        sendChunk('', 'attempt-1', { is_final: true, is_discarded: true });
        await waitFor(() => {
            expect(result.current.streamingMessages.size).toBe(0);
        });

        sendChunk('retry', 'attempt-2');
        await waitFor(() => {
            expect([...result.current.streamingMessages.keys()]).toEqual(['attempt-2']);
        });

        // A chunk discarded before it was ever flushed must not come back with the next flush.
        sendChunk('late', 'attempt-3');
        sendChunk('', 'attempt-3', { is_final: true, is_discarded: true });
        sendChunk(' text', 'attempt-2');
        await waitFor(() => {
            expect(result.current.streamingMessages.get('attempt-2')?.text).toBe('retry text');
        });
        expect([...result.current.streamingMessages.keys()]).toEqual(['attempt-2']);
    });

    describe('typed chunks', () => {
        const STREAM = {
            streaming_id: 'run-a-activity-7',
            streaming_id_scope: 'workflow_run' as const,
            activity_id: 'activity-7',
        };

        async function openStream() {
            let onStreamMessage: StreamCallback | undefined;
            const client = createClient(
                vi.fn(async (_id: string, onMessage?: StreamCallback) => {
                    onStreamMessage = onMessage;
                    return null;
                }),
            );
            const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));
            await waitFor(() => expect(onStreamMessage).toBeDefined());
            const send = (...messages: AgentMessage[]) =>
                act(() => messages.forEach((message) => void onStreamMessage?.(message)));
            const live = () => result.current.streamingMessages.get(STREAM.streaming_id);
            return { result, send, live };
        }

        const chunk = (chunk_index: number, part_type: string, text: string, is_final = false): AgentMessage => ({
            ...createMessage(AgentMessageType.STREAMING_CHUNK, 1_000, text),
            details: { ...STREAM, chunk_index, part_id: part_type, part_type, is_final },
        });

        it('keeps the reasoning of the model out of its text', async () => {
            const { send, live } = await openStream();

            send(chunk(0, 'reasoning', 'Let me '), chunk(1, 'reasoning', 'think\n'));
            await waitFor(() => expect(live()?.reasoning).toBe('Let me think'));
            expect(live()?.text).toBe('');

            send(chunk(2, 'text', 'The '), chunk(3, 'text', 'answer'));
            await waitFor(() => expect(live()?.text).toBe('The answer'));
            expect(live()?.reasoning).toBe('Let me think');
        });

        it('ignores a chunk it already received and the content of an unknown part', async () => {
            const { send, live } = await openStream();

            send(
                chunk(0, 'text', 'one'),
                chunk(0, 'text', 'one'),
                chunk(1, 'tool_input', '{'),
                chunk(2, 'text', ' two'),
            );

            await waitFor(() => expect(live()?.text).toBe('one two'));
        });

        it('keeps the state of a stream that did not change, so its rows do not render again', async () => {
            const { result, send, live } = await openStream();
            send(chunk(0, 'text', 'first'));
            await waitFor(() => expect(live()?.text).toBe('first'));
            const before = live();

            const other = chunk(0, 'text', 'second');
            send({ ...other, details: { ...other.details, streaming_id: 'run-a-activity-8' } });
            await waitFor(() => expect(result.current.streamingMessages.size).toBe(2));

            expect(live()).toBe(before);
        });

        const untyped = (text: string): AgentMessage => ({
            ...createMessage(AgentMessageType.STREAMING_CHUNK, 1_000, text),
            details: { ...STREAM, is_final: true },
        });

        it.each([
            ['of a tool call', [chunk(0, 'reasoning', 'think\n'), chunk(1, 'text', 'The answer', true)], STREAM],
            [
                'of an answer',
                [chunk(0, 'reasoning', 'think\n'), chunk(1, 'text', 'The answer', true)],
                { reasoning_streaming_id: STREAM.streaming_id },
            ],
            [
                'of an answer from a server without part types',
                [untyped('The answer')],
                { reasoning_streaming_id: STREAM.streaming_id },
            ],
        ])('keeps the text after the reasoning %s once the reasoning is stored', async (_turn, chunks, link) => {
            const { result, send, live } = await openStream();
            send(...chunks);
            await waitFor(() => expect(live()?.text).toBe('The answer'));

            send({
                ...createMessage(AgentMessageType.THOUGHT, 2_000, 'think'),
                details: { ...link, display_role: 'reasoning' },
            });

            expect(live()).toMatchObject({ text: 'The answer', startTimestamp: 2_001 });
            expect(live()?.reasoning).toBeUndefined();

            send({ ...createMessage(AgentMessageType.ANSWER, 2_001, 'The answer'), details: STREAM });

            expect(result.current.streamingMessages.size).toBe(0);
            expect(result.current.messages.map((message) => message.message)).toEqual(['think', 'The answer']);
        });
    });

    it('continues the text of a stream after an in-place reconnect', async () => {
        const callbacks: StreamCallback[] = [];
        const client = createClient(
            vi.fn(async (_id: string, onMessage?: StreamCallback) => {
                if (onMessage) callbacks.push(onMessage);
                return null;
            }),
        );
        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));
        const chunk = (text: string): AgentMessage => ({
            ...createMessage(AgentMessageType.STREAMING_CHUNK, 1_000, text),
            details: { streaming_id: 'answer', streaming_id_scope: 'workflow_run', is_final: false },
        });
        await waitFor(() => expect(callbacks).toHaveLength(1));
        act(() => callbacks[0](chunk('Hello')));
        await waitFor(() => expect(result.current.streamingMessages.get('answer')?.text).toBe('Hello'));

        act(() => result.current.reconnect());
        await waitFor(() => expect(callbacks).toHaveLength(2));
        act(() => callbacks[1](chunk(' world')));

        await waitFor(() => expect(result.current.streamingMessages.get('answer')?.text).toBe('Hello world'));
    });

    it('shows a stored chunk of the first history without forwarding it as a new message', async () => {
        const chunk = {
            ...createMessage(AgentMessageType.STREAMING_CHUNK, 1_000, 'from history'),
            seq: 2,
            details: { streaming_id: 'answer', streaming_id_scope: 'workflow_run' as const, is_final: false },
        };
        const onMessage = vi.fn();
        const streamMessages = vi.fn(
            async (
                _id: string,
                onStream?: StreamCallback,
                _since?: number,
                _signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => {
                options?.onHistoryLoaded?.([chunk]);
                onStream?.(chunk, undefined, HISTORY);
                return null;
            },
        );
        const client = createClient(streamMessages);
        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1', onMessage));
        await waitFor(() => {
            expect(result.current.streamingMessages.get('answer')?.text).toBe('from history');
        });
        expect(onMessage).not.toHaveBeenCalled();
    });

    it('keeps legacy activity-id cleanup for streaming chunks without scoped streaming ids', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (id: string, onMessage?: StreamCallback, since?: number, signal?: AbortSignal) => Promise<unknown>
        >(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });

        act(() => {
            onStreamMessage?.({
                ...createMessage(AgentMessageType.STREAMING_CHUNK, 1_000, 'legacy'),
                details: {
                    streaming_id: 'main',
                    activity_id: 'legacy-activity',
                    is_final: false,
                },
            });
        });

        await waitFor(() => {
            expect([...result.current.streamingMessages.keys()]).toEqual(['legacy-activity']);
        });

        act(() => {
            onStreamMessage?.({
                ...createMessage(AgentMessageType.ANSWER, 1_100, 'legacy final'),
                details: {
                    activity_id: 'legacy-activity',
                },
            });
        });

        await waitFor(() => {
            expect(result.current.streamingMessages.size).toBe(0);
        });
    });

    it('replaces file processing status with the latest server snapshot', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (id: string, onMessage?: StreamCallback, since?: number, signal?: AbortSignal) => Promise<unknown>
        >(async (_id, onMessage) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);

        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });

        act(() => {
            onStreamMessage?.({
                ...createMessage(AgentMessageType.SYSTEM, 1_000, 'file ready'),
                details: {
                    system_type: 'file_processing',
                    batch_id: 'batch-1',
                    files: [
                        {
                            id: 'file-1',
                            name: 'wrong.png',
                            content_type: 'image/png',
                            size: 1,
                            status: FileProcessingStatus.READY,
                            started_at: 1_000,
                        },
                    ],
                    pending_count: 0,
                    ready_count: 1,
                    error_count: 0,
                },
            });
        });

        expect(result.current.serverFileUpdates.has('file-1')).toBe(true);

        act(() => {
            onStreamMessage?.({
                ...createMessage(AgentMessageType.SYSTEM, 1_100, 'file removed'),
                details: {
                    system_type: 'file_processing',
                    batch_id: 'batch-1',
                    files: [],
                    pending_count: 0,
                    ready_count: 0,
                    error_count: 0,
                },
            });
        });

        expect(result.current.serverFileUpdates.has('file-1')).toBe(false);
    });

    it('hydrates the latest historical file snapshot once and ignores its live replay', async () => {
        let deliver: ((message: AgentMessage) => void) | undefined;
        const fileSnapshot = (timestamp: number, id: string): AgentMessage => ({
            timestamp,
            workflow_run_id: 'run-1',
            type: AgentMessageType.SYSTEM,
            message: '',
            workstream_id: 'main',
            details: {
                system_type: 'file_processing',
                batch_id: 'batch-1',
                files: [
                    {
                        id,
                        name: `${id}.pdf`,
                        content_type: 'application/pdf',
                        size: 1,
                        status: FileProcessingStatus.READY,
                        artifact_path: `files/${id}.pdf`,
                        reference: `artifact:files/${id}.pdf`,
                        started_at: timestamp,
                    },
                ],
                pending_count: 0,
                ready_count: 1,
                error_count: 0,
            },
        });
        const olderHistorical = fileSnapshot(1_000, 'older-upload');
        const latestHistorical = fileSnapshot(1_100, 'staged-upload');
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, onMessage, _since, _signal, options) => {
            deliver = onMessage;
            options?.onHistoryLoaded?.([olderHistorical, latestHistorical]);
            // Completed runs replay archived file_processing snapshots through the
            // live callback. Replaying the older snapshot must not replace the latest
            // inventory selected from history.
            onMessage?.(olderHistorical, undefined, HISTORY);
            return null;
        });
        const client = createClient(streamMessages);
        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => expect(deliver).toBeDefined());
        expect(result.current.serverFileUpdates.size).toBe(1);
        expect(result.current.serverFileUpdates.has('staged-upload')).toBe(true);

        act(() => deliver?.(fileSnapshot(1_200, 'new-upload')));
        expect(result.current.serverFileUpdates.size).toBe(1);
        expect(result.current.serverFileUpdates.has('new-upload')).toBe(true);
    });

    it('selects the newest historical file snapshot even when history arrives out of order', async () => {
        let deliver: ((message: AgentMessage) => void) | undefined;
        const fileSnapshot = (timestamp: number, id: string): AgentMessage => ({
            timestamp,
            workflow_run_id: 'run-1',
            type: AgentMessageType.SYSTEM,
            message: '',
            workstream_id: 'main',
            details: {
                system_type: 'file_processing',
                batch_id: 'batch-1',
                files: [
                    {
                        id,
                        name: `${id}.pdf`,
                        content_type: 'application/pdf',
                        size: 1,
                        status: FileProcessingStatus.READY,
                        artifact_path: `files/${id}.pdf`,
                        reference: `artifact:files/${id}.pdf`,
                        started_at: timestamp,
                    },
                ],
                pending_count: 0,
                ready_count: 1,
                error_count: 0,
            },
        });
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, onMessage, _since, _signal, options) => {
            deliver = onMessage;
            // retrieveMessages returns GET /updates unsorted, so the newest snapshot is not
            // necessarily last. Selection must be by timestamp, not arrival order.
            options?.onHistoryLoaded?.([fileSnapshot(1_100, 'staged-upload'), fileSnapshot(1_000, 'older-upload')]);
            return null;
        });
        const client = createClient(streamMessages);
        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));

        await waitFor(() => expect(deliver).toBeDefined());
        expect(result.current.serverFileUpdates.size).toBe(1);
        expect(result.current.serverFileUpdates.has('staged-upload')).toBe(true);
    });

    it('suppresses debugChunkFlash state updates when trackChunkFlash is false', async () => {
        let deliver: StreamCallback | undefined;
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: StreamCallback,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(() => new Promise(() => {}));
        streamMessages.mockImplementation((_id, onMessage) => {
            deliver = onMessage;
            return new Promise(() => {});
        });
        const client = createClient(streamMessages);

        const rafCallbacks: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            rafCallbacks.push(cb);
            return rafCallbacks.length;
        });

        let renderCount = 0;
        const { result } = renderHook(() => {
            renderCount += 1;
            return useAgentStream(client, 'agent-run-1', undefined, { trackChunkFlash: false });
        });

        await waitFor(() => expect(deliver).toBeDefined());
        const rendersBeforeChunk = renderCount;

        act(() => {
            deliver?.({
                timestamp: 1_000,
                workflow_run_id: 'run-1',
                type: AgentMessageType.STREAMING_CHUNK,
                message: 'hello',
                workstream_id: 'main',
                details: { streaming_id: 's-1', is_final: false },
            });
            while (rafCallbacks.length > 0) rafCallbacks.shift()?.(performance.now());
        });

        expect(result.current.streamingMessages.get('s-1')?.text).toBe('hello');
        expect(result.current.debugChunkFlash).toBe(false);
        // Only the single streamingMessages state update (no extra debugChunkFlash timeout flip).
        expect(renderCount - rendersBeforeChunk).toBe(1);
    });
});
