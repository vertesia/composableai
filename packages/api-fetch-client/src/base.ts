import {
    ConnectionError,
    type RateLimitMetadata,
    type RequestError,
    ResponseReadError,
    ServerError,
} from './errors.js';
import { type ServerSentEvent, sse } from './sse/index.js';
import { buildQueryString, join, removeTrailingSlash } from './utils.js';

export type FETCH_FN = (input: RequestInfo, init?: RequestInit) => Promise<Response>;
type IPrimitives = string | number | boolean | null | undefined | string[] | number[] | boolean[];

export interface IRequestRetryPolicy {
    /** Stable create-operation key provider for durable callers; requires idempotencyKeys. */
    idempotencyKey?: (operationPayload?: unknown) => string;
    /** Stable ObjectId provider for durable data imports; requires idempotencyKeys. */
    importId?: (operationPayload?: unknown) => string;
    /**
     * Total attempts, including the first request. Defaults to 3 when a retry policy is enabled.
     */
    attempts?: number;
    /**
     * HTTP methods that may be retried. Defaults to idempotent methods.
     */
    methods?: string[];
    /**
     * HTTP response statuses that should be retried. Defaults to 502, 503, and 504.
     */
    statuses?: number[];
    /**
     * Also retry any 5xx whose body is not JSON — e.g. an HTML error page from a load balancer,
     * gateway, or Cloud Run ("no available instance" / "try again in 30 seconds"). These originate
     * at the edge, not the application (which serializes its errors as JSON), so they are transient
     * and safe to retry even when the exact status (often 500) is not in `statuses`. Defaults to true.
     */
    retryNonJsonServerErrors?: boolean;
    /**
     * Retry network failures thrown by fetch. Defaults to true.
     */
    retryOnConnectionError?: boolean;
    /**
     * Initial backoff delay in milliseconds. Defaults to 250.
     */
    baseDelayMs?: number;
    /**
     * Maximum client-computed backoff in milliseconds. Server retry floors may exceed this.
     * Defaults to 4000.
     */
    maxDelayMs?: number;
    /**
     * Use full jitter for client-computed backoff. Server floors get up to 10% additional jitter,
     * capped at 1000 ms, and are never shortened. Defaults to true.
     */
    jitter?: boolean;
    /**
     * Have SDK methods whose request body accepts an `idempotency_key` generate one when the caller
     * set none, so this policy can retry those POSTs without the server repeating them: a retry with
     * the same key returns what the first attempt created. Every attempt of a call reuses its key.
     * Other POSTs are unaffected. Defaults to false.
     */
    idempotencyKeys?: boolean;
}

/** Generate a fresh idempotency key (a random UUID). */
export function generateIdempotencyKey(): string {
    const cryptoImpl = globalThis.crypto;
    if (typeof cryptoImpl.randomUUID === 'function') {
        return cryptoImpl.randomUUID();
    }
    // Browsers expose `randomUUID` only in secure contexts; `getRandomValues` is always there.
    const bytes = cryptoImpl.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

type NormalizedRetryPolicy = {
    attempts: number;
    methods: Set<string>;
    statuses: Set<number>;
    retryNonJsonServerErrors: boolean;
    retryOnConnectionError: boolean;
    baseDelayMs: number;
    maxDelayMs: number;
    jitter: boolean;
};

/**
 * Auto-retry for rate-limiter pacing responses (server contract: a 429 with
 * `x-ratelimit-reason: pacing` and a precise `x-ratelimit-retry-ms`). A pacing 429 is emitted by
 * the rate limiter BEFORE any handler runs, so replaying is safe for every method, POST included.
 * Quota rejections (`x-ratelimit-reason: quota`) are never auto-retried.
 *
 * Enabled by default; independent from the opt-in IRequestRetryPolicy (pacing retries do not
 * consume policy attempts).
 */
export interface IPacingRetryPolicy {
    /** Defaults to true. */
    enabled?: boolean;
    /** Hints above this are not auto-waited (the caller sees the 429). Defaults to 3000. */
    maxWaitMs?: number;
    /** Maximum pacing retries per request. Defaults to 2. */
    attempts?: number;
}

type NormalizedPacingPolicy = { maxWaitMs: number; attempts: number };

const DEFAULT_PACING_MAX_WAIT_MS = 3000;
const DEFAULT_PACING_ATTEMPTS = 2;
// setTimeout overflows above this value and would otherwise turn a long server floor into 1 ms.
const MAX_RETRY_TIMER_MS = 2_147_483_647;
const RATELIMIT_REASON_HEADER = 'x-ratelimit-reason';
const RATELIMIT_RETRY_MS_HEADER = 'x-ratelimit-retry-ms';

function normalizePacingPolicy(
    policy: IPacingRetryPolicy | false | null | undefined,
): NormalizedPacingPolicy | undefined {
    if (policy === false || policy === null || policy?.enabled === false) {
        return undefined;
    }
    return {
        maxWaitMs: Math.max(0, policy?.maxWaitMs ?? DEFAULT_PACING_MAX_WAIT_MS),
        attempts: Math.max(0, Math.floor(policy?.attempts ?? DEFAULT_PACING_ATTEMPTS)),
    };
}

const DEFAULT_RETRY_METHODS = ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'];
const DEFAULT_RETRY_STATUSES = [502, 503, 504];
const DEFAULT_RETRY_ATTEMPTS = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 250;
const DEFAULT_RETRY_MAX_DELAY_MS = 4000;

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object';
}

