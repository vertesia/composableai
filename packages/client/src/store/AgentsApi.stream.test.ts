import { type AgentMessage, AgentMessageType, type CompactMessage } from '@vertesia/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VertesiaClient } from '../client.js';

const AGENT_RUN_ID = 'run-1';
const STORE_URL = 'https://store.example.test';

class FakeEventSource {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 2;

    static instances: FakeEventSource[] = [];
    static urls: string[] = [];

    readonly url: string;
    readonly withCredentials = false;
    readyState = FakeEventSource.CONNECTING;
    onopen: ((event: Event) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;

    constructor(url: string) {
        this.url = url;
        FakeEventSource.urls.push(url);
        FakeEventSource.instances.push(this);
    }

    close() {
        this.readyState = FakeEventSource.CLOSED;
    }

    addEventListener() {}
    removeEventListener() {}
    dispatchEvent() {
        return true;
    }

    fail() {
        this.onerror?.(new Event('error'));
    }

    /** Sends a message event; `id` is the SSE id, which the server sets to its resume checkpoint. */
    emit(message: CompactMessage, id = '') {
        this.onmessage?.({ data: JSON.stringify(message), lastEventId: id } as MessageEvent);
    }
}

interface Harness {
    client: VertesiaClient;
    /** `since` query value of every GET /updates call after the initial history fetch. */
    pollSince: number[];
    /** `since` query value of the initial history fetch, or null when it was sent without one. */
    historySince: () => string | null;
    setHistory: (messages: CompactMessage[]) => void;
    setPollResponse: (handler: (since: number) => CompactMessage[]) => void;
    setRunStatus: (status: string) => void;
    issuedTokens: string[];
}

function createHarness(): Harness {
    let history: CompactMessage[] = [];
    let pollResponse: (since: number) => CompactMessage[] = () => [];
    let runStatus = 'running';
    let historyServed = false;
    let historySince: string | null = null;
    const pollSince: number[] = [];
    const issuedTokens: string[] = [];

    const fetchMock = vi.fn(async (input: Request | string) => {
        const url = new URL(typeof input === 'string' ? input : input.url);
        if (url.pathname.endsWith('/updates')) {
            if (!historyServed) {
                historyServed = true;
                historySince = url.searchParams.get('since');
                return Response.json({ messages: history });
            }
            const since = Number(url.searchParams.get('since') ?? 0);
            pollSince.push(since);
            try {
                return Response.json({ messages: pollResponse(since) });
            } catch (err) {
                // A thrown error carrying `status` models an HTTP error response (e.g. 404).
                const status = (err as { status?: unknown }).status;
                if (typeof status === 'number') {
                    return Response.json({ error: (err as Error).message }, { status });
                }
                throw err;
            }
        }
        if (url.pathname.endsWith(`/${AGENT_RUN_ID}`)) {
            return Response.json({ id: AGENT_RUN_ID, status: runStatus });
        }
        return Response.json({ error: 'not found' }, { status: 404 });
    });

    const client = new VertesiaClient({
        serverUrl: 'https://studio.example.test',
        storeUrl: STORE_URL,
        fetch: fetchMock as unknown as typeof fetch,
    });

    // Mimics a refreshing credential provider: every call hands out a newer token.
    client.withAuthCallback(async () => {
        const token = `token-${issuedTokens.length + 1}`;
        issuedTokens.push(token);
        return `Bearer ${token}`;
    });

    return {
        client,
        pollSince,
        historySince: () => historySince,
        issuedTokens,
        setHistory: (messages) => {
            history = messages;
        },
        setPollResponse: (handler) => {
            pollResponse = handler;
        },
        setRunStatus: (status) => {
            runStatus = status;
        },
    };
}

/** Advance fake timers and drain the microtask queue so awaited fetches settle. */
async function settle(ms = 0) {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 20; i++) {
        await Promise.resolve();
    }
}

/** Longer than the capped backoff delay (30s + jitter). */
const BACKOFF_CEILING_MS = 40000;

