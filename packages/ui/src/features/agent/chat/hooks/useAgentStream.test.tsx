import { act, renderHook, waitFor } from '@testing-library/react';
import type { AgentRunStreamMessagesOptions, VertesiaClient } from '@vertesia/client';
import { type AgentMessage, AgentMessageType, FileProcessingStatus } from '@vertesia/common';
import { Env } from '@vertesia/ui/env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgentStream } from './useAgentStream';

type StreamMessagesMock = ReturnType<
    typeof vi.fn<
        (
            id: string,
            onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
                since?: number,
                signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => Promise<unknown>
        >(async (_id, onMessage, _since, _signal, options) => {
            options?.onHistoryLoaded?.([historicalMessage]);
            onMessage?.(historicalMessage);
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
            (
                id: string,
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
                since?: number,
                signal?: AbortSignal,
            ) => Promise<unknown>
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

    it('continues to discard empty housekeeping messages without resources', async () => {
        const emptyThought = createMessage(AgentMessageType.THOUGHT, 1_000, '');
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
            onMessage?.(historical);
            onMessage?.(older);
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

    it('keeps two stored messages of the same millisecond and dedupes a re-delivery by seq', async () => {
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
            onStreamMessage?.(second);
        });

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual(['first', 'second']);
        });
        // The second message shares the first one's timestamp but is new: it reaches onMessage once.
        expect(forwarded).toEqual(['first', 'second']);
    });

    it('keeps distinct messages without a seq that share a timestamp, and drops a true repeat', async () => {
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
            onStreamMessage?.(createMessage(AgentMessageType.UPDATE, 1_000, 'legacy'));
        });

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual(['legacy', 'legacy again']);
        });
    });

    it('forwards a message stored late with an older timestamp once, as new', async () => {
        let deliver: ((message: AgentMessage) => void) | undefined;
        const streamMessages: StreamMessagesMock = vi.fn(async (_id, onMessage, _since, _signal, options) => {
            deliver = onMessage;
            const historical = createMessage(AgentMessageType.UPDATE, 1_000, 'historical');
            options?.onHistoryLoaded?.([historical]);
            onMessage?.(historical);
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
            // The resume overlap reads it again.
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
            onMessage?.(historical);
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
                    onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
                    onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
                    since?: number,
                    signal?: AbortSignal,
                    options?: AgentRunStreamMessagesOptions,
                ) => Promise<unknown>
            >()
            .mockImplementationOnce(async (_id, onMessage, _since, _signal, options) => {
                options?.onHistoryLoaded?.([first]);
                onMessage?.(first);
                return null;
            })
            // The overlap read returns the delivered message and one stored late; the SDK hands over only the new one.
            .mockImplementationOnce(async (_id, onMessage, _since, _signal, options) => {
                options?.onHistoryLoaded?.([recovered, first]);
                onMessage?.(recovered);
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
            .fn<
                (
                    id: string,
                    onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
                    since?: number,
                    signal?: AbortSignal,
                ) => Promise<unknown>
            >()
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

    it('dedupes re-delivered messages by timestamp and replaces ack-matched optimistic questions', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
                since?: number,
                signal?: AbortSignal,
            ) => Promise<unknown>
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
            onStreamMessage?.(answer);
        });

        await waitFor(() => {
            expect(result.current.messages.map((message) => message.message)).toEqual(['server question', 'answer']);
        });
    });

    it('replaces an ack-matched optimistic stop marker when the workflow consumes Stop', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
                since?: number,
                signal?: AbortSignal,
            ) => Promise<unknown>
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
            (
                id: string,
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
                since?: number,
                signal?: AbortSignal,
            ) => Promise<unknown>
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
            (
                id: string,
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
                since?: number,
                signal?: AbortSignal,
            ) => Promise<unknown>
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
            (
                id: string,
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
                since?: number,
                signal?: AbortSignal,
            ) => Promise<unknown>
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
                ...createMessage(AgentMessageType.ANSWER, 1_100, 'final second'),
                details: {
                    streaming_id: 'run-b-activity-7',
                    streaming_id_scope: 'workflow_run',
                    activity_id: 'activity-7',
                },
            });
        });

        await waitFor(() => {
            expect([...result.current.streamingMessages.keys()]).toEqual(['run-a-activity-7']);
        });
    });

    it('does not append a stored chunk a resume reads again to the streamed text', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn(async (_id: string, onMessage?: (message: AgentMessage) => void) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);
        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));
        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });
        const chunk = {
            ...createMessage(AgentMessageType.STREAMING_CHUNK, 1_000, 'once'),
            seq: 5,
            details: { streaming_id: 'answer', streaming_id_scope: 'workflow_run' as const, is_final: false },
        };
        act(() => {
            onStreamMessage?.(chunk);
            onStreamMessage?.({ ...chunk });
        });
        await waitFor(() => {
            expect(result.current.streamingMessages.get('answer')?.text).toBe('once');
        });
    });

    it('shows a stored chunk of the first history once, without forwarding it as a new message', async () => {
        const chunk = {
            ...createMessage(AgentMessageType.STREAMING_CHUNK, 1_000, 'from history'),
            seq: 2,
            details: { streaming_id: 'answer', streaming_id_scope: 'workflow_run' as const, is_final: false },
        };
        const onMessage = vi.fn();
        const streamMessages = vi.fn(
            async (
                _id: string,
                onStream?: (message: AgentMessage) => void,
                _since?: number,
                _signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => {
                options?.onHistoryLoaded?.([chunk]);
                onStream?.(chunk);
                onStream?.({ ...chunk });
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

    it('shows a first-history chunk older than the resume overlap', async () => {
        const chunk = {
            ...createMessage(AgentMessageType.STREAMING_CHUNK, 1_000, 'old chunk'),
            seq: 2,
            details: { streaming_id: 'answer', streaming_id_scope: 'workflow_run' as const, is_final: false },
        };
        const later = { ...createMessage(AgentMessageType.UPDATE, 500_000, 'later'), seq: 3 };
        const streamMessages = vi.fn(
            async (
                _id: string,
                onStream?: (message: AgentMessage) => void,
                _since?: number,
                _signal?: AbortSignal,
                options?: AgentRunStreamMessagesOptions,
            ) => {
                options?.onHistoryLoaded?.([chunk, later]);
                onStream?.(chunk);
                onStream?.(later);
                return null;
            },
        );
        const client = createClient(streamMessages);
        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));
        await waitFor(() => {
            expect(result.current.streamingMessages.get('answer')?.text).toBe('old chunk');
        });
    });

    it('keeps a live chunk whose browser timestamp is behind the server clock', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn(async (_id: string, onMessage?: (message: AgentMessage) => void) => {
            onStreamMessage = onMessage;
            return null;
        });
        const client = createClient(streamMessages);
        const { result } = renderHook(() => useAgentStream(client, 'agent-run-1'));
        await waitFor(() => {
            expect(onStreamMessage).toBeDefined();
        });
        act(() => {
            onStreamMessage?.({ ...createMessage(AgentMessageType.UPDATE, 500_000, 'server'), seq: 1 });
            // Unnumbered, stamped by a browser clock more than the overlap behind the server's.
            onStreamMessage?.({
                ...createMessage(AgentMessageType.STREAMING_CHUNK, 100_000, 'live'),
                details: { streaming_id: 'answer', streaming_id_scope: 'workflow_run' as const, is_final: false },
            });
        });
        await waitFor(() => {
            expect(result.current.streamingMessages.get('answer')?.text).toBe('live');
        });
    });

    it('keeps legacy activity-id cleanup for streaming chunks without scoped streaming ids', async () => {
        let onStreamMessage: ((message: AgentMessage) => void) | undefined;
        const streamMessages = vi.fn<
            (
                id: string,
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
                since?: number,
                signal?: AbortSignal,
            ) => Promise<unknown>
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
            (
                id: string,
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
                since?: number,
                signal?: AbortSignal,
            ) => Promise<unknown>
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
            onMessage?.(olderHistorical);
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
                onMessage?: (message: AgentMessage, exitFn?: (payload: unknown) => void) => void,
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
});