export interface IRequestParams {
    /** Disable a client's authentication/admission recovery for this request (for example the recovery call itself). */
    recoverResponse?: boolean;
    query?: Record<string, IPrimitives> | null;
    headers?: Record<string, string> | null;
    /*
     * custom response reader. The default is to read a JSON object using the jsonParse method
     * The reader function is called with the client as the `this` context
     * This can be an async function (i.e. return a promise). If a promise is returned
     * it will wait for the promise to resolve before returning the result
     *
     * If set to 'sse' the response will be treated as a server-sent event stream
     * and the request will return a Promise<ReadableStream<ServerSentEvent>> object
     */
    reader?: 'sse' | ((response: Response) => unknown);
    /**
     * Set to false to disable automatic JSON payload serialization
     * If you need to post other data than a json payload, set this to false and use the `payload` property to set the desired payload
     */
    jsonPayload?: boolean;
    /**
     * Opt-in retry policy for this request. Retries are disabled by default.
     * Set to false to disable a client-level retry policy for this request.
     */
    retryPolicy?: IRequestRetryPolicy | false | null;
    /**
     * Per-request timeout in milliseconds. Aborts the whole request — connection, response headers,
     * AND body consumption (JSON parse) — via a browser-standard AbortSignal. A positive number sets
     * the timeout; `false`/`null`/`0` disables it for this request (overriding any client default).
     * When omitted, the client-level default (`withTimeout` / `defaultTimeoutMs`) applies.
     * Not applied to SSE (`reader: 'sse'`) requests, which are long-lived by design.
     */
    timeoutMs?: number | false | null;
    /**
     * Caller-supplied AbortSignal. Merged with the timeout signal — whichever aborts first wins.
     */
    signal?: AbortSignal;
    /**
     * Per-request override for pacing auto-retry (enabled by default at the client level).
     * Set to false to surface pacing 429s to the caller.
     */
    pacingRetry?: IPacingRetryPolicy | false | null;
}

export interface IRequestParamsWithPayload extends IRequestParams {
    payload?: object | BodyInit | null;
}

/** A retry authorized by a client-specific pre-handler refusal, independently of ordinary HTTP retry policy. */
export interface ResponseRecovery {
    headers?: Record<string, string>;
    delayMs?: number;
}

export function fetchPromise(fetchImpl?: FETCH_FN | Promise<FETCH_FN>) {
    if (fetchImpl !== undefined) {
        return Promise.resolve(fetchImpl);
    } else if (typeof globalThis.fetch === 'function') {
        return Promise.resolve(globalThis.fetch);
    } else {
        // install an error impl
        return Promise.resolve(() => {
            throw new Error('No Fetch implementation found');
        });
    }
}

function isInvalidJsonPayload(payload: unknown) {
    return isRecord(payload) && payload.error === 'Not a valid JSON payload' && typeof payload.text === 'string';
}

function isReplayableBody(body: BodyInit | undefined) {
    return !body || typeof ReadableStream === 'undefined' || !(body instanceof ReadableStream);
}

/**
 * True for a 5xx whose Content-Type is not JSON. The application serializes its errors as JSON, so a
 * non-JSON 5xx (HTML/text, or no content-type) is an edge/LB/gateway failure — e.g. a Cloud Run
 * "no available instance" or GFE "try again in 30 seconds" page — which is transient and retryable.
 * Reads only headers (no body consumption), so it is safe to call before deciding to retry.
 */
