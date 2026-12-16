import { ApiVersions, ExecutionRunStatus } from '@vertesia/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VertesiaClient } from './client.js';
import { EventSourceProvider, eventSourceInitFor, executeInteractionByName, openEventSource } from './execute.js';

class TestEventSource extends EventTarget {
    static instances: TestEventSource[] = [];
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 2;
    readyState = 1;
    close = vi.fn();
    constructor(public url: string) {
        super();
        TestEventSource.instances.push(this);
    }
    emit(type: string, data: unknown) {
        this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
    }
}

afterEach(() => {
    TestEventSource.instances = [];
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

/** A run as Studio answers it. */
function runResponse(status: ExecutionRunStatus, extra: Record<string, unknown> = {}) {
    return new Response(JSON.stringify({ id: 'run', status, ...extra }));
}

describe('interaction streaming completion', () => {
    it('rejects a terminal stream error instead of hanging', async () => {
        vi.stubGlobal('EventSource', TestEventSource);
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://api.example.com',
            apikey: 'test-token',
            fetch: vi.fn(async () => runResponse(ExecutionRunStatus.created)),
        });
        const promise = client.interactions.execute('image-interaction', {}, vi.fn());
        const rejected = expect(promise).rejects.toThrow('stream closed before completion');
        await vi.waitFor(() => expect(TestEventSource.instances).toHaveLength(1));
        const sse = TestEventSource.instances[0];
        sse.readyState = TestEventSource.CLOSED;
        sse.dispatchEvent(new Event('error'));
        await rejected;
        expect(sse.close).toHaveBeenCalledOnce();
    });
    it.each(['execute', 'executeByName'] as const)(
        'reads the run, never streaming it again, after a transient error before open through %s',
        async (method) => {
            vi.useFakeTimers();
            vi.stubGlobal('EventSource', TestEventSource);
            // The stream request reached Studio, which starts the run, but the browser never saw `open`.
            const statuses = [ExecutionRunStatus.created, ExecutionRunStatus.processing];
            const client = new VertesiaClient({
                serverUrl: 'https://api.example.com',
                storeUrl: 'https://api.example.com',
                apikey: 'test-token',
                fetch: vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
                    const method = input instanceof Request ? input.method : (init?.method ?? 'GET');
                    if (method !== 'GET') return runResponse(ExecutionRunStatus.created);
                    return runResponse(statuses.shift() ?? ExecutionRunStatus.completed, {
                        result: [{ type: 'image', value: 's3://bucket/image.jpg' }],
                    });
                }),
            });
            const onChunk = vi.fn();
            const promise = client.interactions[method]('image-interaction', {}, onChunk);
            await vi.waitFor(() => expect(TestEventSource.instances).toHaveLength(1));
            const first = TestEventSource.instances[0];
            first.readyState = TestEventSource.CONNECTING;
            first.dispatchEvent(new Event('error'));
            // The browser's own reconnect is stopped: a second stream request could reach an older Studio revision.
            expect(first.close).toHaveBeenCalledOnce();
            await vi.advanceTimersByTimeAsync(10_000);

            const result = await promise;
            expect(result.status).toBe(ExecutionRunStatus.completed);
            expect(result.result.images()).toEqual(['s3://bucket/image.jpg']);
            expect(TestEventSource.instances).toHaveLength(1);
            expect(onChunk).not.toHaveBeenCalled();
        },
    );
    it('reads the run instead of streaming it again after an opened stream is lost', async () => {
        vi.stubGlobal('EventSource', TestEventSource);
        const runReads: string[] = [];
        const runVersions: (string | null)[] = [];
        const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
            const url = String(input instanceof Request ? input.url : input);
            if ((init?.method ?? 'GET') === 'GET' && url.includes('/runs/run')) {
                runReads.push(url);
                runVersions.push(
                    (input instanceof Request ? input.headers : new Headers(init?.headers)).get('x-api-version'),
                );
                const status = runReads.length < 2 ? ExecutionRunStatus.processing : ExecutionRunStatus.completed;
                return new Response(
                    JSON.stringify({ id: 'run', status, result: [{ type: 'image', value: 's3://bucket/image.jpg' }] }),
                );
            }
            return new Response(JSON.stringify({ id: 'run', status: ExecutionRunStatus.created }));
        });
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://api.example.com',
            apikey: 'test-token',
            fetch,
        });
        // An app pinned to the blob-storage version would otherwise read stored media URIs, not the stream's.
        client.withApiVersion(ApiVersions.MEDIA_BLOB_STORAGE_V1);
        const onChunk = vi.fn();
        const promise = client.interactions.execute('image-interaction', {}, onChunk);
        await vi.waitFor(() => expect(TestEventSource.instances).toHaveLength(1));
        const sse = TestEventSource.instances[0];
        sse.dispatchEvent(new Event('open'));
        sse.emit('message', 'first chunk');
        sse.readyState = TestEventSource.CONNECTING;
        sse.dispatchEvent(new Event('error'));

        const result = await promise;
        expect(sse.close).toHaveBeenCalledOnce();
        // The server refuses to stream a started run twice, and its refusal used to fail the run.
        expect(TestEventSource.instances).toHaveLength(1);
        expect(runReads).toHaveLength(2);
        expect(runVersions).toEqual([
            String(ApiVersions.COMPLETION_RESULT_V1),
            String(ApiVersions.COMPLETION_RESULT_V1),
        ]);
        expect(result.status).toBe(ExecutionRunStatus.completed);
        expect(result.result.images()).toEqual(['s3://bucket/image.jpg']);
        expect(onChunk).toHaveBeenCalledExactlyOnceWith('first chunk');
    }, 10_000);
    it.each([
        ['a lost connection', TestEventSource.CONNECTING],
        ['a refused second stream', TestEventSource.CLOSED],
    ])(
        'reads a run the server already started after %s before open, instead of streaming it again',
        async (_case, state) => {
            vi.stubGlobal('EventSource', TestEventSource);
            const runStatuses = [
                ExecutionRunStatus.processing,
                ExecutionRunStatus.processing,
                ExecutionRunStatus.completed,
            ];
            const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
                const url = String(input instanceof Request ? input.url : input);
                const method = input instanceof Request ? input.method : (init?.method ?? 'GET');
                if (method === 'GET' && url.includes('/runs/run')) {
                    const status = runStatuses.shift() ?? ExecutionRunStatus.completed;
                    return new Response(
                        JSON.stringify({ id: 'run', status, result: [{ type: 'text', value: 'done' }] }),
                    );
                }
                return new Response(JSON.stringify({ id: 'run', status: ExecutionRunStatus.created }));
            });
            const client = new VertesiaClient({
                serverUrl: 'https://api.example.com',
                storeUrl: 'https://api.example.com',
                apikey: 'test-token',
                fetch,
            });
            const promise = client.interactions.execute('text-interaction', {}, vi.fn());
            await vi.waitFor(() => expect(TestEventSource.instances).toHaveLength(1));
            // Studio accepted the stream and started the run, but the browser never saw `open`.
            const sse = TestEventSource.instances[0];
            sse.readyState = state;
            sse.dispatchEvent(new Event('error'));

            const result = await promise;
            expect(result.status).toBe(ExecutionRunStatus.completed);
            expect(TestEventSource.instances).toHaveLength(1);
        },
        10_000,
    );
    it('never reopens the stream of a run that is still created', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('EventSource', TestEventSource);
        const statuses = [ExecutionRunStatus.created, ExecutionRunStatus.created, ExecutionRunStatus.processing];
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://api.example.com',
            apikey: 'test-token',
            fetch: vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
                const method = input instanceof Request ? input.method : (init?.method ?? 'GET');
                if (method !== 'GET') return runResponse(ExecutionRunStatus.created);
                return runResponse(statuses.shift() ?? ExecutionRunStatus.completed, {
                    result: [{ type: 'text', value: 'done' }],
                });
            }),
        });
        const promise = client.interactions.execute('text-interaction', {}, vi.fn());
        await vi.waitFor(() => expect(TestEventSource.instances).toHaveLength(1));
        const sse = TestEventSource.instances[0];
        sse.readyState = TestEventSource.CONNECTING;
        sse.dispatchEvent(new Event('error'));
        // The first request reaches Studio late and starts the run: its result is read, nothing reopened.
        await vi.advanceTimersByTimeAsync(10_000);
        await expect(promise).resolves.toMatchObject({ status: ExecutionRunStatus.completed });
        expect(TestEventSource.instances).toHaveLength(1);
    });
    it('fails, without a second stream, when nothing starts the run', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('EventSource', TestEventSource);
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://api.example.com',
            apikey: 'test-token',
            fetch: vi.fn(async () => runResponse(ExecutionRunStatus.created)),
        });
        const promise = client.interactions.execute('text-interaction', {}, vi.fn());
        const rejected = expect(promise).rejects.toThrow('closed before the run started');
        await vi.waitFor(() => expect(TestEventSource.instances).toHaveLength(1));
        TestEventSource.instances[0].readyState = TestEventSource.CONNECTING;
        TestEventSource.instances[0].dispatchEvent(new Event('error'));
        await vi.advanceTimersByTimeAsync(30_000);
        await rejected;
        expect(TestEventSource.instances).toHaveLength(1);
    });
    it.each(['execute', 'executeByName'] as const)('returns enhanced image results through %s', async (method) => {
        vi.stubGlobal('EventSource', TestEventSource);
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://api.example.com',
            apikey: 'test-token',
            fetch: vi.fn(async () => runResponse(ExecutionRunStatus.created)),
        });
        const onChunk = vi.fn();
        const promise = client.interactions[method]('image-interaction', {}, onChunk);
        await vi.waitFor(() => expect(TestEventSource.instances).toHaveLength(1));
        const sse = TestEventSource.instances[0];
        sse.emit('message', 'chunk');
        sse.emit('close', {
            id: 'run',
            status: ExecutionRunStatus.completed,
            result: [{ type: 'image', value: 's3://bucket/image.jpg' }],
        });

        const result = await promise;
        expect(result.status).toBe(ExecutionRunStatus.completed);
        expect(result.result.images()).toEqual(['s3://bucket/image.jpg']);
        expect(onChunk).toHaveBeenCalledWith('chunk');
        expect(sse.close).toHaveBeenCalledOnce();
    });

    it.each(['execute', 'executeByName'] as const)('preserves final failure through %s', async (method) => {
        vi.stubGlobal('EventSource', TestEventSource);
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://api.example.com',
            apikey: 'test-token',
            fetch: vi.fn(async () => runResponse(ExecutionRunStatus.created)),
        });
        const promise = client.interactions[method]('image-interaction', {}, vi.fn());
        await vi.waitFor(() => expect(TestEventSource.instances).toHaveLength(1));
        TestEventSource.instances[0].emit('close', {
            id: 'run',
            status: ExecutionRunStatus.failed,
            error: { code: 'generation_error', message: 'generation failed' },
        });
        await expect(promise).resolves.toMatchObject({
            status: ExecutionRunStatus.failed,
            error: { message: 'generation failed' },
        });
    });
});