async function failCurrentConnection() {
    FakeEventSource.instances[FakeEventSource.instances.length - 1].fail();
    await settle(BACKOFF_CEILING_MS);
}

function streamWithSignal(client: VertesiaClient, kind: 'agent' | 'workflow', signal: AbortSignal) {
    return kind === 'agent'
        ? client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, signal)
        : client.workflows.streamMessages('workflow-1', AGENT_RUN_ID, undefined, undefined, signal);
}

describe('AgentsApi.streamMessages reconnection', () => {
    let logs: string[];
    let warnings: string[];

    beforeEach(() => {
        vi.useFakeTimers();
        FakeEventSource.instances = [];
        FakeEventSource.urls = [];
        logs = [];
        warnings = [];
        vi.stubGlobal('EventSource', FakeEventSource);
        vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
            logs.push(args.map(String).join(' '));
        });
        vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
            warnings.push(args.map(String).join(' '));
        });
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('keeps interactive streams open on root IDLE by default', async () => {
        const harness = createHarness();
        const settled = vi.fn();
        const received: AgentMessage[] = [];
        const done = harness.client.agents
            .streamMessages(AGENT_RUN_ID, (message) => received.push(message))
            .then(settled);
        await settle();

        FakeEventSource.instances[0].emit({
            t: AgentMessageType.IDLE,
            m: 'Waiting for your command...',
            w: 'main',
            ts: 1_000,
        });
        await settle();
        expect(settled).not.toHaveBeenCalled();

        FakeEventSource.instances[0].emit({
            t: AgentMessageType.ANSWER,
            m: 'Follow-up response',
            w: 'main',
            ts: 1_500,
        });
        await settle();
        expect(received.map((message) => message.message)).toEqual([
            'Waiting for your command...',
            'Follow-up response',
        ]);

        FakeEventSource.instances[0].emit({
            t: AgentMessageType.COMPLETE,
            m: 'Conversation complete',
            w: 'main',
            ts: 2_000,
        });
        await expect(done).resolves.toBeUndefined();
    });

    it('lets headless followers opt into closing on root IDLE', async () => {
        const harness = createHarness();
        const done = harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, undefined, {
            closeOnIdle: true,
        });
        await settle();

        FakeEventSource.instances[0].emit({
            t: AgentMessageType.IDLE,
            m: 'Waiting for your command...',
            w: 'main',
            ts: 1_000,
        });

        await expect(done).resolves.toBeNull();
    });

    it('resolves a fresh auth token for every reconnection attempt', async () => {
        const harness = createHarness();
        const abort = new AbortController();
        void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        await settle();

        expect(FakeEventSource.instances).toHaveLength(1);
        await failCurrentConnection();
        await failCurrentConnection();
        expect(FakeEventSource.instances).toHaveLength(3);

        const tokens = FakeEventSource.urls.map((url) => new URL(url).searchParams.get('access_token'));
        expect(tokens).toHaveLength(3);
        expect(new Set(tokens).size).toBe(3);
        expect(tokens.every((token) => token?.startsWith('token-'))).toBe(true);

        abort.abort();
        await settle();
    });

    it('never announces an attempt number above the stated maximum', async () => {
        const harness = createHarness();
        const abort = new AbortController();
        void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        await settle();

        // 10 reconnects are allowed; the 11th failure must degrade instead of announcing 11/10.
        for (let i = 0; i < 11; i++) {
            await failCurrentConnection();
        }

        const announced = logs
            .map((line) => /\(attempt (\d+)\/(\d+)\)/.exec(line))
            .filter((match): match is RegExpExecArray => match !== null)
            .map((match) => ({ attempt: Number(match[1]), max: Number(match[2]) }));

        expect(announced).toHaveLength(10);
        expect(announced.map((entry) => entry.attempt)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
        expect(announced.every((entry) => entry.attempt <= entry.max)).toBe(true);
        expect(FakeEventSource.instances).toHaveLength(11);
        expect(warnings.some((line) => line.includes('SSE unavailable after 10 attempts'))).toBe(true);

        abort.abort();
        await settle();
    });

    it('polls GET /updates from the last received timestamp and emits the messages', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 1000 }]);
        harness.setPollResponse((since) =>
            since < 2000 ? [{ t: AgentMessageType.UPDATE, m: 'polled', ts: 2000 }] : [],
        );

        const received: AgentMessage[] = [];
        const abort = new AbortController();
        void harness.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message) => received.push(message),
            undefined,
            abort.signal,
        );
        await settle();

        for (let i = 0; i < 11; i++) {
            await failCurrentConnection();
        }
        await settle(6000);

        // The first poll resumes at the history cursor, later polls at the last polled message.
        expect(harness.pollSince[0]).toBe(1000);
        expect(harness.pollSince[1]).toBe(2000);
        expect(received.map((message) => message.message)).toEqual(['history', 'polled']);
        // Polled messages reach the caller as fully-formed AgentMessages, like the SSE path.
        expect(received[1]).toMatchObject({
            type: AgentMessageType.UPDATE,
            workflow_run_id: AGENT_RUN_ID,
            workstream_id: 'main',
            timestamp: 2000,
        });

        abort.abort();
        await settle();
    });

    it('warns on every polling failure instead of failing silently', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 1000 }]);
        harness.setPollResponse(() => {
            throw new Error('boom');
        });

        const abort = new AbortController();
        void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        await settle();

        for (let i = 0; i < 11; i++) {
            await failCurrentConnection();
        }
        await settle(6000);

        const pollWarnings = warnings.filter((line) => line.includes('GET /updates failed while polling'));
        expect(pollWarnings.length).toBeGreaterThanOrEqual(2);
        expect(pollWarnings[0]).toContain('consecutive failures: 1');
        expect(pollWarnings[1]).toContain('consecutive failures: 2');

        abort.abort();
        await settle();
    });

    it('retries SSE after the polling fallback so an outage is not permanent', async () => {
        const harness = createHarness();
        const abort = new AbortController();
        void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        await settle();

        for (let i = 0; i < 11; i++) {
            await failCurrentConnection();
        }
        const connectionsBeforeRetry = FakeEventSource.instances.length;
        expect(warnings.some((line) => line.includes('SSE retried every 60s'))).toBe(true);

        await settle(61000);

        expect(FakeEventSource.instances.length).toBe(connectionsBeforeRetry + 1);
        expect(logs.some((line) => line.includes('retrying the SSE connection'))).toBe(true);

        abort.abort();
        await settle();
    });

    it('stops the polling fallback when the run no longer exists (404)', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 1000 }]);
        harness.setPollResponse(() => {
            throw Object.assign(new Error('Not Found: Agent run not found'), { status: 404 });
        });

        const abort = new AbortController();
        const done = harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        await settle();

        for (let i = 0; i < 11; i++) {
            await failCurrentConnection();
        }
        await settle(6000);

        await expect(done).resolves.toBeNull();
        expect(warnings.some((line) => line.includes('the run no longer exists (404)'))).toBe(true);
        // A single 404 ends the loop: no retry warning, no further poll after the exit.
        expect(warnings.filter((line) => line.includes('GET /updates failed while polling'))).toEqual([]);
        expect(harness.pollSince).toHaveLength(1);
    });

    it('closes the stream when polling observes a terminal run status', async () => {
        const harness = createHarness();
        const abort = new AbortController();
        const done = harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        await settle();

        for (let i = 0; i < 11; i++) {
            await failCurrentConnection();
        }
        harness.setRunStatus('completed');
        await settle(6000);

        await expect(done).resolves.toBeNull();
    });

    it.each([
        ['agent', 'reconnection', 1],
        ['workflow', 'reconnection', 1],
        ['agent', 'polling', 11],
    ] as const)('cancels the %s stream during %s', async (kind, _phase, failures) => {
        const { client } = createHarness();
        const abort = new AbortController();
        const done = streamWithSignal(client, kind, abort.signal);
        await settle();
        for (let i = 1; i < failures; i++) await failCurrentConnection();
        FakeEventSource.instances[FakeEventSource.instances.length - 1].fail();
        await settle();
        abort.abort();
        await expect(done).resolves.toBeNull();
        expect(vi.getTimerCount()).toBe(0);
        await settle(BACKOFF_CEILING_MS);
        expect(FakeEventSource.instances).toHaveLength(failures);
        expect(FakeEventSource.instances.every((sse) => sse.readyState === FakeEventSource.CLOSED)).toBe(true);
    });

    it.each([
        ['agent', 'resolve'],
        ['agent', 'reject'],
        ['workflow', 'resolve'],
        ['workflow', 'reject'],
    ] as const)('keeps the %s stream closed when pending authentication later %ss', async (kind, outcome) => {
        const harness = createHarness();
        const abort = new AbortController();
        const removeListener = vi.spyOn(abort.signal, 'removeEventListener');
        const done = streamWithSignal(harness.client, kind, abort.signal);
        await settle();

        const credential = Promise.withResolvers<string>();
        const authenticate = vi.fn(() => credential.promise);
        harness.client.withAuthCallback(authenticate);
        await failCurrentConnection();
        expect(authenticate).toHaveBeenCalledTimes(1);
        expect(removeListener).not.toHaveBeenCalled();

        abort.abort();
        await expect(done).resolves.toBeNull();
        expect(removeListener).toHaveBeenCalledExactlyOnceWith('abort', expect.any(Function));

        if (outcome === 'resolve') {
            credential.resolve('Bearer refreshed-token');
        } else {
            credential.reject(new Error('Authentication failed'));
        }
        await settle();
        expect(vi.getTimerCount()).toBe(0);
        await settle(BACKOFF_CEILING_MS);
        expect(authenticate).toHaveBeenCalledTimes(1);
        expect(FakeEventSource.instances).toHaveLength(1);
        expect(FakeEventSource.instances[0].readyState).toBe(FakeEventSource.CLOSED);
    });

    it.each(['SSE', 'authentication'] as const)(
        'cleans up exhausted workflow retries after %s failures',
        async (kind) => {
            const harness = createHarness();
            const abort = new AbortController();
            const removeListener = vi.spyOn(abort.signal, 'removeEventListener');
            const done = streamWithSignal(harness.client, 'workflow', abort.signal);
            const rejected = expect(done).rejects.toThrow(
                kind === 'SSE' ? 'SSE connection failed after 10 reconnection attempts' : 'Authentication failed',
            );
            await settle();

            const authenticate = vi.fn().mockRejectedValue(new Error('Authentication failed'));
            if (kind === 'authentication') harness.client.withAuthCallback(authenticate);
            await failCurrentConnection();
            expect(removeListener).not.toHaveBeenCalled();
            for (let i = 0; i < 10; i++) {
                await (kind === 'SSE' ? failCurrentConnection() : settle(BACKOFF_CEILING_MS));
            }

            await rejected;
            expect(removeListener).toHaveBeenCalledExactlyOnceWith('abort', expect.any(Function));
            expect(vi.getTimerCount()).toBe(0);
            await settle(BACKOFF_CEILING_MS);
            expect(FakeEventSource.instances).toHaveLength(kind === 'SSE' ? 11 : 1);
            expect(FakeEventSource.instances.every((sse) => sse.readyState === FakeEventSource.CLOSED)).toBe(true);
            expect(authenticate).toHaveBeenCalledTimes(kind === 'authentication' ? 10 : 0);
        },
    );

    it('delivers every message in a poll batch with a shared timestamp', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 1000 }]);
        harness.setPollResponse(() => [
            { t: AgentMessageType.UPDATE, m: 'answer', ts: 2000 },
            { t: AgentMessageType.COMPLETE, m: 'complete', w: 'main', ts: 2000 },
        ]);
        const received: string[] = [];
        const done = harness.client.agents.streamMessages(AGENT_RUN_ID, (message) => received.push(message.message));
        await settle();
        for (let i = 0; i < 11; i++) await failCurrentConnection();
        await expect(done).resolves.toBeNull();
        expect(received).toEqual(['history', 'answer', 'complete']);
        expect(vi.getTimerCount()).toBe(0);
    });

    describe('resume by seq', () => {
        const streamQuery = (index: number) => new URL(FakeEventSource.urls[index]).searchParams;

        it('resumes the SSE after its checkpoint and keeps messages stored in the same millisecond', async () => {
            const harness = createHarness();
            harness.setHistory([
                { t: AgentMessageType.UPDATE, m: 'one', ts: 1000, seq: 1 },
                { t: AgentMessageType.UPDATE, m: 'two', ts: 1000, seq: 2 },
            ]);
            const received: string[] = [];
            const abort = new AbortController();
            void harness.client.agents.streamMessages(
                AGENT_RUN_ID,
                (message) => received.push(message.message),
                undefined,
                abort.signal,
            );
            await settle();

            expect(streamQuery(0).get('since_seq')).toBe('2');
            expect(streamQuery(0).get('since')).toBe('1000');

            FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'three', ts: 2000, seq: 3 }, '3');
            // Same millisecond as `three`, but a different message.
            FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'four', ts: 2000, seq: 4 }, '4');
            // A chunk carries no seq and is always delivered.
            FakeEventSource.instances[0].emit({ t: AgentMessageType.STREAMING_CHUNK, m: 'chunk' });
            await failCurrentConnection();

            expect(streamQuery(1).get('since_seq')).toBe('4');
            // A message the server sends again after the reconnect is not delivered twice.
            FakeEventSource.instances[1].emit({ t: AgentMessageType.UPDATE, m: 'four', ts: 2000, seq: 4 });
            FakeEventSource.instances[1].emit({ t: AgentMessageType.UPDATE, m: 'five', ts: 2000, seq: 5 });
            await settle();

            expect(received).toEqual(['one', 'two', 'three', 'four', 'chunk', 'five']);
            abort.abort();
            await settle();
        });

        it('resumes after the server checkpoint, not the highest seq, so a message still on its way arrives', async () => {
            const harness = createHarness();
            harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'eleven', ts: 1000, seq: 11 }]);
            const received: string[] = [];
            const checkpoints: number[] = [];
            const abort = new AbortController();
            void harness.client.agents.streamMessages(
                AGENT_RUN_ID,
                (message) => received.push(message.message),
                undefined,
                abort.signal,
                { onCheckpoint: (seq) => checkpoints.push(seq) },
            );
            await settle();
            expect(streamQuery(0).get('since_seq')).toBe('11');

            // Seq 12 was lost by the server's subscription: 13 arrives first, and the server's checkpoint stays at 11.
            FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'thirteen', ts: 1300, seq: 13 }, '11');
            await failCurrentConnection();

            expect(streamQuery(1).get('since_seq')).toBe('11');
            // The new stream replays 12, and 13 again, which is not delivered twice.
            FakeEventSource.instances[1].emit({ t: AgentMessageType.UPDATE, m: 'twelve', ts: 1200, seq: 12 }, '13');
            FakeEventSource.instances[1].emit({ t: AgentMessageType.UPDATE, m: 'thirteen', ts: 1300, seq: 13 }, '13');
            await settle();

            expect(received).toEqual(['eleven', 'thirteen', 'twelve']);
            expect(checkpoints).toEqual([11, 13]);
            abort.abort();
            await settle();
        });

        it('ignores the random event ids of a server that does not number its messages', async () => {
            const harness = createHarness();
            const checkpoints: number[] = [];
            const abort = new AbortController();
            void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal, {
                onCheckpoint: (seq) => checkpoints.push(seq),
            });
            await settle();

            FakeEventSource.instances[0].emit(
                { t: AgentMessageType.UPDATE, m: 'live', ts: 2000 },
                '7d9c3c1e-3f0a-4c55-9d43-1d7c2f1a6b2e',
            );
            await failCurrentConnection();

            expect(streamQuery(1).has('since_seq')).toBe(false);
            expect(checkpoints).toEqual([]);
            abort.abort();
            await settle();
        });

        it('delivers messages that arrive out of seq order once each', async () => {
            const harness = createHarness();
            const received: string[] = [];
            const abort = new AbortController();
            void harness.client.agents.streamMessages(
                AGENT_RUN_ID,
                (message) => received.push(message.message),
                undefined,
                abort.signal,
            );
            await settle();

            // A replay sorted by timestamp can put a late write with an older timestamp after a higher seq.
            FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'b', ts: 1000, seq: 2 });
            FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'a', ts: 1001, seq: 1 });
            FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'b', ts: 1000, seq: 2 });
            await settle();

            expect(received).toEqual(['b', 'a']);
            abort.abort();
            await settle();
        });

        it('falls back to the timestamp cursor when the server sends no seq', async () => {
            const harness = createHarness();
            harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 1000 }]);
            const received: string[] = [];
            const abort = new AbortController();
            void harness.client.agents.streamMessages(
                AGENT_RUN_ID,
                (message) => received.push(message.message),
                undefined,
                abort.signal,
            );
            await settle();

            expect(streamQuery(0).has('since_seq')).toBe(false);
            expect(streamQuery(0).get('since')).toBe('1000');

            FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'live', ts: 2000 });
            // Without a seq, two messages of the same millisecond are both delivered, as before.
            FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'live', ts: 2000 });
            await failCurrentConnection();

            expect(streamQuery(1).has('since_seq')).toBe(false);
            expect(streamQuery(1).get('since')).toBe('2000');
            expect(received).toEqual(['history', 'live', 'live']);
            abort.abort();
            await settle();
        });

        it('resumes from a caller-supplied sinceSeq without losing a late write or a message of the same millisecond', async () => {
            const harness = createHarness();
            harness.setHistory([
                { t: AgentMessageType.UPDATE, m: 'late write, older timestamp', ts: 90_000, seq: 8 },
                { t: AgentMessageType.UPDATE, m: 'delivered before', ts: 100_000, seq: 7 },
                { t: AgentMessageType.UPDATE, m: 'same millisecond', ts: 100_000, seq: 9 },
                { t: AgentMessageType.UPDATE, m: 'unnumbered, already delivered', ts: 100_000 },
                { t: AgentMessageType.UPDATE, m: 'later', ts: 150_000, seq: 10 },
            ]);
            const received: string[] = [];
            const abort = new AbortController();
            void harness.client.agents.streamMessages(
                AGENT_RUN_ID,
                (message) => received.push(message.message),
                100_000,
                abort.signal,
                { sinceSeq: 7 },
            );
            await settle();

            // GET /updates filters by `ts > since` only: it is read a minute earlier, and seq drops the rest.
            expect(harness.historySince()).toBe('40000');
            expect(received).toEqual(['late write, older timestamp', 'same millisecond', 'later']);
            expect(streamQuery(0).get('since_seq')).toBe('10');
            abort.abort();
            await settle();
        });

        it('polls by seq once messages are numbered', async () => {
            const harness = createHarness();
            harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 100_000, seq: 1 }]);
            harness.setPollResponse(() => [
                { t: AgentMessageType.UPDATE, m: 'late write, older timestamp', ts: 90_000, seq: 3 },
                { t: AgentMessageType.UPDATE, m: 'history', ts: 100_000, seq: 1 },
                { t: AgentMessageType.UPDATE, m: 'same millisecond', ts: 100_000, seq: 2 },
            ]);
            const received: string[] = [];
            const checkpoints: number[] = [];
            const abort = new AbortController();
            void harness.client.agents.streamMessages(
                AGENT_RUN_ID,
                (message) => received.push(message.message),
                undefined,
                abort.signal,
                { onCheckpoint: (seq) => checkpoints.push(seq) },
            );
            await settle();
            for (let i = 0; i < 11; i++) await failCurrentConnection();
            await settle(6000);

            expect(harness.pollSince[0]).toBe(40_000);
            expect(received).toEqual(['history', 'late write, older timestamp', 'same millisecond']);
            // Delivered in a contiguous run, the seqs move the checkpoint instead of growing a record.
            expect(checkpoints).toEqual([1, 3]);
            abort.abort();
            await settle();
        });
    });
});