function isNonJsonServerError(res: Response): boolean {
    if (res.status < 500) {
        return false;
    }
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    return !contentType.includes('json');
}

function normalizeRetryPolicy(policy: IRequestRetryPolicy): NormalizedRetryPolicy {
    const attempts = Math.max(1, Math.floor(policy.attempts ?? DEFAULT_RETRY_ATTEMPTS));
    const baseDelayMs = Math.max(0, policy.baseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS);
    const maxDelayMs = Math.max(baseDelayMs, policy.maxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS);
    return {
        attempts,
        methods: new Set((policy.methods ?? DEFAULT_RETRY_METHODS).map((method) => method.toUpperCase())),
        statuses: new Set(policy.statuses ?? DEFAULT_RETRY_STATUSES),
        retryNonJsonServerErrors: policy.retryNonJsonServerErrors ?? true,
        retryOnConnectionError: policy.retryOnConnectionError ?? true,
        baseDelayMs,
        maxDelayMs,
        jitter: policy.jitter ?? true,
    };
}

function retryAfterDelayMs(res: Response): number | undefined {
    let minimum: number | undefined;
    for (const header of ['x-retry-after-ms', RATELIMIT_RETRY_MS_HEADER]) {
        const raw = res.headers.get(header);
        if (!raw) continue;
        const value = Number(raw);
        if (Number.isFinite(value) && value >= 0) {
            minimum = Math.max(minimum ?? 0, value);
        }
    }
    const retryAfter = res.headers.get('retry-after');
    if (retryAfter) {
        const seconds = Number(retryAfter);
        if (Number.isFinite(seconds)) {
            if (seconds >= 0) minimum = Math.max(minimum ?? 0, seconds * 1000);
        } else {
            const retryAt = Date.parse(retryAfter);
            if (!Number.isNaN(retryAt)) minimum = Math.max(minimum ?? 0, retryAt - Date.now());
        }
    }
    return minimum;
}

function pacingDelayMs(res: Response, pacing: NormalizedPacingPolicy): number | undefined {
    if (res.status !== 429 || res.headers.get(RATELIMIT_REASON_HEADER) !== 'pacing') {
        return undefined;
    }
    const delay = pacingRetryAfterDelayMs(res);
    if (delay === undefined || delay > pacing.maxWaitMs || delay > MAX_RETRY_TIMER_MS) {
        return undefined;
    }
    return delay;
}

function pacingRetryAfterDelayMs(res: Response): number | undefined {
    // Recognised pacing responses define this as the authoritative hint, already jittered by
    // the server. Retry-After is its rounded compatibility fallback for ordinary HTTP clients.
    const raw = res.headers.get(RATELIMIT_RETRY_MS_HEADER)?.trim();
    const exact = raw ? Number(raw) : Number.NaN;
    return Number.isFinite(exact) && exact >= 0 ? exact : retryAfterDelayMs(res);
}

function rateLimitMetadata(res: Response): RateLimitMetadata | undefined {
    const reason = res.headers.get(RATELIMIT_REASON_HEADER);
    if (res.status !== 429 || (reason !== 'pacing' && reason !== 'quota')) return undefined;
    const retryAfterMs = reason === 'pacing' ? pacingRetryAfterDelayMs(res) : retryAfterDelayMs(res);
    if (retryAfterMs === undefined) return undefined;
    return {
        reason,
        retryAfterMs,
        resource: res.headers.get('x-ratelimit-resource') ?? undefined,
        window: res.headers.get('x-ratelimit-window') ?? undefined,
    };
}

/**
 * Wait `ms` milliseconds, or less: it resolves as soon as `signal` aborts (at once if it already has),
 * and clears its timer and listener either way. The caller checks the signal afterwards.
 */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
        const done = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', done);
            resolve();
        };
        const timer = setTimeout(done, ms);
        signal?.addEventListener('abort', done, { once: true });
    });
}

/** The error a fetch rejects with for an aborted signal: its reason, or an `AbortError` when it has none. */
function abortReason(signal: AbortSignal): Error {
    return signal.reason === undefined
        ? new DOMException('This operation was aborted', 'AbortError')
        : toError(signal.reason);
}