describe('executeInteractionByName', () => {
    it('forwards private per-request headers without placing them in the execution payload', async () => {
        const post = vi.fn().mockResolvedValue({ id: 'run-1', status: 'completed' });
        const client = { post } as unknown as VertesiaClient;

        await executeInteractionByName(client, 'sys:test', { data: { message: 'hello' } }, undefined, {
            headers: { 'x-vertesia-required-tool-name': 'app_workspace_init' },
        });

        expect(post).toHaveBeenCalledWith(
            '/api/v1/execute',
            expect.objectContaining({
                headers: { 'x-vertesia-required-tool-name': 'app_workspace_init' },
                payload: expect.not.objectContaining({ required_tool_name: expect.anything() }),
            }),
        );
    });
});

describe('executeInteractionByName request options', () => {
    function mockClient() {
        const post = vi.fn().mockResolvedValue({ id: 'run-1', status: 'completed' });
        return { post, client: { post } as unknown as VertesiaClient };
    }

    it('forwards the typed execute query', async () => {
        const { post, client } = mockClient();

        await executeInteractionByName(client, 'sys:test', {}, undefined, { query: { include_prompt: false } });

        expect(post).toHaveBeenCalledWith(
            '/api/v1/execute',
            expect.objectContaining({ query: { include_prompt: false } }),
        );
    });

    it('keeps the long execution timeout when none is given', async () => {
        const { post, client } = mockClient();

        await executeInteractionByName(client, 'sys:test', {});

        expect(post.mock.calls[0][1].timeoutMs).toEqual(expect.any(Number));
        expect(post.mock.calls[0][1].timeoutMs).toBeGreaterThan(0);
    });

    it.each([null, false, 0, 5_000] as const)('honours an explicit timeoutMs of %s', async (timeoutMs) => {
        const { post, client } = mockClient();

        await executeInteractionByName(client, 'sys:test', {}, undefined, { timeoutMs });

        expect(post.mock.calls[0][1].timeoutMs).toBe(timeoutMs);
    });

    it('rejects options the method cannot honour at compile time', () => {
        const { client } = mockClient();
        const calls = [
            // @ts-expect-error the method parses the JSON execution result itself
            () => executeInteractionByName(client, 'sys:test', {}, undefined, { reader: 'sse' }),
            // @ts-expect-error the method serializes the payload it builds
            () => executeInteractionByName(client, 'sys:test', {}, undefined, { jsonPayload: false }),
            // @ts-expect-error the query is the published execute query, so a misspelt parameter fails
            () => executeInteractionByName(client, 'sys:test', {}, undefined, { query: { include_promt: false } }),
        ];
        expect(calls).toHaveLength(3);
    });
});

