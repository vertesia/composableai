import { type AgentMessage, AgentMessageType, type CompactMessage, DeliveredAgentMessages } from '@vertesia/common';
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

/** Stands in for the browser's `window` and `document`, and records the listeners left on them. */
function stubBrowserPage() {
    const listeners = new Set<unknown>();
    const track = <T extends EventTarget>(target: T): T => {
        const { addEventListener, removeEventListener } = target;
        target.addEventListener = (type: string, listener: EventListener) => {
            listeners.add(listener);
            addEventListener.call(target, type, listener);
        };
        target.removeEventListener = (type: string, listener: EventListener) => {
            listeners.delete(listener);
            removeEventListener.call(target, type, listener);
        };
        return target;
    };
    const page = track(Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    const network = track(new EventTarget());
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', network);
    return {
        listeners,
        goOnline: () => network.dispatchEvent(new Event('online')),
        setVisibility: (state: 'visible' | 'hidden') => {
            page.visibilityState = state;
            page.dispatchEvent(new Event('visibilitychange'));
        },
    };
}

/** The most a retry waits after the network or the page came back. */
const WAKE_JITTER_CEILING_MS = 500;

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

    it('delivers what a poll returns in storage order, so the run end of a millisecond comes last', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', w: 'main', ts: 100_000, seq: 4 }]);
        // A server that orders only by timestamp returns the messages of one millisecond newest first.
        harness.setPollResponse(() => [
            { t: AgentMessageType.COMPLETE, m: 'done', w: 'main', ts: 100_000, seq: 6 },
            { t: AgentMessageType.ANSWER, m: 'answer', w: 'main', ts: 100_000, seq: 5 },
        ]);
        const received: string[] = [];
        const abort = new AbortController();
        const done = harness.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message) => received.push(message.message),
            undefined,
            abort.signal,
        );
        await settle();
        for (let i = 0; i < 11; i++) {
            await failCurrentConnection();
        }
        await settle(6000);

        await expect(done).resolves.toBeNull();
        expect(received).toEqual(['history', 'answer', 'done']);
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
        // A terminal of the same millisecond stored before what the reader delivered (a lower seq), which the overlap
        // returns late: it ends nothing.
        harness.setHistory([
            { t: AgentMessageType.UPDATE, m: 'restarting', w: 'main', ts: 99_500, seq: 1 },
            { t: AgentMessageType.COMPLETE, m: 'old done', w: 'main', ts: 100_000, seq: 3 },
        ]);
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
        expect(received).toEqual(['restarting', 'old done']);
        expect(settled).toBe(false);
        FakeEventSource.instances[0].emit({
            t: AgentMessageType.COMPLETE,
            m: 'new done',
            w: 'main',
            ts: 130_000,
            seq: 2,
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
        // The server is told where the reader resumed, so it does not end the stream on the old terminal either.
        expect(new URL(FakeEventSource.urls[1]).searchParams.get('end_after')).toBe('100000');
        expect(new URL(FakeEventSource.urls[1]).searchParams.get('end_after_seq')).toBe('4');
        // Stored before what the reader delivered in that millisecond: a lower seq.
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
            seq: 2,
        });
        await settle();
        expect(settled).toBe(true);
    });

    it('closes on a terminal of the resumed millisecond stored after what was delivered (a higher seq)', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'last seen', w: 'main', ts: 100_000, seq: 4 }]);
        const abort = new AbortController();
        const done = harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        await settle();
        await failCurrentConnection();
        // The run's real end, stored in the same millisecond as the last message delivered before the drop.
        FakeEventSource.instances[1].emit({ t: AgentMessageType.COMPLETE, m: 'done', w: 'main', ts: 100_000, seq: 5 });
        await settle();
        await expect(done).resolves.toBeNull();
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
        // Where the history ended: a terminal of that same millisecond with a higher seq is the run's real end.
        expect(new URL(FakeEventSource.urls[0]).searchParams.get('end_after')).toBe('200000');
        expect(new URL(FakeEventSource.urls[0]).searchParams.get('end_after_seq')).toBe('8');
        // A terminal stored late with an older timestamp, recovered by the overlap.
        FakeEventSource.instances[0].emit({ t: AgentMessageType.COMPLETE, m: 'old', w: 'main', ts: 150_000, seq: 7 });
        await settle();
        expect(settled).toBe(false);
        // The run's end, stored in the GET-to-SSE gap in the same millisecond as the last history message.
        FakeEventSource.instances[0].emit({ t: AgentMessageType.COMPLETE, m: 'done', w: 'main', ts: 200_000, seq: 9 });
        await settle();
        expect(settled).toBe(true);
    });

    it('decides the end from the position received, whatever the caller does to the message', async () => {
        const harness = createHarness();
        harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'last seen', w: 'main', ts: 100_000, seq: 4 }]);
        const abort = new AbortController();
        const done = harness.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message) => {
                // A caller that rewrites what it receives, here rounding the timestamp down to the second.
                message.timestamp = Math.floor(message.timestamp / 1000) * 1000 - 1000;
            },
            undefined,
            abort.signal,
        );
        await settle();
        await failCurrentConnection();
        FakeEventSource.instances[1].emit({ t: AgentMessageType.COMPLETE, m: 'done', w: 'main', ts: 100_000, seq: 5 });
        await settle();
        await expect(done).resolves.toBeNull();
    });

    it('closes after a history whose run end a sub-agent message follows', async () => {
        const harness = createHarness();
        harness.setHistory([
            { t: AgentMessageType.COMPLETE, m: 'done', w: 'main', ts: 200_000, seq: 8 },
            { t: AgentMessageType.UPDATE, m: 'child', w: 'researcher', ts: 200_000, seq: 9 },
        ]);
        const received: string[] = [];
        await harness.client.agents.streamMessages(AGENT_RUN_ID, (message) => received.push(message.message));
        expect(received).toEqual(['done', 'child']);
        expect(FakeEventSource.instances).toHaveLength(0);
    });

    it.each([
        'Run budget usage updated.',
        'Run budget — approximate platform model usage: $0.1000 reported + $0.0000 estimated; 0 fallback weighted tokens.',
    ])('closes after a history whose run end a budget message follows: %s', async (budgetMessage) => {
        const harness = createHarness();
        harness.setHistory([
            { t: AgentMessageType.COMPLETE, m: 'done', w: 'main', ts: 200_000, seq: 8 },
            { t: AgentMessageType.UPDATE, m: budgetMessage, ts: 200_500, seq: 9, d: { budget_used_units: 12 } },
        ]);
        const received: string[] = [];
        await harness.client.agents.streamMessages(AGENT_RUN_ID, (message) => received.push(message.message));
        expect(received).toEqual(['done', budgetMessage]);
        expect(FakeEventSource.instances).toHaveLength(0);
    });

    it.each(['history', 'poll'])('ignores an older terminal whose seq the caller raises, read by %s', async (read) => {
        const harness = createHarness();
        const last = { t: AgentMessageType.UPDATE, m: 'last seen', w: 'main', ts: 100_000, seq: 4 };
        const older = { t: AgentMessageType.COMPLETE, m: 'old done', w: 'main', ts: 100_000, seq: 3 };
        const delivered = new DeliveredAgentMessages();
        if (read === 'history') {
            delivered.isNew({
                type: last.t,
                message: last.m,
                workstream_id: last.w,
                timestamp: last.ts,
                seq: last.seq,
                workflow_run_id: AGENT_RUN_ID,
            });
            harness.setHistory([older]);
        } else {
            harness.setHistory([last]);
            harness.setPollResponse(() => [older]);
        }
        const received: string[] = [];
        let settled = false;
        const abort = new AbortController();
        const done = harness.client.agents.streamMessages(
            AGENT_RUN_ID,
            (message) => {
                received.push(message.message);
                message.seq = 99;
            },
            undefined,
            abort.signal,
            read === 'history' ? { resume: { delivered } } : undefined,
        );
        void done.then(() => {
            settled = true;
        });
        await settle();
        if (read === 'poll') {
            for (let i = 0; i < 11; i++) await failCurrentConnection();
            await settle(6000);
        }
        expect(received).toContain('old done');
        expect(settled).toBe(false);
        abort.abort();
        await settle();
    });

    it('sends no end_after on a first connection that continues no history', async () => {
        const harness = createHarness();
        const abort = new AbortController();
        void harness.client.agents.streamMessages(AGENT_RUN_ID, undefined, undefined, abort.signal);
        await settle();
        expect(new URL(FakeEventSource.urls[0]).searchParams.has('end_after')).toBe(false);
        abort.abort();
        await settle();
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
        harness.setPollResponse(async () => {
            polls++;
            if (polls === 1) return [];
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
        // The second poll starts, then the SSE retry ends the polling session before it resolves.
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
        harness.setPollResponse(async () => {
            polls++;
            if (polls === 1) return [];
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

    describe('when the network or the page comes back', () => {
        const connections = () => FakeEventSource.instances.length;
        const failLatest = () => FakeEventSource.instances[connections() - 1].fail();

        async function start(client: VertesiaClient, onMessage?: (message: AgentMessage) => void) {
            const abort = new AbortController();
            const done = client.agents.streamMessages(AGENT_RUN_ID, onMessage, undefined, abort.signal);
            await settle();
            return { abort, done };
        }

        /** Fails `count` connections in a row, waiting out every backoff but the last, which is left pending. */
        async function failInARow(count: number) {
            for (let i = 1; i < count; i++) await failCurrentConnection();
            failLatest();
            await settle();
        }

        it.each(['online', 'visible'] as const)('reconnects once, at once, on %s', async (reason) => {
            const browser = stubBrowserPage();
            const { abort } = await start(createHarness().client);
            await failInARow(6);
            const before = connections();

            if (reason === 'online') browser.goOnline();
            else browser.setVisibility('visible');
            await settle(WAKE_JITTER_CEILING_MS);
            expect(connections()).toBe(before + 1);

            // The wait it cut short never fires a second connection.
            await settle(BACKOFF_CEILING_MS);
            expect(connections()).toBe(before + 1);
            abort.abort();
        });

        it('does not reconnect when the page is hidden, or while a connection is open or being set up', async () => {
            const browser = stubBrowserPage();
            const harness = createHarness();
            const { abort } = await start(harness.client);
            browser.goOnline();
            browser.setVisibility('visible');
            await settle(BACKOFF_CEILING_MS);
            expect(connections()).toBe(1);

            const credential = Promise.withResolvers<string>();
            harness.client.withAuthCallback(() => credential.promise);
            failLatest();
            await settle(1);
            browser.setVisibility('hidden');
            await settle(WAKE_JITTER_CEILING_MS);
            expect(connections()).toBe(1);

            // The backoff elapsed and the attempt waits for its credential: the events must not start another.
            await settle(2000);
            browser.goOnline();
            browser.setVisibility('visible');
            await settle(WAKE_JITTER_CEILING_MS);
            credential.resolve('Bearer refreshed-token');
            await settle(BACKOFF_CEILING_MS);
            expect(connections()).toBe(2);
            abort.abort();
        });

        it('starts a new backoff when online fires before the network is usable', async () => {
            const browser = stubBrowserPage();
            const { abort } = await start(createHarness().client);
            await failInARow(8);
            browser.goOnline();
            await settle(WAKE_JITTER_CEILING_MS);
            const before = connections();

            failLatest();
            await settle(900);
            expect(connections()).toBe(before);
            await settle(300);
            expect(connections()).toBe(before + 1);

            // The whole budget is available again: 9 more failures do not reach the polling fallback.
            await failInARow(9);
            expect(warnings.some((line) => line.includes('falling back to GET /updates polling'))).toBe(false);
            abort.abort();
        });

        it('starts a new backoff when the attempt in flight as the network returns fails', async () => {
            const browser = stubBrowserPage();
            const { abort } = await start(createHarness().client);
            for (let i = 0; i < 7; i++) await failCurrentConnection();
            const before = connections();

            browser.goOnline();
            failLatest();
            await settle(1200);
            expect(connections()).toBe(before + 1);
            abort.abort();
        });

        it('continues the backoff after an early attempt on visible fails', async () => {
            const browser = stubBrowserPage();
            const { abort } = await start(createHarness().client);
            await failInARow(8);
            browser.setVisibility('visible');
            await settle(WAKE_JITTER_CEILING_MS);
            const before = connections();

            failLatest();
            await settle(29_000);
            expect(connections()).toBe(before);
            await settle(5000);
            expect(connections()).toBe(before + 1);
            abort.abort();
        });

        it('bounds what flapping events add while the server is down', async () => {
            const run = async (flap: () => void) => {
                FakeEventSource.instances = [];
                const { abort } = await start(createHarness().client);
                for (let elapsed = 0; elapsed < 120_000; elapsed += 100) {
                    const latest = FakeEventSource.instances[connections() - 1];
                    if (latest.readyState !== FakeEventSource.CLOSED) latest.fail();
                    flap();
                    await settle(100);
                }
                abort.abort();
                return connections();
            };
            vi.spyOn(Math, 'random').mockReturnValue(0);
            const browser = stubBrowserPage();
            const quiet = await run(() => {});
            const visible = await run(() => browser.setVisibility('visible'));
            const online = await run(() => browser.goOnline());

            // 1,200 events of each kind in 2 minutes, one honoured per 30 s.
            expect(quiet).toBe(8);
            expect(visible).toBeLessThanOrEqual(quiet + 4);
            // Each online restarts the backoff: the attempt at once, then 1, 2, 4, 8 and 16 s apart.
            expect(online).toBeLessThanOrEqual(quiet + 4 * 5);
        });

        it.each(['online', 'visible'] as const)('retries SSE once from the polling fallback on %s', async (reason) => {
            const browser = stubBrowserPage();
            const harness = createHarness();
            const { abort } = await start(harness.client);
            await failInARow(11);
            const before = connections();
            const polls = harness.pollSince.length;
            expect(polls).toBe(1);

            if (reason === 'online') browser.goOnline();
            else browser.setVisibility('visible');
            await settle(WAKE_JITTER_CEILING_MS);
            expect(connections()).toBe(before + 1);

            // Still blocked: polling resumes at once rather than after another round of backoff.
            failLatest();
            await settle();
            expect(harness.pollSince.length).toBe(polls + 1);
            await settle(BACKOFF_CEILING_MS);
            expect(connections()).toBe(before + 1);
            // The scheduled retry still comes 60 s after the fallback began.
            await settle(20_000);
            expect(connections()).toBe(before + 2);
            abort.abort();
        });

        it('starts a new backoff after a connection that delivered something new, however short', async () => {
            const harness = createHarness();
            harness.setHistory([{ t: AgentMessageType.UPDATE, m: 'history', ts: 1000 }]);
            const received: string[] = [];
            const { abort } = await start(harness.client, (message) => received.push(message.message));

            for (let i = 1; i <= 12; i++) {
                const connection = FakeEventSource.instances[connections() - 1];
                connection.onopen?.(new Event('open'));
                connection.emit({ t: AgentMessageType.UPDATE, m: `new-${i}`, ts: 1000 + i });
                connection.fail();
                await settle(1200);
                expect(connections()).toBe(i + 1);
            }
            expect(received).toHaveLength(13);
            abort.abort();
        });

        it('keeps backing off when a connection only replays messages', async () => {
            const harness = createHarness();
            const replayed: CompactMessage = { t: AgentMessageType.UPDATE, m: 'history', ts: 1000 };
            harness.setHistory([replayed]);
            const { abort } = await start(harness.client);

            for (let elapsed = 0; elapsed < 60_000; elapsed += 100) {
                const connection = FakeEventSource.instances[connections() - 1];
                if (connection.readyState !== FakeEventSource.CLOSED) {
                    connection.onopen?.(new Event('open'));
                    connection.emit(replayed);
                    connection.fail();
                }
                await settle(100);
            }
            // At 0, 1, 3, 7, 15 and 31 s, before jitter.
            expect(connections()).toBe(6);
            abort.abort();
        });

        it.each(['abort', 'exit', 'terminal', 'no credential', 'aborted before', 'history end'] as const)(
            'leaves no listener behind: %s',
            async (kind) => {
                const browser = stubBrowserPage();
                const harness = createHarness();
                const end: CompactMessage = { t: AgentMessageType.COMPLETE, m: 'done', w: 'main', ts: 2000 };
                if (kind === 'history end') harness.setHistory([end]);
                if (kind === 'no credential') harness.client.withAuthCallback(async () => '');
                const abort = new AbortController();
                if (kind === 'aborted before') abort.abort();
                const done = harness.client.agents.streamMessages(
                    AGENT_RUN_ID,
                    (_message, exit) => {
                        if (kind === 'exit') exit?.(null);
                    },
                    undefined,
                    abort.signal,
                );
                const settled = done.catch(() => 'rejected');
                await settle();
                if (kind === 'abort' || kind === 'exit' || kind === 'terminal') {
                    expect(browser.listeners.size).toBe(2);
                    failLatest();
                    await settle(1200);
                }
                if (kind === 'abort') abort.abort();
                if (kind === 'exit') {
                    FakeEventSource.instances[1].emit({ t: AgentMessageType.UPDATE, m: 'live', ts: Date.now() + 1 });
                }
                if (kind === 'terminal') FakeEventSource.instances[1].emit({ ...end, ts: Date.now() + 1 });

                expect(await settled).toBe(kind === 'no credential' ? 'rejected' : null);
                expect(browser.listeners.size).toBe(0);
                expect(vi.getTimerCount()).toBe(0);
            },
        );

        it('streams where window and document exist without events, as in React Native', async () => {
            vi.stubGlobal('window', {});
            vi.stubGlobal('document', undefined);
            const { abort, done } = await start(createHarness().client);
            expect(connections()).toBe(1);
            abort.abort();
            await expect(done).resolves.toBeNull();
        });
    });
});
