import {
    type AgentMessage,
    AgentMessageType,
    AgentRunStreamEvent,
    type CompactMessage,
    DeliveredAgentMessages,
} from '@vertesia/common';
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

    private readonly listeners = new Map<string, Array<(event: MessageEvent) => void>>();

    addEventListener(type: string, listener: (event: MessageEvent) => void) {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    }
    removeEventListener() {}
    dispatchEvent() {
        return true;
    }

    /** Sends a named event, as the server's replay boundaries are. */
    emitEvent(type: string) {
        for (const listener of this.listeners.get(type) ?? []) listener({ data: '{}' } as MessageEvent);
    }

    /** Replays `messages` between the boundaries a server that marks its replay sends. */
    replay(messages: CompactMessage[]) {
        this.emitEvent(AgentRunStreamEvent.replayStart);
        for (const message of messages) this.emit(message);
        this.emitEvent(AgentRunStreamEvent.replayEnd);
    }

    fail() {
        this.onerror?.(new Event('error'));
    }

    emit(message: CompactMessage) {
        this.onmessage?.({ data: JSON.stringify(message) } as MessageEvent);
    }
}

interface Harness {
    client: VertesiaClient;
    /** `since` query value of every GET /updates call after the initial history fetch. */
    pollSince: number[];
    setHistory: (messages: CompactMessage[] | 'error') => void;
    /** `since` of the initial history fetch, or null when it had none. */
    historySince: () => number | null;
    setPollResponse: (handler: (since: number) => CompactMessage[] | Promise<CompactMessage[]>) => void;
    setRunStatus: (status: string) => void;
    /** Replaces the run-status response; a thrown error carrying `status` models an HTTP error response. */
    setRunHandler: (handler: () => Promise<{ status: string }>) => void;
    issuedTokens: string[];
}