function retryDelayMs(policy: NormalizedRetryPolicy, attempt: number, res?: Response): number {
    const retryAfter = res ? retryAfterDelayMs(res) : undefined;
    if (retryAfter !== undefined) {
        const jitterRange = Math.min(retryAfter * 0.1, 1000, Math.max(0, MAX_RETRY_TIMER_MS - retryAfter));
        return retryAfter + (policy.jitter ? Math.floor(Math.random() * jitterRange) : 0);
    }
    const delay = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** attempt);
    return policy.jitter ? Math.floor(Math.random() * delay) : delay;
}

function toError(err: unknown): Error {
    return err instanceof Error ? err : new Error(String(err));
}

/**
 * A 2xx response whose body could not be read, e.g. because the page navigated away mid-download.
 * There is no result to hand back, so it fails like a connection error instead.
 */
class ResponseBodyError extends Error {
    constructor(err: unknown) {
        super(`Unable to load response content: ${toError(err).message}`);
        this.name = 'ResponseBodyError';
    }
}

/**
 * True for an AbortSignal-driven failure (caller abort or our timeout). Checks `name` rather than
 * `instanceof Error` because runtimes surface these as a `DOMException` (`TimeoutError`/`AbortError`),
 * which is not always an `Error` subclass in browsers.
 */
function isAbortError(err: unknown): boolean {
    return (
        typeof err === 'object' &&
        err !== null &&
        'name' in err &&
        ((err as { name: unknown }).name === 'TimeoutError' || (err as { name: unknown }).name === 'AbortError')
    );
}

/**
 * True only for a CALLER abort — `controller.abort()` on the signal they supplied. The runtime rejects
 * with the signal's reason, which is an `AbortError` only when the caller gave none: a signal aborted
 * with a reason rejects with that reason, whatever its type. So the caller's own signal is checked as
 * well as the error name. Our own `timeoutMs` surfaces as `TimeoutError` and
 * never aborts the caller's signal, so it is deliberately excluded: a timeout is a transient failure,
 * and `createRequestInit()` mints a fresh timeout signal per attempt, so retrying one is both
 * meaningful and intended. A caller's signal stays aborted across attempts, so retrying that can only
 * burn the budget.
 */
function isCallerAbortError(err: unknown, callerSignal: AbortSignal | undefined): boolean {
    if (callerSignal?.aborted) return true;
    return typeof err === 'object' && err !== null && 'name' in err && (err as { name: unknown }).name === 'AbortError';
}

/**
 * Browser + Node safe `AbortSignal.timeout(ms)`, with a fallback for runtimes that lack it.
 */
function timeoutSignal(ms: number): AbortSignal {
    const timeoutFn = (AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal }).timeout;
    if (typeof timeoutFn === 'function') {
        return timeoutFn(ms);
    }
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('The operation timed out', 'TimeoutError')), ms);
    return controller.signal;
}

/**
 * Merge abort signals (caller + timeout). Uses the standard `AbortSignal.any` when available, with a
 * manual fallback for older runtimes. Returns undefined when there is nothing to combine.
 */
