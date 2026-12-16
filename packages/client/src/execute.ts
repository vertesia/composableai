import type { IRequestParams } from '@vertesia/api-fetch-client';
import {
    ApiVersions,
    type AsyncExecutionPayload,
    type AsyncExecutionResult,
    type ExecuteNamedInteractionQuery,
    ExecutionRunStatus,
    type InteractionExecutionPayload,
    type InteractionExecutionResult,
    type NamedInteractionExecutionPayload,
    type RateLimitRequestPayload,
    type RateLimitRequestResponse,
    VERSION_HEADER,
} from '@vertesia/common';
import type { VertesiaClient } from './client.js';
import { withIdempotencyKey } from './idempotency-key.js';

/**
 * Client-side timeout for a synchronous (non-streaming) interaction execution. The request blocks on
 * studio-server until the model finishes — and the LLM (e.g. image generation) can legitimately take
 * minutes — so the per-request timeout here is long, overriding any short client default. Override
 * via the VERTESIA_INTERACTION_TIMEOUT_MS env var.
 */
const INTERACTION_EXECUTION_TIMEOUT_MS = (() => {
    const raw = typeof process !== 'undefined' ? process.env?.VERTESIA_INTERACTION_TIMEOUT_MS : undefined;
    const parsed = raw ? Number.parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 30 * 60 * 1000; // 30 minutes
})();

/** Reading a run after its stream was lost: first wait, doubled up to the maximum. */
const RUN_POLL_INITIAL_DELAY_MS = 500;
const RUN_POLL_MAX_DELAY_MS = 5000;
/** Failed reads of the run in a row before giving up. */
const MAX_RUN_POLL_FAILURES = 5;
/**
 * How long a run whose stream never opened may stay `created` before the call fails: its stream request, if the
 * server received it, starts it within this time.
 */
const RUN_START_WAIT_MS = 15_000;

/**
 * Per-request options for a synchronous named-interaction execution: the request options this method
 * can honour, plus the published execute query.
 *
 * `reader` and `jsonPayload` are left out: the method parses the JSON execution result and serializes
 * the payload it builds, so either would break the call. `query` is the typed execute query instead of
 * a free-form record, so a misspelt parameter fails to compile rather than being ignored by the server.
 * With `onChunk`, the options apply to the initial request only; the stream that follows is a separate
 * connection.
 */
export type ExecuteInteractionRequestOptions = Omit<IRequestParams, 'reader' | 'jsonPayload' | 'query'> & {
    query?: ExecuteNamedInteractionQuery;
};

/** Client headers a stream request does not take: the stream sets its own `Accept`, and carries its token in the URL. */
const STREAM_REQUEST_OWN_HEADERS = new Set(['accept', 'accept-encoding', 'authorization', 'content-type']);

/** The statuses `fetch` follows (WHATWG Fetch, "redirect status"); any other is the response. */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** As many redirects as `fetch` follows itself (WHATWG Fetch, "HTTP-redirect fetch"). */
const MAX_STREAM_REDIRECTS = 20;

/** The `eventsource` package's class, once {@link EventSourceProvider} has loaded it for a runtime without its own. */
let packagedEventSource: typeof EventSource | undefined;

/**
 * The options of a stream a client opens with `EventSourceImpl` (from {@link EventSourceProvider}), so that its request
 * carries the client's headers (`withHeaders`, such as a `User-Agent`) like the client's other requests.
 *
 * Only the `eventsource` package this SDK loads where the runtime has no `EventSource` (a server) sends them, through
 * its `fetch` option. Any other `EventSource` gets no options (undefined), as before: a browser's own sends no headers, and a
 * polyfill a browser page or worker installs must keep following redirects itself, which it could not do here.
 *
 * The redirects of the stream are followed here, so that the client's headers, which may carry credentials, never
 * reach another origin than the one the client asked: `fetch` drops only `Authorization` when it crosses origins.
 */
