import type { AgentRunDetailsStreamEvent } from '@vertesia/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VertesiaClient } from '../client.js';
import type { ManagedEventSourceStatus } from '../managed-sse.js';

const AGENT_RUN_ID = 'run-details-1';
const STORE_URL = 'https://store.example.test';

class FakeDetailsEventSource {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 2;

    static instances: FakeDetailsEventSource[] = [];
    static urls: string[] = [];

    readonly url: string;
    readonly withCredentials = false;
    readyState = FakeDetailsEventSource.CONNECTING;
    onopen: ((event: Event) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;

    private listeners = new Map<string, Set<(event: Event) => void>>();

    constructor(url: string) {
        this.url = url;
        FakeDetailsEventSource.urls.push(url);
        FakeDetailsEventSource.instances.push(this);
    }

    close() {
        this.readyState = FakeDetailsEventSource.CLOSED;
    }

    addEventListener(type: string, listener: (event: Event) => void) {
        let bucket = this.listeners.get(type);
        if (!bucket) {
            bucket = new Set();
            this.listeners.set(type, bucket);
        }
        bucket.add(listener);
    }

    removeEventListener(type: string, listener: (event: Event) => void) {
        this.listeners.get(type)?.delete(listener);
    }

    dispatchEvent() {
        return true;
    }

    open() {
        this.readyState = FakeDetailsEventSource.OPEN;
        this.onopen?.(new Event('open'));
    }

    emitEvent(type: 'history' | 'control' | 'error', data: unknown, lastEventId = '') {
        const event = { data: JSON.stringify(data), lastEventId } as MessageEvent;
        for (const listener of this.listeners.get(type) ?? []) {
            listener(event);
        }
    }

    /** A dropped connection. EventSource fires error listeners without data, then onerror, and stays CONNECTING. */
    fail() {
        this.readyState = FakeDetailsEventSource.CONNECTING;
        this.emitError(new Event('error'));
    }

    /**
     * A response that is not a stream leaves EventSource CLOSED. The `eventsource` package puts the HTTP status
     * in `code`; browsers give nothing.
     */
    refuse(code?: number) {
        this.readyState = FakeDetailsEventSource.CLOSED;
        this.emitError(Object.assign(new Event('error'), code === undefined ? {} : { code }));
    }

    private emitError(event: Event) {
        for (const listener of this.listeners.get('error') ?? []) {
            listener(event);
        }
        this.onerror?.(event);
    }
}

async function settle(ms = 0) {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 20; i++) {
        await Promise.resolve();
    }
}

function createClient(fetchImpl: typeof fetch = vi.fn<typeof fetch>()) {
    const issuedTokens: string[] = [];
    const client = new VertesiaClient({
        serverUrl: 'https://studio.example.test',
        storeUrl: STORE_URL,
        fetch: fetchImpl,
    });
    client.withAuthCallback(async () => {
        const token = `token-${issuedTokens.length + 1}`;
        issuedTokens.push(token);
        return `Bearer ${token}`;
    });
    return { client, issuedTokens };
}