function createHarness(): Harness {
    let history: CompactMessage[] | 'error' = [];
    let historySince: number | null = null;
    let pollResponse: (since: number) => CompactMessage[] | Promise<CompactMessage[]> = () => [];
    let runStatus = 'running';
    let runHandler: (() => Promise<{ status: string }>) | undefined;
    let historyServed = false;
    const pollSince: number[] = [];
    const issuedTokens: string[] = [];

    const fetchMock = vi.fn(async (input: Request | string) => {
        const url = new URL(typeof input === 'string' ? input : input.url);
        if (url.pathname.endsWith('/updates')) {
            if (!historyServed) {
                historyServed = true;
                const since = url.searchParams.get('since');
                historySince = since === null ? null : Number(since);
                if (history === 'error') return Response.json({ error: 'unavailable' }, { status: 500 });
                return Response.json({ messages: history });
            }
            const since = Number(url.searchParams.get('since') ?? 0);
            pollSince.push(since);
            try {
                return Response.json({ messages: await pollResponse(since) });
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
            if (runHandler) {
                try {
                    return Response.json({ id: AGENT_RUN_ID, ...(await runHandler()) });
                } catch (err) {
                    const status = (err as { status?: unknown }).status;
                    return Response.json({ error: (err as Error).message }, { status: Number(status) || 500 });
                }
            }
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
        issuedTokens,
        setHistory: (messages) => {
            history = messages;
        },
        historySince: () => historySince,
        setPollResponse: (handler) => {
            pollResponse = handler;
        },
        setRunStatus: (status) => {
            runStatus = status;
        },
        setRunHandler: (handler) => {
            runHandler = handler;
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

    it('polls GET /updates from a minute before the last received timestamp, delivering each message once', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 100_000 }]);
        harness.setPollResponse((since) =>
            since < 200_000 ? [{ t: AgentMessageType.UPDATE, m: 'polled', ts: 200_000 }] : [],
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

        // Each poll reads the minute before the newest delivered timestamp again, and drops what it delivered.
        expect(harness.pollSince[0]).toBe(40_000);
        expect(harness.pollSince[1]).toBe(140_000);
        expect(received.map((message) => message.message)).toEqual(['history', 'polled']);
        // Polled messages reach the caller as fully-formed AgentMessages, like the SSE path.
        expect(received[1]).toMatchObject({
            type: AgentMessageType.UPDATE,
            workflow_run_id: AGENT_RUN_ID,
            workstream_id: 'main',
            timestamp: 200_000,
        });

        abort.abort();
        await settle();
    });

    it('delivers a message stored late with an older timestamp, and nothing twice', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 100_000, seq: 1 }]);
        let polls = 0;
        harness.setPollResponse(() => {
            polls++;
            const newer = { t: AgentMessageType.UPDATE, m: 'newer', ts: 200_000, seq: 3 };
            // The second read also returns seq 2, stored after seq 3 with an older timestamp.
            return polls === 1 ? [newer] : [newer, { t: AgentMessageType.UPDATE, m: 'late', ts: 190_000, seq: 2 }];
        });
        const received: string[] = [];
        const abort = new AbortController();
        void harness.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message) => received.push(message.message),
            undefined,
            abort.signal,
        );
        await settle();
        for (let i = 0; i < 11; i++) await failCurrentConnection();
        await settle(6000);
        expect(received).toEqual(['history', 'newer', 'late']);
        abort.abort();
        await settle();
    });

    it("never reads before the caller's own since", async () => {
        const harness = createHarness();
        harness.setPollResponse(() => []);
        const abort = new AbortController();
        void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, 150_000, abort.signal);
        await settle();
        expect(FakeEventSource.urls[0]).toContain('since=150000');
        for (let i = 0; i < 11; i++) await failCurrentConnection();
        await settle(6000);
        expect(harness.pollSince.length).toBeGreaterThan(0);
        expect(harness.pollSince.every((since) => since === 150_000)).toBe(true);
        abort.abort();
        await settle();
    });

    it('delivers a new message that reuses a seq, once the run counter restarted', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'before the wait', ts: 100_000, seq: 1 }]);
        harness.setPollResponse(() => [
            { t: AgentMessageType.UPDATE, m: 'before the wait', ts: 100_000, seq: 1 },
            { t: AgentMessageType.UPDATE, m: 'after the wait', ts: 130_000, seq: 1 },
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
        for (let i = 0; i < 11; i++) await failCurrentConnection();
        await settle(6000);
        expect(received).toEqual(['before the wait', 'after the wait']);
        abort.abort();
        await settle();
    });

    it('drops a terminal message replayed after a reconnect instead of closing on it', async () => {
        const harness = createHarness();
        // A restarted run: the earlier attempt's COMPLETE, then the restart.
        harness.setHistory([
            { t: AgentMessageType.COMPLETE, m: 'done', w: 'main', ts: 100_000 },
            { t: AgentMessageType.RESTARTING, m: 'restarting', w: 'main', ts: 110_000 },
        ]);
        const received: string[] = [];
        let settled = false;
        const done = harness.client.agents.streamMessages(AGENT_RUN_ID, (message) => received.push(message.message));
        void done.then(() => {
            settled = true;
        });
        await settle();
        // The SSE stream replays the overlap, the old COMPLETE included.
        FakeEventSource.instances[0].emit({ t: AgentMessageType.COMPLETE, m: 'done', w: 'main', ts: 100_000 });
        FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'working again', w: 'main', ts: 120_000 });
        await settle();
        expect(settled).toBe(false);
        expect(received).toEqual(['done', 'restarting', 'working again']);
        FakeEventSource.instances[0].emit({ t: AgentMessageType.COMPLETE, m: 'done again', w: 'main', ts: 130_000 });
        await settle();
        expect(settled).toBe(true);
    });

    it('does not close on an undelivered terminal message at or before where a continuation resumed', async () => {
        const delivered = new DeliveredAgentMessages();
        delivered.isNew({
            type: AgentMessageType.UPDATE,
            message: 'last seen',
            workstream_id: 'main',
            timestamp: 100_000,
            seq: 4,
            workflow_run_id: AGENT_RUN_ID,
        });
        const harness = createHarness();
        // A COMPLETE of the same millisecond, stored before what was delivered (a lower seq), that the read missed.
        harness.setHistory([{ t: AgentMessageType.COMPLETE, m: 'old done', w: 'main', ts: 100_000, seq: 3 }]);
        const received: string[] = [];
        let settled = false;
        const abort = new AbortController();
        const done = harness.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message) => received.push(message.message),
            undefined,
            abort.signal,
            { resume: { delivered } },
        );
        void done.then(() => {
            settled = true;
        });
        await settle();
        expect(received).toEqual(['old done']);
        expect(settled).toBe(false);
        FakeEventSource.instances[0].emit({
            t: AgentMessageType.COMPLETE,
            m: 'new done',
            w: 'main',
            ts: 130_000,
            seq: 6,
        });
        await settle();
        expect(settled).toBe(true);
    });

    it('does not close on an undelivered terminal message at or before where an SSE reconnect resumed', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'last seen', w: 'main', ts: 100_000, seq: 4 }]);
        let settled = false;
        const abort = new AbortController();
        const done = harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        void done.then(() => {
            settled = true;
        });
        await settle();
        await failCurrentConnection();
        FakeEventSource.instances[1].emit({
            t: AgentMessageType.COMPLETE,
            m: 'old done',
            w: 'main',
            ts: 100_000,
            seq: 3,
        });
        await settle();
        expect(settled).toBe(false);
        FakeEventSource.instances[1].emit({
            t: AgentMessageType.COMPLETE,
            m: 'new done',
            w: 'main',
            ts: 130_000,
            seq: 6,
        });
        await settle();
        expect(settled).toBe(true);
    });

    it("lowers a starting floor taken from this reader's clock to the server's timestamp of a delivered message", async () => {
        const harness = createHarness();
        const startedAt = Date.now();
        const abort = new AbortController();
        void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        await settle();
        // The server's clock is five seconds behind this reader's.
        FakeEventSource.instances[0].emit({
            t: AgentMessageType.UPDATE,
            m: 'live',
            w: 'main',
            ts: startedAt - 5_000,
            seq: 1,
        });
        await failCurrentConnection();
        expect(Number(new URL(FakeEventSource.urls[1]).searchParams.get('since'))).toBe(startedAt - 5_001);
        abort.abort();
        await settle();
    });

    it('hands a stored message that a history batch holds twice over once', async () => {
        const harness = createHarness();
        const repeated = { t: AgentMessageType.UPDATE, m: 'twice', w: 'main', ts: 100_000 };
        harness.setHistory([repeated, { ...repeated }]);
        const received: string[] = [];
        const loaded: string[] = [];
        const abort = new AbortController();
        void harness.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message) => received.push(message.message),
            undefined,
            abort.signal,
            { onHistoryLoaded: (messages) => loaded.push(...messages.map((message) => message.message)) },
        );
        await settle();
        expect(loaded).toEqual(['twice']);
        expect(received).toEqual(['twice']);
        abort.abort();
        await settle();
    });

    it('does not close the first SSE connection on a terminal older than the history it continues', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'newer', w: 'main', ts: 200_000, seq: 8 }]);
        let settled = false;
        const abort = new AbortController();
        const done = harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        void done.then(() => {
            settled = true;
        });
        await settle();
        // A terminal stored late with an older timestamp, recovered by the overlap.
        FakeEventSource.instances[0].emit({ t: AgentMessageType.COMPLETE, m: 'old', w: 'main', ts: 150_000, seq: 7 });
        await settle();
        expect(settled).toBe(false);
        // The run's end, stored in the GET-to-SSE gap in the same millisecond as the last history message.
        FakeEventSource.instances[0].emit({ t: AgentMessageType.COMPLETE, m: 'done', w: 'main', ts: 200_000, seq: 9 });
        await settle();
        expect(settled).toBe(true);
    });

    it("keeps the caller's since as the floor even when a live message is older", async () => {
        const harness = createHarness();
        const abort = new AbortController();
        void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, 100_000, abort.signal);
        await settle();
        FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'old', w: 'main', ts: 50_000, seq: 1 });
        await failCurrentConnection();
        expect(new URL(FakeEventSource.urls[1]).searchParams.get('since')).toBe('100000');
        abort.abort();
        await settle();
    });

    it('never hands a history batch over again after the caller closed the read in onHistoryLoaded', async () => {
        const delivered = new DeliveredAgentMessages();
        const batch = [{ t: AgentMessageType.ANSWER, m: 'answer', w: 'main', ts: 100_000, seq: 1 }];
        const loaded: string[][] = [];
        const first = createHarness();
        first.setHistory(batch);
        const abortFirst = new AbortController();
        void first.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abortFirst.signal, {
            resume: { delivered },
            onHistoryLoaded: (messages) => {
                loaded.push(messages.map((message) => message.message));
                abortFirst.abort();
            },
        });
        await settle();

        const second = createHarness();
        second.setHistory(batch);
        const abortSecond = new AbortController();
        void second.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abortSecond.signal, {
            resume: { delivered },
            onHistoryLoaded: (messages) => loaded.push(messages.map((message) => message.message)),
        });
        await settle();
        expect(loaded).toEqual([['answer'], []]);
        abortSecond.abort();
        await settle();
    });

    it('delivers identical streaming chunks, which carry no identity, both', async () => {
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
        FakeEventSource.instances[0].emit({ t: AgentMessageType.STREAMING_CHUNK, m: 'ha', w: 'main' });
        FakeEventSource.instances[0].emit({ t: AgentMessageType.STREAMING_CHUNK, m: 'ha', w: 'main' });
        await settle();
        expect(received).toEqual(['ha', 'ha']);
        abort.abort();
        await settle();
    });

    it('does not read back before the start when nothing was delivered yet (the history failed)', async () => {
        const harness = createHarness();
        harness.setHistory('error');
        const startedAt = Date.now();
        const abort = new AbortController();
        void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        await settle();
        // Reading a minute back would replay what came before this reader, such as a previous attempt's COMPLETE.
        const since = Number(new URL(FakeEventSource.urls[0]).searchParams.get('since'));
        expect(since).toBeGreaterThanOrEqual(startedAt - 1);
        abort.abort();
        await settle();
    });

    it("keeps the resume position on stored messages' timestamps, not a chunk's client clock", async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 100_000 }]);
        const abort = new AbortController();
        void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        await settle();
        FakeEventSource.instances[0].emit({ t: AgentMessageType.STREAMING_CHUNK, m: 'chunk', w: 'main' });
        await failCurrentConnection();
        expect(new URL(FakeEventSource.urls[1]).searchParams.get('since')).toBe('40000');
        abort.abort();
        await settle();
    });

    it('discards a poll that resolves after SSE has resumed', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 100_000 }]);
        let polls = 0;
        let slowNext = false;
        harness.setPollResponse(async () => {
            polls++;
            // Reconnects read too (their catch-up), and so does the SSE retry: only the poll after them is slow.
            if (!slowNext) return [];
            slowNext = false;
            // This read outlives its polling session: SSE is retried while it is in flight.
            await new Promise((resolve) => setTimeout(resolve, 70_000));
            return [{ t: AgentMessageType.UPDATE, m: 'stale poll', ts: 150_000 }];
        });
        const received: string[] = [];
        const abort = new AbortController();
        void harness.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message) => received.push(message.message),
            undefined,
            abort.signal,
        );
        await settle();
        for (let i = 0; i < 11; i++) await failCurrentConnection();
        slowNext = true;
        // The next poll starts, then the SSE retry ends the polling session before it resolves.
        await settle(80_000);
        expect(polls).toBeGreaterThanOrEqual(2);
        expect(received).toEqual(['history']);
        abort.abort();
        await settle();
    });

    it('ignores a 404 from a /updates poll that resolves after SSE has resumed', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 100_000 }]);
        let polls = 0;
        let slowNext = false;
        harness.setPollResponse(async () => {
            polls++;
            if (!slowNext) return [];
            slowNext = false;
            await new Promise((resolve) => setTimeout(resolve, 70_000));
            throw Object.assign(new Error('Not Found'), { status: 404 });
        });
        let settled = false;
        const abort = new AbortController();
        void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal).then(() => {
            settled = true;
        });
        await settle();
        for (let i = 0; i < 11; i++) await failCurrentConnection();
        slowNext = true;
        await settle(80_000);
        expect(polls).toBeGreaterThanOrEqual(2);
        // The replacement SSE connection stays open: the 404 answered a read of an ended polling session.
        expect(settled).toBe(false);
        expect(warnings.some((line) => line.includes('the run no longer exists (404)'))).toBe(false);
        abort.abort();
        await settle();
    });

    it('ignores a 404 from a run-status check that resolves after SSE has resumed', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 100_000 }]);
        let checks = 0;
        harness.setRunHandler(async () => {
            checks++;
            if (checks === 1) return { status: 'running' };
            await new Promise((resolve) => setTimeout(resolve, 70_000));
            throw Object.assign(new Error('Not Found'), { status: 404 });
        });
        let settled = false;
        const abort = new AbortController();
        void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal).then(() => {
            settled = true;
        });
        await settle();
        for (let i = 0; i < 11; i++) await failCurrentConnection();
        await settle(80_000);
        expect(checks).toBeGreaterThanOrEqual(2);
        expect(settled).toBe(false);
        expect(warnings.some((line) => line.includes('the run no longer exists (404)'))).toBe(false);
        abort.abort();
        await settle();
    });

    it('never reads before where it started, even once it has delivered a message (the history failed)', async () => {
        const harness = createHarness();
        harness.setHistory('error');
        const startedAt = Date.now();
        const received: string[] = [];
        const abort = new AbortController();
        void harness.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message) => received.push(message.message),
            undefined,
            abort.signal,
        );
        await settle();
        // The new attempt stores an update just after the reader started; the previous attempt's COMPLETE, stored
        // before it, is below the starting floor.
        FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'working', ts: startedAt + 1_000, seq: 1 });
        await failCurrentConnection();
        // The overlap would reach 59 seconds before the start, where the previous attempt's terminal is.
        const since = Number(new URL(FakeEventSource.urls[1]).searchParams.get('since'));
        expect(since).toBeGreaterThanOrEqual(startedAt - 1);
        expect(received).toEqual(['working']);
        abort.abort();
        await settle();
    });

    it('keeps the starting floor across an explicit continuation', async () => {
        const first = createHarness();
        first.setHistory('error');
        const startedAt = Date.now();
        const delivered = new DeliveredAgentMessages();
        const abortFirst = new AbortController();
        void first.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abortFirst.signal, {
            resume: { delivered },
        });
        await settle();
        FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'working', ts: startedAt + 1_000, seq: 1 });
        await settle();
        abortFirst.abort();
        await settle();

        const second = createHarness();
        const abortSecond = new AbortController();
        void second.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abortSecond.signal, {
            resume: { delivered },
        });
        await settle();
        expect(second.historySince()).toBeGreaterThanOrEqual(startedAt - 1);
        abortSecond.abort();
        await settle();
    });

    it('delivers a streaming chunk stored with a seq once, when the SSE handoff replays it', async () => {
        const harness = createHarness();
        const chunk = { t: AgentMessageType.STREAMING_CHUNK, m: 'persisted', w: 'main', ts: 100_000, seq: 5 };
        harness.setHistory([chunk, { t: AgentMessageType.UPDATE, m: 'next', w: 'main', ts: 100_500, seq: 6 }]);
        const received: string[] = [];
        const abort = new AbortController();
        void harness.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message) => received.push(message.message),
            undefined,
            abort.signal,
        );
        await settle();
        FakeEventSource.instances[0].emit(chunk);
        await settle();
        expect(received).toEqual(['persisted', 'next']);
        abort.abort();
        await settle();
    });

    it('delivers a streaming chunk stored without a seq once, when the SSE handoff replays it', async () => {
        const harness = createHarness();
        // Stored before the server numbered messages: it has the server's timestamp, not a seq.
        const chunk = { t: AgentMessageType.STREAMING_CHUNK, m: 'legacy', w: 'main', ts: 100_000 };
        harness.setHistory([chunk]);
        const received: string[] = [];
        const abort = new AbortController();
        void harness.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message) => received.push(message.message),
            undefined,
            abort.signal,
        );
        await settle();
        FakeEventSource.instances[0].emit(chunk);
        await settle();
        expect(received).toEqual(['legacy']);
        abort.abort();
        await settle();
    });

    it('tells the history a read starts with from live messages and from what a continuation recovers', async () => {
        const delivered = new DeliveredAgentMessages();
        const first = createHarness();
        first.setHistory([{ t: AgentMessageType.ANSWER, m: 'backlog', w: 'main', ts: 100_000, seq: 1 }]);
        const sources: string[] = [];
        const record = (message: AgentMessage, _exit?: unknown, info?: { source: string }) =>
            sources.push(`${message.message}:${info?.source}`);
        const abortFirst = new AbortController();
        void first.client.agents.streamMessages(AGENT_RUN_ID, record, undefined, abortFirst.signal, {
            resume: { delivered },
        });
        await settle();
        FakeEventSource.instances[0].emit({ t: AgentMessageType.UPDATE, m: 'live', w: 'main', ts: 100_100, seq: 2 });
        await settle();
        abortFirst.abort();
        await settle();

        const second = createHarness();
        second.setHistory([
            { t: AgentMessageType.UPDATE, m: 'live', w: 'main', ts: 100_100, seq: 2 },
            { t: AgentMessageType.UPDATE, m: 'missed', w: 'main', ts: 100_200, seq: 3 },
        ]);
        const abortSecond = new AbortController();
        void second.client.agents.streamMessages(AGENT_RUN_ID, record, undefined, abortSecond.signal, {
            resume: { delivered },
        });
        await settle();
        expect(sources).toEqual(['backlog:history', 'live:live', 'missed:recovered']);
        abortSecond.abort();
        await settle();
    });

    it('treats the history of a continuation whose first read delivered nothing as the backlog', async () => {
        const delivered = new DeliveredAgentMessages();
        // A first read aborted before its history arrived, such as a React Strict Mode remount, leaves the record empty.
        const first = createHarness();
        const abortFirst = new AbortController();
        abortFirst.abort();
        void first.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abortFirst.signal, {
            resume: { delivered },
        });
        await settle();

        const second = createHarness();
        second.setHistory([{ t: AgentMessageType.ANSWER, m: 'archived', w: 'main', ts: 100_000, seq: 1 }]);
        const sources: string[] = [];
        const abortSecond = new AbortController();
        void second.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message, _exit, info) => sources.push(`${message.message}:${info?.source}`),
            undefined,
            abortSecond.signal,
            { resume: { delivered } },
        );
        await settle();
        expect(sources).toEqual(['archived:history']);
        abortSecond.abort();
        await settle();
    });

    it('continues a previous read: reads the overlap and neither repeats nor closes on a delivered terminal', async () => {
        const harness = createHarness();
        const delivered = new DeliveredAgentMessages();
        const oldComplete = { t: AgentMessageType.COMPLETE, m: 'done', w: 'main', ts: 100_000, seq: 4 };
        delivered.isNew({
            type: AgentMessageType.COMPLETE,
            message: 'done',
            workstream_id: 'main',
            timestamp: 100_000,
            seq: 4,
            workflow_run_id: AGENT_RUN_ID,
        });
        harness.setHistory([{ t: AgentMessageType.RESTARTING, m: 'restarting', w: 'main', ts: 99_000 }, oldComplete]);
        const received: string[] = [];
        const loaded: string[] = [];
        let settled = false;
        const abort = new AbortController();
        const done = harness.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message) => received.push(message.message),
            undefined,
            abort.signal,
            { resume: { delivered }, onHistoryLoaded: (messages) => loaded.push(...messages.map((m) => m.message)) },
        );
        void done.then(() => {
            settled = true;
        });
        await settle();
        expect(harness.historySince()).toBe(40_000);
        expect(received).toEqual(['restarting']);
        // The history callback gets only what this continuation had not delivered.
        expect(loaded).toEqual(['restarting']);
        expect(settled).toBe(false);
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
});