export function eventSourceInitFor(
    EventSourceImpl: typeof EventSource,
    headers: Record<string, string>,
): EventSourceInit | undefined {
    // The fallback only while it is one: an application may install the same class as its global `EventSource`.
    const fallback = typeof globalThis.EventSource !== 'function';
    if (!fallback || !packagedEventSource || EventSourceImpl !== packagedEventSource) return undefined;
    const extra = Object.fromEntries(
        Object.entries(headers).filter(([name]) => !STREAM_REQUEST_OWN_HEADERS.has(name.toLowerCase())),
    );
    const init = {
        fetch: async (url: string | URL, request: { headers?: Record<string, string> } & RequestInit) => {
            const origin = new URL(url).origin;
            let target = new URL(url);
            for (let redirects = 0; ; redirects++) {
                const sameOrigin = target.origin === origin;
                const response = await globalThis.fetch(target, {
                    ...request,
                    headers: sameOrigin ? { ...extra, ...request.headers } : request.headers,
                    redirect: 'manual',
                });
                const location = response.headers.get('location');
                if (!REDIRECT_STATUSES.has(response.status) || !location) return response;
                // The redirect response is never returned: release its connection before going on or failing.
                await response.body?.cancel();
                const next = new URL(location, target);
                // As `fetch`: a redirect to another scheme than HTTP(S) is a network error.
                if (next.protocol !== 'http:' && next.protocol !== 'https:') {
                    throw new TypeError('The event stream redirected to a URL that is not HTTP(S)');
                }
                if (redirects >= MAX_STREAM_REDIRECTS)
                    throw new TypeError('The event stream redirected too many times');
                target = next;
            }
        },
    };
    return init as EventSourceInit;
}

/**
 * Opens the stream at `url` with the client's `headers` ({@link eventSourceInitFor}). Any other `EventSource` than the
 * SDK's fallback is called with the URL alone, as before, so that its own defaults apply.
 */
export function openEventSource(
    EventSourceImpl: typeof EventSource,
    url: string,
    headers: Record<string, string>,
): EventSource {
    const init = eventSourceInitFor(EventSourceImpl, headers);
    return init ? new EventSourceImpl(url, init) : new EventSourceImpl(url);
}

export async function EventSourceProvider(): Promise<typeof EventSource> {
    if (typeof globalThis.EventSource === 'function') {
        return globalThis.EventSource;
    }
    packagedEventSource ??= (await import('eventsource')).EventSource as unknown as typeof EventSource;
    return packagedEventSource;
}
/**
 *
 * Execute an interaction and return a promise which will be resolved with the executed run when
 * the run completes or fails.
 * If the onChunk callback is passed then the streaming of the result is enabled.
 * The onChunk callback with be called with the next chunk of the result as soon as it is available.
 * When all chunks are received the function will return the resolved promise
 * @param id of the interaction to execute
 * @param payload InteractionExecutionPayload
 * @param onChunk callback to be called when the next chunk of the response is available
 */
export async function executeInteraction<P = unknown>(
    client: VertesiaClient,
    interactionId: string,
    payload: InteractionExecutionPayload = {},
    onChunk?: (chunk: string) => void,
): Promise<InteractionExecutionResult<P>> {
    const stream = !!onChunk;
    const response = await client.runs.create<P, P>(
        {
            ...payload,
            interaction: interactionId,
            stream,
        },
        // Synchronous interaction execution blocks on the model; keep a long client timeout.
        // (Streaming returns the run immediately, then streams over a separate channel — see below.)
        { timeoutMs: stream ? undefined : INTERACTION_EXECUTION_TIMEOUT_MS },
    );
    if (stream) {
        if (response.status === ExecutionRunStatus.failed) {
            return response;
        }
        return handleStreaming<P>(client, response.id, onChunk);
    }
    return response;
}