function combineAbortSignals(signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
    const list = signals.filter((s): s is AbortSignal => !!s);
    if (list.length === 0) {
        return undefined;
    }
    if (list.length === 1) {
        return list[0];
    }
    const anyFn = (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any;
    if (typeof anyFn === 'function') {
        return anyFn(list);
    }
    const controller = new AbortController();
    for (const s of list) {
        if (s.aborted) {
            controller.abort(s.reason);
            break;
        }
        s.addEventListener('abort', () => controller.abort(s.reason), { once: true });
    }
    return controller.signal;
}

async function discardBody(res: Response) {
    try {
        await res.body?.cancel();
    } catch {
        // Ignore body cleanup failures while retrying the original request.
    }
}

/** Synchronous logical-call identity, captured before authentication and reused by transport retries. */
export type RequestIdentityProvider = (request: { url: string; method: string; body?: BodyInit }) => string | undefined;

export abstract class ClientBase {
    _fetch: Promise<FETCH_FN>;
    /**
     * Whether the client was built with a fetch of its own instead of the global one. Such a fetch may add the
     * credentials to each request by itself, as the fetch of an application behind a session gateway does.
     */
    hasCustomFetch: boolean;
    baseUrl: string;
    errorFactory: (err: RequestError) => Error = (err) => err;
    verboseErrors = true;
    retryPolicy?: IRequestRetryPolicy;
    pacingRetry?: IPacingRetryPolicy | false;
    requestIdentity?: RequestIdentityProvider;
    defaultTimeoutMs?: number;

    abstract get headers(): Record<string, string>;

    constructor(baseUrl: string, fetchImpl?: FETCH_FN | Promise<FETCH_FN>) {
        this.baseUrl = removeTrailingSlash(baseUrl);
        this._fetch = fetchPromise(fetchImpl);
        this.hasCustomFetch = fetchImpl !== undefined;
    }

    /**
     * Can be subclassed to map to custom errors
     * @param err
     */
    throwError(err: RequestError): never {
        throw this.errorFactory(err);
    }

    withPacingRetry(policy?: IPacingRetryPolicy | false | null): this {
        this.pacingRetry = policy === null ? undefined : policy;
        return this;
    }

    withRetryPolicy(policy?: IRequestRetryPolicy | null): this {
        this.retryPolicy = policy || undefined;
        return this;
    }

    getRetryPolicy(): IRequestRetryPolicy | undefined {
        return this.retryPolicy;
    }

    /**
     * Set a default request timeout (ms) applied to every request unless overridden per-request via
     * `timeoutMs`. Pass `false`/`null`/`0` to clear it. The timeout aborts the whole request
     * (connection + response headers + body consumption) via AbortSignal.
     */
    withTimeout(timeoutMs?: number | false | null): this {
        this.defaultTimeoutMs = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : undefined;
        return this;
    }

    getTimeout(): number | undefined {
        return this.defaultTimeoutMs;
    }

    /**
     * Resolve the effective timeout for a request: per-request `timeoutMs` wins (a positive number
     * sets it; `false`/`null`/`0` disables it), otherwise the client default applies. SSE streams are
     * never given a total-request timeout.
     */
    protected resolveTimeout(params: IRequestParams | undefined): number | undefined {
        if (params?.reader === 'sse') {
            return undefined;
        }
        const requestTimeout = params?.timeoutMs;
        if (requestTimeout === false || requestTimeout === null) {
            return undefined;
        }
        if (typeof requestTimeout === 'number') {
            return requestTimeout > 0 ? requestTimeout : undefined;
        }
        const clientTimeout = this.getTimeout();
        return clientTimeout && clientTimeout > 0 ? clientTimeout : undefined;
    }

    /**
     * Resolve a path to a full URL. If the path is already an absolute URL
     * (starts with http:// or https://), it is returned as-is.
     */
    getUrl(path: string) {
        if (path.startsWith('http://') || path.startsWith('https://')) {
            return removeTrailingSlash(path);
        }
        return removeTrailingSlash(join(this.baseUrl, path));
    }

    get<T = unknown>(path: string, params?: IRequestParams): Promise<T> {
        return this.request<T>('GET', path, params);
    }

    del<T = unknown>(path: string, params?: IRequestParams): Promise<T> {
        return this.request<T>('DELETE', path, params);
    }

    delete(path: string, params?: IRequestParams): Promise<unknown> {
        return this.request('DELETE', path, params);
    }

    post<T = unknown>(path: string, params?: IRequestParamsWithPayload): Promise<T> {
        return this.request<T>('POST', path, params);
    }

    put<T = unknown>(path: string, params?: IRequestParamsWithPayload): Promise<T> {
        return this.request<T>('PUT', path, params);
    }

    /**
     * You can customize the json parser by overriding this method
     * @param text
     * @returns
     */
    jsonParse(text: string): unknown {
        return JSON.parse(text);
    }

    /**
     * Can be overridden to create the request
     * @param fetch
     * @param url
     * @param init
     * @returns
     */
    /** `previous` is the request's earlier attempt, when this one is a retry or a replay. */
    createRequest(url: string, init: RequestInit, _previous?: Request): Promise<Request> {
        return Promise.resolve(new Request(url, init));
    }

    /** Override at the caller boundary when handled transport failures have their own logging. */
    handleConnectionError(error: ConnectionError): void {
        console.error(error.message, error.payload);
    }

    handleFetchResponse(_req: Request, _res: Response): void {}

    /**
     * Called once per request when the server answers 401 and `recoverResponse` did not recognize it. Resolve
     * `true` when the credential was renewed, so the request is sent again with a fresh authorization header;
     * `false` (the default) returns the 401.
     */
    handleUnauthorized(_req: Request): Promise<boolean> {
        return Promise.resolve(false);
    }

    /** Return false for a recognized refusal that must surface; undefined leaves ordinary retry policy unchanged. */
    async recoverResponse(
        _req: Request,
        _res: Response,
        _attempt: number,
        _signal?: AbortSignal,
    ): Promise<ResponseRecovery | false | undefined> {
        return undefined;
    }

    createServerError(req: Request, res: Response, payload: unknown): RequestError {
        const status = res.status;
        let message = `Server Error: ${status}`;
        if (payload) {
            if (isInvalidJsonPayload(payload)) {
                message += res.statusText ? ` ${res.statusText}` : '';
                message += ': non-JSON response';
            } else if (isRecord(payload) && payload.message) {
                message = String(payload.message);
            } else if (isRecord(payload) && payload.error) {
                if (typeof payload.error === 'string') {
                    message = String(payload.error);
                } else if (isRecord(payload.error) && typeof payload.error.message === 'string') {
                    message = payload.error.message;
                }
            }
        }
        const rateLimit = rateLimitMetadata(res);
        const error = new ServerError(
            message,
            req,
            res.status,
            payload,
            this.verboseErrors,
            rateLimit,
            rateLimit?.retryAfterMs ?? retryAfterDelayMs(res),
        );
        if (
            res.status === 503 &&
            res.headers.get(RATELIMIT_REASON_HEADER) === 'dependency_unavailable' &&
            error.retryAfterMs !== undefined
        )
            error.dependencyUnavailable = { retryAfterMs: error.retryAfterMs };
        return error;
    }

    async readJSONPayload(res: Response) {
        return res
            .text()
            .then((text) => {
                if (!text) {
                    return undefined;
                } else {
                    try {
                        return this.jsonParse(text);
                    } catch (err: unknown) {
                        return {
                            status: res.status,
                            error: 'Not a valid JSON payload',
                            message: err instanceof Error ? err.message : String(err),
                            text: text,
                        };
                    }
                }
            })
            .catch((err: unknown) => {
                // A timeout/abort during body consumption is a real failure — surface it instead of
                // swallowing it into an error payload that would otherwise be returned as the result.
                if (isAbortError(err)) {
                    throw err;
                }
                // Same for a successful response: the error payload would be returned as the result.
                if (res.ok) {
                    throw new ResponseBodyError(err);
                }
                return {
                    status: res.status,
                    error: 'Unable to load response content',
                    message: err instanceof Error ? err.message : String(err),
                };
            });
    }

    /**
     * Subclasses You can override this to do something with the response
     * @param res
     */
    handleResponse<T = unknown>(
        req: Request,
        res: Response,
        params: IRequestParamsWithPayload | undefined,
    ): T | Promise<T> {
        if (params?.reader) {
            if (params.reader === 'sse') {
                return sse(res) as T;
            } else {
                return params.reader.call(this, res) as T | Promise<T>;
            }
        } else {
            return this.readJSONPayload(res).then((payload) => {
                if (!res.ok) {
                    this.throwError(this.createServerError(req, res, payload));
                }
                // A non-JSON success body (e.g. an HTML page from a proxy) is not a result. Like an
                // unreadable body, it fails with status 0 so it is never relayed or read as a 2xx answer;
                // the 2xx is kept on `responseStatus` and the text on `payload.text`. Endpoints that
                // return text should pass a `reader`.
                if (isInvalidJsonPayload(payload)) {
                    const contentType = res.headers.get('content-type') || 'no content-type';
                    const error = new ResponseReadError(
                        req,
                        new Error(`response is not JSON (${contentType})`),
                        res.status,
                    );
                    error.payload = payload;
                    this.throwError(error);
                }
                return payload as T;
            });
        }
    }

    async request<T = unknown>(method: string, path: string, params?: IRequestParamsWithPayload): Promise<T> {
        let url = this.getUrl(path);
        if (params?.query) {
            url += `?${buildQueryString(params.query)}`;
        }
        const headers = this.headers ? Object.assign({}, this.headers) : {};
        const paramsHeaders = params?.headers;
        if (paramsHeaders) {
            for (const key in paramsHeaders) {
                headers[key.toLowerCase()] = paramsHeaders[key];
            }
        }
        let body: BodyInit | undefined;
        const payload = params?.payload;
        if (payload) {
            if (params && params.jsonPayload === false) {
                body = payload as BodyInit;
            } else {
                body = typeof payload !== 'string' ? JSON.stringify(payload) : payload;
                if (!('content-type' in headers)) {
                    headers['content-type'] = 'application/json';
                }
            }
        }
        // When using SSE reader, ensure the Accept header requests event-stream
        if (params?.reader === 'sse') {
            headers.accept = 'text/event-stream';
        }

        const normalizedMethod = method.toUpperCase();
        const identity = this.requestIdentity?.({ url, method: normalizedMethod, body });
        if (identity) headers['x-request-id'] = identity;
        // Resolved once; createRequestInit() then mints a FRESH timeout signal per attempt so each
        // retry gets its own deadline. The signal is set on the Request, so it bounds the connection,
        // the wait for response headers, AND body consumption (handleResponse reads res.text()).
        const timeoutMs = this.resolveTimeout(params);
        const createRequestInit = (): RequestInit => {
            const signal = combineAbortSignals([params?.signal, timeoutMs ? timeoutSignal(timeoutMs) : undefined]);
            const init: RequestInit = {
                method: normalizedMethod,
                headers: Object.assign({}, headers),
                body: body,
            };
            if (signal) {
                init.signal = signal;
            }
            return init;
        };
        const retryPolicy = this.resolveRetryPolicy(params);
        const pacing =
            params?.reader === 'sse' ? undefined : normalizePacingPolicy(params?.pacingRetry ?? this.pacingRetry);
        const fetch = await this._fetch;
        const replayableBody = isReplayableBody(body);

        // Unified loop: `attempt` budgets the opt-in retry policy; pacing auto-retries (server
        // says "come back in N ms" via a pacing 429 emitted before any handler ran) have their
        // own independent budget and exact server-provided wait.
        let attempt = 0;
        let pacingAttemptsUsed = 0;
        let recoveryAttempts = 0;
        // A request is replayed at most once with a renewed credential; a second 401 is the answer.
        let renewedAuthorization = false;
        let lastReq: Request | undefined;
        while (true) {
            const req = await this.createRequest(url, createRequestInit(), lastReq);
            lastReq = req;
            let res: Response;
            try {
                res = await fetch(req);
            } catch (err: unknown) {
                // A caller abort is their own doing, and
                // retrying cannot help: their signal stays aborted, so each further attempt rejects at
                // once. A TIMEOUT is not included — it is transient, and each attempt gets a fresh
                // timeout signal, so it retries as before. Still thrown, wrapping the original.
                const aborted = isCallerAbortError(err, params?.signal);
                if (
                    aborted ||
                    !retryPolicy ||
                    !this.shouldRetryConnectionError(retryPolicy, normalizedMethod, attempt, replayableBody)
                ) {
                    const connectionError = new ConnectionError(req, toError(err));
                    if (!aborted) this.handleConnectionError(connectionError);
                    this.throwError(connectionError);
                }
                await this.waitBeforeRetry(req, params?.signal, retryDelayMs(retryPolicy, attempt));
                attempt++;
                continue;
            }
            this.handleFetchResponse(req, res);
            let recovery: ResponseRecovery | false | undefined;
            if (!res.ok && replayableBody && params?.recoverResponse !== false) {
                try {
                    recovery = await this.recoverResponse(req, res, recoveryAttempts, req.signal);
                } catch (error) {
                    await discardBody(res);
                    throw error;
                }
                if (recovery && recoveryAttempts < 3) {
                    const delay = recovery.delayMs ?? 0;
                    if (Number.isFinite(delay) && delay >= 0 && delay <= 60_000) {
                        await discardBody(res);
                        await this.waitBeforeRetry(req, params?.signal, delay);
                        Object.assign(headers, recovery.headers);
                        recoveryAttempts++;
                        continue;
                    }
                }
                if (recovery !== undefined) {
                    // A recognized refusal remains an error even for SSE/custom readers after recovery is exhausted.
                    this.throwError(this.createServerError(req, res, await this.readJSONPayload(res)));
                }
                if (
                    res.status === 401 &&
                    !renewedAuthorization &&
                    // A renewal that fails leaves the caller with the server's own 401.
                    (await this.handleUnauthorized(req).catch(() => false))
                ) {
                    renewedAuthorization = true;
                    await discardBody(res);
                    continue;
                }
            }
            if (pacing && pacingAttemptsUsed < pacing.attempts && replayableBody) {
                const delay = pacingDelayMs(res, pacing);
                if (delay !== undefined) {
                    await discardBody(res);
                    await this.waitBeforeRetry(req, params?.signal, delay);
                    pacingAttemptsUsed++;
                    continue;
                }
            }
            if (
                recovery === undefined &&
                retryPolicy &&
                this.shouldRetryResponse(retryPolicy, normalizedMethod, attempt, replayableBody, res)
            ) {
                const delay = retryDelayMs(retryPolicy, attempt, res);
                if (delay <= MAX_RETRY_TIMER_MS) {
                    await discardBody(res);
                    await this.waitBeforeRetry(req, params?.signal, delay);
                    attempt++;
                    continue;
                }
            }
            if (retryPolicy && attempt >= retryPolicy.attempts) {
                break;
            }
            try {
                return await this.handleResponse<T>(req, res, params);
            } catch (err: unknown) {
                // Body consumption can time out or break after fetch has returned the headers. Preserve
                // HTTP/custom-reader errors, and do not replay a request already accepted upstream.
                if (!isAbortError(err) && !(err instanceof ResponseBodyError)) throw err;
                const connectionError = new ResponseReadError(req, toError(err), res.status);
                if (!isCallerAbortError(err, params?.signal)) this.handleConnectionError(connectionError);
                this.throwError(connectionError);
            }
        }

        if (lastReq) {
            this.throwError(
                new ConnectionError(lastReq, new Error(`Retry attempts exhausted for ${normalizedMethod} ${url}`)),
            );
        }
        throw new Error(`Retry attempts exhausted for ${normalizedMethod} ${url}`);
    }

    protected resolveRetryPolicy(params: IRequestParamsWithPayload | undefined): NormalizedRetryPolicy | undefined {
        if (params?.reader === 'sse' || params?.retryPolicy === false || params?.retryPolicy === null) {
            return undefined;
        }
        const requestPolicy = params?.retryPolicy;
        const clientPolicy = this.getRetryPolicy();
        if (!requestPolicy && !clientPolicy) {
            return undefined;
        }
        const policy = normalizeRetryPolicy({
            ...clientPolicy,
            ...requestPolicy,
        });
        return policy.attempts > 1 ? policy : undefined;
    }

    private shouldRetryResponse(
        policy: NormalizedRetryPolicy,
        method: string,
        attempt: number,
        replayableBody: boolean,
        res: Response,
    ) {
        const retryableStatus =
            policy.statuses.has(res.status) || (policy.retryNonJsonServerErrors && isNonJsonServerError(res));
        return attempt < policy.attempts - 1 && replayableBody && policy.methods.has(method) && retryableStatus;
    }

    private shouldRetryConnectionError(
        policy: NormalizedRetryPolicy,
        method: string,
        attempt: number,
        replayableBody: boolean,
    ) {
        return (
            attempt < policy.attempts - 1 &&
            replayableBody &&
            policy.retryOnConnectionError &&
            policy.methods.has(method)
        );
    }

    /**
     * Wait before the next attempt. A caller abort ends the wait at once and rejects the request the
     * same way an aborted fetch does: a ConnectionError for `req`, not reported, and not retried. The
     * per-attempt timeout signal is not involved, since there is no attempt in flight to time out.
     */
    private async waitBeforeRetry(req: Request, callerSignal: AbortSignal | undefined, delayMs: number) {
        await sleep(delayMs, callerSignal);
        if (callerSignal?.aborted) {
            this.throwError(new ConnectionError(req, abortReason(callerSignal)));
        }
    }

    /**
     * Perform a request and consume the response as an SSE stream.
     * Calls `onEvent` for each parsed SSE event, then returns the last event.
     *
     * @param method HTTP method
     * @param path URL path (relative to baseUrl) or absolute URL (http:// or https://)
     * @param params Request parameters (payload, headers, query)
     * @param onEvent Callback for each SSE event
     * @returns The last SSE event received, or undefined if the stream was empty
     */
    async sseRequest(
        method: string,
        path: string,
        params: IRequestParamsWithPayload | undefined,
        onEvent: (event: ServerSentEvent) => void,
    ): Promise<ServerSentEvent | undefined> {
        const stream = (await this.request(method, path, {
            ...params,
            reader: 'sse',
        })) as ReadableStream<ServerSentEvent>;

        const reader = stream.getReader();
        let lastEvent: ServerSentEvent | undefined;

        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                lastEvent = value;
                onEvent(value);
            }
        } finally {
            reader.releaseLock();
        }

        return lastEvent;
    }

    /**
     * Expose the fetch method
     * @param input
     * @param init
     * @returns
     */
    fetch(input: RequestInfo, init?: RequestInit): Promise<Response> {
        return this._fetch.then((fetch) => fetch(input, init));
    }
}