describe('AgentsApi.streamRunDetails', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        FakeDetailsEventSource.instances = [];
        FakeDetailsEventSource.urls = [];
        vi.stubGlobal('EventSource', FakeDetailsEventSource);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('preserves default backwards-compatible query parameters and resolves on control done', async () => {
        const { client } = createClient();
        const received: AgentRunDetailsStreamEvent[] = [];

        const promise = client.agents.streamRunDetails(AGENT_RUN_ID, (event) => received.push(event));
        await settle();

        expect(FakeDetailsEventSource.urls).toHaveLength(1);
        const url = new URL(FakeDetailsEventSource.urls[0]);
        expect(url.pathname).toBe(`/api/v1/agents/${AGENT_RUN_ID}/details/stream`);
        expect(url.searchParams.get('access_token')).toBe('token-1');
        expect(url.searchParams.has('skip_history')).toBe(false);
        expect(url.searchParams.has('signals_only')).toBe(false);
        expect(url.searchParams.has('last_event_id')).toBe(false);

        const sse = FakeDetailsEventSource.instances[0];
        sse.open();
        sse.emitEvent(
            'history',
            {
                runId: 'run-a',
                event: {
                    event_id: 1,
                    event_time: '2026-01-01T00:00:00.000Z',
                    event_type: 'EVENT_TYPE_WORKFLOW_EXECUTION_STARTED',
                    attempt: 0,
                },
            },
            'run-a:1',
        );
        sse.emitEvent('control', { type: 'done' }, 'run-a:2');

        await expect(promise).resolves.toBeUndefined();
        expect(received).toHaveLength(2);
        expect(received[0].type).toBe('history');
        expect(received[1]).toEqual({ type: 'control', data: { type: 'done' } });
        expect(sse.readyState).toBe(FakeDetailsEventSource.CLOSED);
    });

    it('sends skip_history and signals_only query parameters and reports open/status transitions', async () => {
        const { client } = createClient();
        const statuses: ManagedEventSourceStatus[] = [];
        const opens: boolean[] = [];
        const abort = new AbortController();

        const promise = client.agents.streamRunDetails(AGENT_RUN_ID, undefined, abort.signal, {
            skipHistory: true,
            signalsOnly: true,
            onOpen: ({ isReconnect }) => opens.push(isReconnect),
            onStatus: (status) => statuses.push(status),
        });
        await settle();

        const url = new URL(FakeDetailsEventSource.urls[0]);
        expect(url.searchParams.get('skip_history')).toBe('true');
        expect(url.searchParams.get('signals_only')).toBe('true');
        expect(url.searchParams.has('last_event_id')).toBe(false);

        FakeDetailsEventSource.instances[0].open();
        expect(opens).toEqual([false]);
        expect(statuses).toEqual(['connecting', 'open']);

        abort.abort();
        await expect(promise).resolves.toBeUndefined();
        expect(statuses).toEqual(['connecting', 'open', 'closed']);
    });

    it('reconnects with a fresh auth token and last_event_id after a drop without replaying seen events', async () => {
        const { client } = createClient();
        const received: AgentRunDetailsStreamEvent[] = [];
        const statuses: ManagedEventSourceStatus[] = [];
        const opens: boolean[] = [];

        const promise = client.agents.streamRunDetails(AGENT_RUN_ID, (event) => received.push(event), undefined, {
            skipHistory: true,
            signalsOnly: true,
            maxReconnectAttempts: 10,
            baseReconnectDelayMs: 100,
            maxReconnectDelayMs: 500,
            onOpen: ({ isReconnect }) => opens.push(isReconnect),
            onStatus: (status) => statuses.push(status),
        });
        await settle();

        const first = FakeDetailsEventSource.instances[0];
        first.open();
        first.emitEvent(
            'history',
            {
                event: {
                    event_id: 301,
                    event_time: '2026-01-01T00:00:01.000Z',
                    event_type: 'EVENT_TYPE_ACTIVITY_TASK_COMPLETED',
                    attempt: 0,
                },
            },
            'run-4:301',
        );

        // Simulate transient connection drop.
        first.fail();
        expect(statuses).toEqual(['connecting', 'open', 'reconnecting']);

        await settle(200);
        expect(FakeDetailsEventSource.instances).toHaveLength(2);
        const reconnectUrl = new URL(FakeDetailsEventSource.urls[1]);
        expect(reconnectUrl.searchParams.get('access_token')).toBe('token-2');
        expect(reconnectUrl.searchParams.get('skip_history')).toBe('true');
        expect(reconnectUrl.searchParams.get('signals_only')).toBe('true');
        expect(reconnectUrl.searchParams.get('last_event_id')).toBe('run-4:301');

        const second = FakeDetailsEventSource.instances[1];
        second.open();
        expect(opens).toEqual([false, true]);
        expect(statuses).toEqual(['connecting', 'open', 'reconnecting', 'open']);

        second.emitEvent(
            'history',
            {
                event: {
                    event_id: 302,
                    event_time: '2026-01-01T00:00:02.000Z',
                    event_type: 'EVENT_TYPE_ACTIVITY_TASK_COMPLETED',
                    attempt: 0,
                },
            },
            'run-4:302',
        );
        second.emitEvent('control', { type: 'done' }, 'run-4:303');

        await expect(promise).resolves.toBeUndefined();
        expect(received.filter((e) => e.type === 'history')).toHaveLength(2);
    });

    it('falls back to runId:event_id and continueAsNew cursors when lastEventId is absent', async () => {
        const { client } = createClient();
        const abort = new AbortController();

        const promise = client.agents.streamRunDetails(AGENT_RUN_ID, undefined, abort.signal, {
            maxReconnectAttempts: 10,
            baseReconnectDelayMs: 50,
            maxReconnectDelayMs: 100,
        });
        await settle();

        const first = FakeDetailsEventSource.instances[0];
        first.open();
        first.emitEvent('control', { type: 'continueAsNew', newRunId: 'run-5' });
        first.fail();
        await settle(100);

        const secondUrl = new URL(FakeDetailsEventSource.urls[1]);
        expect(secondUrl.searchParams.get('last_event_id')).toBe('run-5:0');

        abort.abort();
        await expect(promise).resolves.toBeUndefined();
    });

    it.each([
        ['no options', undefined],
        ['options without maxReconnectAttempts', { skipHistory: true, signalsOnly: true }],
    ])('rejects on the first connection error with %s', async (_label, options) => {
        const { client, issuedTokens } = createClient();

        const promise = client.agents.streamRunDetails(AGENT_RUN_ID, undefined, undefined, options);
        const rejection = expect(promise).rejects.toThrow('SSE connection failed for details stream');
        await settle();
        FakeDetailsEventSource.instances[0].open();
        FakeDetailsEventSource.instances[0].fail();
        await rejection;

        await settle(600_000);
        expect(FakeDetailsEventSource.instances).toHaveLength(1);
        expect(issuedTokens).toHaveLength(1);
    });

    it('rejects once the opted-in reconnect attempts are used up', async () => {
        const { client } = createClient();

        const promise = client.agents.streamRunDetails(AGENT_RUN_ID, undefined, undefined, {
            maxReconnectAttempts: 2,
            baseReconnectDelayMs: 100,
        });
        const rejection = expect(promise).rejects.toThrow('SSE connection failed for details stream');
        for (let attempt = 0; attempt < 3; attempt++) {
            await settle(1000);
            expect(FakeDetailsEventSource.instances).toHaveLength(attempt + 1);
            FakeDetailsEventSource.instances[attempt].fail();
        }
        await rejection;
        await settle(600_000);
        expect(FakeDetailsEventSource.instances).toHaveLength(3);
    });

    describe.each([
        ['reported by the EventSource', true],
        ['read by a probe when the EventSource hides it', false],
    ])('HTTP status %s', (_label, exposesStatus) => {
        /** Refuses the stream with `status`, as Node (status exposed) or a browser (status hidden) reports it. */
        async function refuseWith(status: number, afterDrop = false) {
            const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status }));
            const { client } = createClient(fetchImpl);
            const abort = new AbortController();
            const promise = client.agents.streamRunDetails(AGENT_RUN_ID, undefined, abort.signal, {
                maxReconnectAttempts: 10,
                baseReconnectDelayMs: 100,
            });
            const outcome = promise.then(
                () => 'resolved' as const,
                (error: unknown) => error,
            );
            await settle();
            if (afterDrop) {
                FakeDetailsEventSource.instances[0].open();
                FakeDetailsEventSource.instances[0].fail();
                await settle(200);
            }
            const connections = FakeDetailsEventSource.instances.length;
            FakeDetailsEventSource.instances[connections - 1].refuse(exposesStatus ? status : undefined);
            await settle(1000);
            return { abort, connections, fetchImpl, outcome };
        }

        it.each([400, 401, 403, 404, 410])('rejects on %i without a retry', async (status) => {
            const { connections, fetchImpl, outcome } = await refuseWith(status);
            await expect(outcome).resolves.toMatchObject({
                message: `SSE connection failed for details stream (HTTP ${status})`,
                status,
            });
            expect(connections).toBe(1);
            await settle(600_000);
            expect(FakeDetailsEventSource.instances).toHaveLength(1);
            expect(fetchImpl).toHaveBeenCalledTimes(exposesStatus ? 0 : 1);
        });

        it('rejects on a 403 met while reconnecting', async () => {
            const { connections, outcome } = await refuseWith(403, true);
            await expect(outcome).resolves.toMatchObject({ status: 403 });
            expect(connections).toBe(2);
            await settle(600_000);
            expect(FakeDetailsEventSource.instances).toHaveLength(2);
        });

        it.each([408, 425, 429, 500, 503])('retries on %i', async (status) => {
            const { abort, outcome } = await refuseWith(status);
            expect(FakeDetailsEventSource.instances).toHaveLength(2);
            abort.abort();
            await expect(outcome).resolves.toBe('resolved');
        });
    });

    it('releases the probe and retries when the refused stream is accepted again', async () => {
        const probes: AbortSignal[] = [];
        const { client } = createClient(
            vi.fn<typeof fetch>(async (_input, init) => {
                if (init?.signal) probes.push(init.signal);
                return new Response(new ReadableStream(), { status: 200 });
            }),
        );
        const abort = new AbortController();
        const promise = client.agents.streamRunDetails(AGENT_RUN_ID, undefined, abort.signal, {
            maxReconnectAttempts: 10,
            baseReconnectDelayMs: 100,
        });
        await settle();
        FakeDetailsEventSource.instances[0].refuse();
        await settle(200);
        expect(probes.map((probe) => probe.aborted)).toEqual([true]);
        expect(FakeDetailsEventSource.instances).toHaveLength(2);
        abort.abort();
        await expect(promise).resolves.toBeUndefined();
    });

    it('rejects without a retry when the token refresh is refused while reconnecting', async () => {
        const { client } = createClient();
        const promise = client.agents.streamRunDetails(AGENT_RUN_ID, undefined, undefined, {
            maxReconnectAttempts: 10,
            baseReconnectDelayMs: 100,
        });
        const rejection = expect(promise).rejects.toMatchObject({ status: 401 });
        await settle();
        client.withAuthCallback(async () => {
            throw Object.assign(new Error('Unauthorized'), { status: 401 });
        });
        FakeDetailsEventSource.instances[0].fail();
        await settle(200);
        await rejection;
        expect(FakeDetailsEventSource.instances).toHaveLength(1);
    });

    it('rejects immediately when no auth token is available', async () => {
        const client = new VertesiaClient({
            serverUrl: 'https://studio.example.test',
            storeUrl: STORE_URL,
            fetch: vi.fn() as unknown as typeof fetch,
        });
        await expect(client.agents.streamRunDetails(AGENT_RUN_ID)).rejects.toThrow('No auth token available');
        expect(FakeDetailsEventSource.instances).toHaveLength(0);
    });
});