describe('AgentsApi.streamMessages across a restart of the run', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        FakeEventSource.instances = [];
        FakeEventSource.urls = [];
        vi.stubGlobal('EventSource', FakeEventSource);
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    // The previous attempt's end, and the marker the restart stores right after it.
    const working: CompactMessage = { t: AgentMessageType.UPDATE, m: 'working', w: 'main', ts: 10_000, seq: 3 };
    const oldEnd: CompactMessage = { t: AgentMessageType.COMPLETE, m: 'old end', w: 'main', ts: 20_000, seq: 4 };
    const marker: CompactMessage = { t: AgentMessageType.RESTARTING, m: 'Restarting', w: 'main', ts: 20_001, seq: 5 };

    function stream(harness: Harness) {
        const settled = vi.fn();
        const abort = new AbortController();
        const received: string[] = [];
        const done = harness.client.agents
            .streamMessages(AGENT_RUN_ID, (message) => received.push(message.message), undefined, abort.signal)
            .then(settled);
        const stop = async () => {
            abort.abort();
            await done;
        };
        return { settled, received, done, stop };
    }

    it('keeps reading after a history that holds the previous end and then the marker', async () => {
        const harness = createHarness();
        harness.setHistory([working, oldEnd, marker]);
        const read = stream(harness);
        await settle();
        expect(read.received).toEqual(['working', 'old end', 'Restarting']);
        expect(read.settled).not.toHaveBeenCalled();
        expect(FakeEventSource.instances).toHaveLength(1);
        await read.stop();
    });

    it('still closes after a history that ends on a terminal message', async () => {
        const harness = createHarness();
        harness.setHistory([working, oldEnd]);
        const read = stream(harness);
        await settle();
        expect(read.settled).toHaveBeenCalledWith(null);
        expect(FakeEventSource.instances).toHaveLength(0);
    });

    it('closes on a live terminal message', async () => {
        const harness = createHarness();
        harness.setHistory([working]);
        const read = stream(harness);
        await settle();
        FakeEventSource.instances[0].emit(oldEnd);
        await settle();
        expect(read.settled).toHaveBeenCalledWith(null);
    });

    it('reads a reconnect gap first, so a missed end followed by the marker does not close the stream', async () => {
        const harness = createHarness();
        harness.setHistory([working]);
        // The connection dropped just before the previous attempt ended; the run was restarted meanwhile.
        harness.setPollResponse(() => [working, oldEnd, marker]);
        const read = stream(harness);
        await settle();
        await failCurrentConnection();
        expect(read.received).toEqual(['working', 'old end', 'Restarting']);
        expect(read.settled).not.toHaveBeenCalled();
        // The stream opens after the read, and its replay of the same messages ends nothing.
        expect(FakeEventSource.instances).toHaveLength(2);
        const sse = FakeEventSource.instances[1];
        sse.emit(oldEnd);
        sse.emit(marker);
        await settle();
        expect(read.settled).not.toHaveBeenCalled();
        expect(read.received).toEqual(['working', 'old end', 'Restarting']);
        await read.stop();
    });

    it('does not close on a missed end whose marker was already delivered', async () => {
        const harness = createHarness();
        harness.setHistory([working]);
        const read = stream(harness);
        await settle();
        // The subscription lost the previous attempt's end, then delivered the marker.
        FakeEventSource.instances[0].emit(marker);
        harness.setPollResponse(() => [working, oldEnd, marker]);
        await failCurrentConnection();
        expect(read.received).toEqual(['working', 'Restarting', 'old end']);
        expect(read.settled).not.toHaveBeenCalled();
        await read.stop();
    });

    it('closes when the reconnect gap ends on a terminal message', async () => {
        const harness = createHarness();
        harness.setHistory([working]);
        harness.setPollResponse(() => [working, oldEnd]);
        const read = stream(harness);
        await settle();
        await failCurrentConnection();
        expect(read.settled).toHaveBeenCalledWith(null);
        expect(FakeEventSource.instances).toHaveLength(1);
    });

    it('retries the connection, without opening the stream, when the reconnect gap cannot be read', async () => {
        const harness = createHarness();
        harness.setHistory([working]);
        let failRead = true;
        harness.setPollResponse(() => {
            if (failRead) throw new Error('unavailable');
            return [working, oldEnd, marker];
        });
        const read = stream(harness);
        await settle();
        await failCurrentConnection();
        expect(FakeEventSource.instances).toHaveLength(1);
        failRead = false;
        await settle(BACKOFF_CEILING_MS);
        expect(FakeEventSource.instances).toHaveLength(2);
        expect(read.settled).not.toHaveBeenCalled();
        await read.stop();
    });

    it('keeps polling past a polled end followed by the marker, and closes on a polled end alone', async () => {
        const harness = createHarness();
        harness.setHistory([working]);
        const read = stream(harness);
        await settle();
        for (let i = 0; i < 10; i++) await failCurrentConnection();
        harness.setPollResponse(() => [working, oldEnd, marker]);
        await failCurrentConnection();
        await settle(6000);
        expect(read.received).toEqual(['working', 'old end', 'Restarting']);
        expect(read.settled).not.toHaveBeenCalled();

        const newEnd: CompactMessage = { t: AgentMessageType.COMPLETE, m: 'new end', w: 'main', ts: 30_000, seq: 6 };
        harness.setPollResponse(() => [marker, newEnd]);
        await settle(6000);
        expect(read.settled).toHaveBeenCalledWith(null);
    });

    it('judges a marked replay as one read, so an end replayed before its marker does not close the stream', async () => {
        const harness = createHarness();
        harness.setHistory([working]);
        const read = stream(harness);
        await settle();
        // The server marks its replays: the reader learns it from the first connection.
        FakeEventSource.instances[0].replay([working]);
        await failCurrentConnection();
        // No catch-up read before the next connection: its replay is judged as one read.
        expect(harness.pollSince).toEqual([]);
        expect(FakeEventSource.instances).toHaveLength(2);
        // The end and the marker were stored after the reader's last read: only the stream's replay holds them.
        const sse = FakeEventSource.instances[1];
        sse.emitEvent(AgentRunStreamEvent.replayStart);
        sse.emit(oldEnd);
        await settle();
        expect(read.settled).not.toHaveBeenCalled();
        sse.emit(marker);
        sse.emitEvent(AgentRunStreamEvent.replayEnd);
        await settle();
        expect(read.received).toEqual(['working', 'old end', 'Restarting']);
        expect(read.settled).not.toHaveBeenCalled();

        sse.emit({ t: AgentMessageType.COMPLETE, m: 'new end', w: 'main', ts: 30_000, seq: 6 });
        await settle();
        expect(read.settled).toHaveBeenCalledWith(null);
    });

    it('closes at the end of a marked replay that ends on a terminal message, and not before', async () => {
        const harness = createHarness();
        harness.setHistory([working]);
        const read = stream(harness);
        await settle();
        const sse = FakeEventSource.instances[0];
        sse.emitEvent(AgentRunStreamEvent.replayStart);
        sse.emit(oldEnd);
        await settle();
        expect(read.settled).not.toHaveBeenCalled();
        sse.emitEvent(AgentRunStreamEvent.replayEnd);
        await settle();
        expect(read.settled).toHaveBeenCalledWith(null);
    });

    it('closes on a terminal message after a marked replay, whatever its timestamp', async () => {
        const harness = createHarness();
        harness.setHistory([working, oldEnd, marker]);
        const read = stream(harness);
        await settle();
        const sse = FakeEventSource.instances[0];
        sse.replay([oldEnd, marker]);
        await settle();
        expect(read.settled).not.toHaveBeenCalled();
        // Stored after the replay's read, with a worker clock behind the marker's timestamp.
        sse.emit({ t: AgentMessageType.COMPLETE, m: 'new end', w: 'main', ts: 20_000, seq: 6 });
        await settle();
        expect(read.settled).toHaveBeenCalledWith(null);
    });

    it("does not close on the previous attempt's run status after a polled marker", async () => {
        const harness = createHarness();
        harness.setHistory([working]);
        harness.setRunStatus('completed');
        const read = stream(harness);
        await settle();
        for (let i = 0; i < 10; i++) await failCurrentConnection();
        harness.setPollResponse(() => [working, oldEnd, marker]);
        await failCurrentConnection();
        await settle(6000);
        expect(read.received).toEqual(['working', 'old end', 'Restarting']);
        expect(read.settled).not.toHaveBeenCalled();

        // A failed restart ends the run again with a newer TERMINATED: the status then decides again.
        const failed: CompactMessage = { t: AgentMessageType.TERMINATED, m: 'failed', w: 'main', ts: 20_002, seq: 6 };
        const update: CompactMessage = { t: AgentMessageType.UPDATE, m: 'after', w: 'main', ts: 20_003, seq: 7 };
        harness.setPollResponse(() => [marker, failed, update]);
        await settle(6000);
        expect(read.settled).toHaveBeenCalledWith(null);
    });

    it('closes on a COMPLETE followed only by the dollar budget summary', async () => {
        const budgetSummary: CompactMessage = {
            t: AgentMessageType.UPDATE,
            m: 'Run budget',
            w: 'main',
            ts: 20_002,
            seq: 5,
            d: { budget_mode: 'dollar', budget_reported_usd: 0.12, budget_estimated_usd: 0 },
        };
        const harness = createHarness();
        harness.setHistory([working]);
        harness.setPollResponse(() => [working, oldEnd, budgetSummary]);
        const read = stream(harness);
        await settle();
        await failCurrentConnection();
        expect(read.received).toEqual(['working', 'old end', 'Run budget']);
        expect(read.settled).toHaveBeenCalledWith(null);
    });

    it('keeps reading after a COMPLETE followed by an update that is not the budget summary', async () => {
        const harness = createHarness();
        const other: CompactMessage = { t: AgentMessageType.UPDATE, m: 'other', w: 'main', ts: 20_002, seq: 5 };
        harness.setHistory([working, oldEnd, other]);
        const read = stream(harness);
        await settle();
        expect(read.settled).not.toHaveBeenCalled();
        await read.stop();
    });

    it('closes on a terminal message of the last delivered millisecond that was stored after it', async () => {
        const harness = createHarness();
        harness.setHistory([working]);
        const last: CompactMessage = { t: AgentMessageType.UPDATE, m: 'last', w: 'main', ts: 20_000, seq: 4 };
        harness.setPollResponse(() => [working, last]);
        const read = stream(harness);
        await settle();
        await failCurrentConnection();
        expect(read.settled).not.toHaveBeenCalled();
        // Stored after the catch-up read in the same millisecond: a server without marked replays streams it alone.
        FakeEventSource.instances[1].emit({ t: AgentMessageType.COMPLETE, m: 'end', w: 'main', ts: 20_000, seq: 5 });
        await settle();
        expect(read.settled).toHaveBeenCalledWith(null);
    });

    it('keeps reading after an end followed by newer messages, from a server that stores no marker', async () => {
        const harness = createHarness();
        const restarted: CompactMessage = { t: AgentMessageType.ANSWER, m: 'restarted', w: 'main', ts: 25_000, seq: 5 };
        harness.setHistory([working, oldEnd, restarted]);
        const read = stream(harness);
        await settle();
        expect(read.settled).not.toHaveBeenCalled();
        expect(FakeEventSource.instances).toHaveLength(1);
        await read.stop();
    });
});