/**
 * Same as executeInteraction but uses the interaction name selector instead of the id.
 * A name selector is the interaction endpoint name suffixed with an optional tag or version which is starting with a `@` character.
 * The special `draft` tag is used to select the draft version of the interaction. If no tag or version is specified then the latest version is selected.
 * Examples of selectors:
 * - `ReviewContract` - select the latest version of the ReviewContract interaction
 * - `ReviewContract@1` - select the version 1 of the ReviewContract interaction
 * - `ReviewContract@draft` - select the draft version of the ReviewContract interaction
 * - `ReviewContract@fixed` - select the ReviewContract interaction which is tagged with 'fixed' tag.
 *
 * @param client
 * @param interaction
 * @param payload
 * @param onChunk
 * @param requestOptions request options, e.g. `{ query: { include_prompt: false } }` to omit the rendered prompt
 * @returns
 */
export async function executeInteractionByName<P = unknown>(
    client: VertesiaClient,
    interaction: string,
    payload: InteractionExecutionPayload = {},
    onChunk?: (chunk: string) => void,
    requestOptions?: ExecuteInteractionRequestOptions,
): Promise<InteractionExecutionResult<P>> {
    const stream = !!onChunk;
    const response = await client.post<InteractionExecutionResult<P>>('/api/v1/execute', {
        ...requestOptions,
        payload: {
            ...payload,
            interaction,
            stream,
        } as NamedInteractionExecutionPayload,
        // Synchronous interaction execution blocks on the model; keep a long client timeout. An explicit
        // timeout wins, including `null`, `false` or `0`, which disable it.
        timeoutMs:
            requestOptions?.timeoutMs !== undefined
                ? requestOptions.timeoutMs
                : stream
                  ? undefined
                  : INTERACTION_EXECUTION_TIMEOUT_MS,
    });
    if (stream) {
        if (response.status === ExecutionRunStatus.failed) {
            return response;
        }
        return handleStreaming<P>(client, response.id, onChunk);
    }
    return response;
}

function handleStreaming<P>(
    client: VertesiaClient,
    runId: string,
    onChunk: (chunk: string) => void,
): Promise<InteractionExecutionResult<P>> {
    return new Promise<InteractionExecutionResult<P>>((resolve, reject) => {
        void (async () => {
            try {
                const EventSourceImpl = await EventSourceProvider();
                // The server streams a run once, to the request that starts it, so a lost stream is never requested
                // again: a second request can reach a Studio revision without the atomic claim of a created run,
                // which could run it twice or mark it failed. A stream that opened has started the run, so its result
                // is read from the run. One that never reported `open` may have started it too (the server accepted
                // the request, the response was lost): its run is read until it starts and finishes, and the call
                // fails if nothing starts it. Chunks produced meanwhile are not delivered; the result is complete.
                const recover = async (opened: boolean, closed: boolean) => {
                    if (opened) return waitForRunResult<P>(client, runId).then(resolve, reject);
                    let run: InteractionExecutionResult<P> | undefined;
                    try {
                        run = await readRun<P>(client, runId);
                    } catch {
                        // Unknown: a refused stream stays refused, a lost connection is read again below.
                    }
                    if (run && run.status !== ExecutionRunStatus.created) {
                        return isFinished(run)
                            ? resolve(run)
                            : waitForRunResult<P>(client, runId).then(resolve, reject);
                    }
                    if (closed) {
                        // The server refused the stream of a run nobody started (an auth or a missing run).
                        return reject(new Error('Interaction result stream closed before completion'));
                    }
                    return waitForRunResult<P>(client, runId, RUN_START_WAIT_MS).then(resolve, reject);
                };
                const open = async () => {
                    const streamUrl = new URL(`${client.runs.baseUrl}/${runId}/stream`);
                    const bearerToken = client._auth ? await client._auth() : undefined;
                    if (!bearerToken) {
                        throw new Error('No auth token available');
                    }
                    streamUrl.searchParams.set('access_token', bearerToken.split(' ')[1]);

                    const sse = openEventSource(EventSourceImpl, streamUrl.href, client.headers);
                    let opened = false;
                    sse.addEventListener('open', () => {
                        opened = true;
                    });
                    sse.addEventListener('message', (ev) => {
                        try {
                            const data = JSON.parse(ev.data);
                            if (data) {
                                onChunk?.(data);
                            }
                        } catch (err) {
                            sse.close();
                            reject(err);
                        }
                    });
                    sse.addEventListener('close', (ev) => {
                        try {
                            sse.close();
                            const msg = JSON.parse(ev.data);
                            resolve(msg);
                        } catch (err) {
                            reject(err);
                        }
                    });
                    sse.addEventListener('error', () => {
                        const closed = sse.readyState === EventSourceImpl.CLOSED;
                        if (!closed && sse.readyState !== EventSourceImpl.CONNECTING) return;
                        // Stop the automatic reconnect, which would request the stream again.
                        sse.close();
                        void recover(opened, closed);
                    });
                };
                await open();
            } catch (err) {
                reject(err);
            }
        })();
    });
}