describe('executeInteractionAsync retries', () => {
    /** A client whose own policy retries POST; the server fails the first attempt with a retryable 503. */
    function createRetryingClient(bodies: string[], idempotencyKeys = false) {
        let attempt = 0;
        return new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://api.example.com',
            apikey: 'test-token',
            retryPolicy: { attempts: 3, methods: ['POST'], baseDelayMs: 0, jitter: false, idempotencyKeys },
            fetch: vi.fn(async (input: RequestInfo) => {
                bodies.push(input instanceof Request ? await input.text() : '');
                attempt++;
                return attempt === 1
                    ? new Response('unavailable', { status: 503 })
                    : Response.json({ workflowId: 'wf', runId: 'run', agentRunId: 'agent-run' });
            }),
        });
    }

    it('never replays an unkeyed conversation, which starts an agent run', async () => {
        const bodies: string[] = [];
        const client = createRetryingClient(bodies);

        await expect(
            client.interactions.executeAsync({ type: 'conversation', interaction: 'sys:GeneralAgent' }),
        ).rejects.toMatchObject({ status: 503 });
        expect(bodies).toHaveLength(1);
    });

    it('retries a keyed conversation with the same body and key', async () => {
        const bodies: string[] = [];
        const client = createRetryingClient(bodies);

        await client.interactions.executeAsync({
            type: 'conversation',
            interaction: 'sys:GeneralAgent',
            idempotency_key: 'key-1',
        });
        expect(bodies).toHaveLength(2);
        expect(bodies[1]).toBe(bodies[0]);
    });

    it('keys and retries an unkeyed conversation when the policy sends idempotency keys', async () => {
        const bodies: string[] = [];
        const client = createRetryingClient(bodies, true);

        await client.interactions.executeAsync({ type: 'conversation', interaction: 'sys:GeneralAgent' });
        expect(bodies).toHaveLength(2);
        expect(bodies[1]).toBe(bodies[0]);
        expect(JSON.parse(bodies[0] ?? '{}').idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('keeps the client policy for an interaction execution', async () => {
        const bodies: string[] = [];
        const client = createRetryingClient(bodies);

        await client.interactions.executeAsync({ type: 'interaction', interaction: 'Summarize' });
        expect(bodies).toHaveLength(2);
    });
});

describe('eventSourceInitFor', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("sends the client's own headers with a stream request, but not the ones the stream sets itself", async () => {
        const fetch = vi.fn(async () => new Response(''));
        vi.stubGlobal('fetch', fetch);
        const init = eventSourceInitFor(await EventSourceProvider(), {
            accept: 'application/json',
            'accept-encoding': 'br',
            authorization: 'Bearer token',
            'user-agent': 'my-agent/1.0',
            'x-custom': 'value',
        }) as unknown as { fetch: (url: string, init: { headers: Record<string, string> }) => Promise<Response> };

        await init.fetch('https://api.test/stream', { headers: { Accept: 'text/event-stream' } });

        expect(fetch).toHaveBeenCalledWith(new URL('https://api.test/stream'), {
            headers: { 'user-agent': 'my-agent/1.0', 'x-custom': 'value', Accept: 'text/event-stream' },
            redirect: 'manual',
        });
    });

    it('follows a redirect within the origin with the headers, and to another origin without them', async () => {
        const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
        const fetch = vi
            .fn()
            .mockResolvedValueOnce(redirect('/moved'))
            .mockResolvedValueOnce(redirect('https://other.test/stream'))
            .mockResolvedValueOnce(new Response('data: x'));
        vi.stubGlobal('fetch', fetch);
        const init = eventSourceInitFor(await EventSourceProvider(), { 'x-custom': 'secret' }) as unknown as {
            fetch: (url: string, init: { headers: Record<string, string> }) => Promise<Response>;
        };

        const response = await init.fetch('https://api.test/stream', { headers: { Accept: 'text/event-stream' } });

        expect(response.status).toBe(200);
        expect(fetch.mock.calls.map(([url, request]) => [String(url), request.headers])).toEqual([
            ['https://api.test/stream', { 'x-custom': 'secret', Accept: 'text/event-stream' }],
            ['https://api.test/moved', { 'x-custom': 'secret', Accept: 'text/event-stream' }],
            ['https://other.test/stream', { Accept: 'text/event-stream' }],
        ]);
    });

    it("leaves the options of any global EventSource as they were: a browser's own, or a polyfill installed", async () => {
        const packaged = await EventSourceProvider();
        vi.stubGlobal('EventSource', TestEventSource);
        const installed = await EventSourceProvider();

        expect(installed).toBe(TestEventSource);
        expect(eventSourceInitFor(installed, { 'x-custom': 'secret' })).toBeUndefined();
        vi.stubGlobal('EventSource', packaged);
        expect(eventSourceInitFor(packaged, { 'x-custom': 'secret' })).toBeUndefined();
        vi.unstubAllGlobals();
        expect(eventSourceInitFor(packaged, { 'x-custom': 'secret' })).toHaveProperty('fetch');
    });

    it('returns a 300 as it is, and refuses a redirect out of HTTP(S), as fetch does', async () => {
        const fetch = vi
            .fn()
            .mockResolvedValueOnce(new Response(null, { status: 300, headers: { location: '/choice' } }))
            .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'data:text/plain,x' } }));
        vi.stubGlobal('fetch', fetch);
        const init = eventSourceInitFor(await EventSourceProvider(), {}) as unknown as {
            fetch: (url: string, init: { headers: Record<string, string> }) => Promise<Response>;
        };

        expect((await init.fetch('https://api.test/stream', { headers: {} })).status).toBe(300);
        await expect(init.fetch('https://api.test/stream', { headers: {} })).rejects.toThrow('not HTTP(S)');
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('calls a global EventSource with the URL alone, so that its own defaults apply', () => {
        const calls: unknown[][] = [];
        class Installed {
            constructor(...args: unknown[]) {
                calls.push(args);
            }
        }
        openEventSource(Installed as unknown as typeof EventSource, 'https://api.test/stream', { 'x-custom': 'x' });
        expect(calls).toEqual([['https://api.test/stream']]);
    });

    it('releases a redirect response it refuses to follow', async () => {
        const cancel = vi.fn(async () => undefined);
        const refused = new Response('moved', { status: 302, headers: { location: 'ftp://elsewhere.test/' } });
        Object.defineProperty(refused, 'body', { value: { cancel } });
        vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(refused));
        const init = eventSourceInitFor(await EventSourceProvider(), {}) as unknown as {
            fetch: (url: string, init: { headers: Record<string, string> }) => Promise<Response>;
        };

        await expect(init.fetch('https://api.test/stream', { headers: {} })).rejects.toThrow('not HTTP(S)');
        expect(cancel).toHaveBeenCalled();
    });
});