function isFinished(run: { status?: string }): boolean {
    return run.status === ExecutionRunStatus.completed || run.status === ExecutionRunStatus.failed;
}

/**
 * The run as its stream's `close` event reports it: a completion result with stored media rehydrated. The client's
 * pinned version could select the run reference, which keeps media as stored blob URIs, or the legacy shape.
 */
function readRun<P>(client: VertesiaClient, runId: string): Promise<InteractionExecutionResult<P>> {
    return client.runs.get<InteractionExecutionResult<P>>(`/${runId}`, {
        headers: { [VERSION_HEADER]: String(ApiVersions.COMPLETION_RESULT_V1) },
    });
}

/**
 * Read a run until it finishes, after its stream was lost. Chunks produced in the meantime are not delivered; the
 * result is complete. With `startWithinMs`, a run still `created` after that long fails the call: nothing started it.
 */
async function waitForRunResult<P>(
    client: VertesiaClient,
    runId: string,
    startWithinMs?: number,
): Promise<InteractionExecutionResult<P>> {
    const startDeadline = startWithinMs === undefined ? undefined : Date.now() + startWithinMs;
    const deadline = Date.now() + INTERACTION_EXECUTION_TIMEOUT_MS;
    let delay = RUN_POLL_INITIAL_DELAY_MS;
    let failures = 0;
    while (Date.now() < deadline) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, delay));
        delay = Math.min(delay * 2, RUN_POLL_MAX_DELAY_MS);
        let run: InteractionExecutionResult<P>;
        try {
            run = await readRun<P>(client, runId);
        } catch (err) {
            if (++failures >= MAX_RUN_POLL_FAILURES) throw err;
            continue;
        }
        failures = 0;
        if (isFinished(run)) return run;
        if (startDeadline !== undefined && run.status === ExecutionRunStatus.created && Date.now() > startDeadline) {
            throw new Error('Interaction result stream closed before the run started');
        }
    }
    throw new Error('Interaction result stream was lost and the run did not finish in time');
}

export async function executeInteractionAsync(
    client: VertesiaClient,
    payload: AsyncExecutionPayload,
): Promise<AsyncExecutionResult> {
    // A conversation starts an agent run: without `idempotency_key` a replay could start a second one,
    // so opt out of any client-level retry policy (see `AgentsApi.start`). With a key, a replay
    // returns the run the first request started.
    const keyedPayload = payload.type === 'conversation' ? withIdempotencyKey(client, payload) : payload;
    const unkeyedConversation = keyedPayload.type === 'conversation' && !keyedPayload.idempotency_key;
    return await client.post('/api/v1/execute/async', {
        payload: keyedPayload,
        retryPolicy: unkeyedConversation ? false : undefined,
    });
}

export async function checkRateLimit(
    client: VertesiaClient,
    payload: RateLimitRequestPayload,
): Promise<RateLimitRequestResponse> {
    return await client.post('/api/v1/execute/rate-limit/request', {
        payload,
    });
}
