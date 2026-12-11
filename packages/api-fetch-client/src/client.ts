import { ClientBase, type FETCH_FN, type IRequestParamsWithPayload, type ResponseRecovery } from './base.js';
import type { ConnectionError, RequestError } from './errors.js';

function isAuthorizationHeaderSet(headers: HeadersInit | undefined): boolean {
    if (!headers) return false;
    return 'authorization' in headers;
}

/** The sign-in a request's authorization header came from: the auth callback and 401 handler installed then. */
interface RequestAuthorization {
    auth: () => Promise<string>;
    onUnauthorized?: () => Promise<boolean>;
}

/**
 * Requests whose authorization header the auth callback supplied, with the sign-in it came from. Only those are
 * worth replaying after a renewal: a header the caller set itself would be sent again unchanged. A retry is sent
 * only with that same sign-in, never with whichever one is installed by then, which could be another user's.
 */
const callbackAuthorizedRequests = new WeakMap<Request, RequestAuthorization>();

/**
 * The client's sign-in changed (a sign-out, or another login) while a request was waiting to be sent again. It is
 * not sent: a retry must not go out as someone else.
 */
export class AuthorizationChangedError extends Error {
    constructor() {
        super('The sign-in changed while the request was pending, so it was not sent again');
        this.name = 'AuthorizationChangedError';
    }
}

function isServerFetchRuntime(): boolean {
    const runtime = globalThis as typeof globalThis & {
        Bun?: unknown;
        process?: { versions?: { bun?: string; node?: string } };
        window?: unknown;
    };
    return (
        typeof runtime.window === 'undefined' &&
        (typeof runtime.process?.versions?.node === 'string' ||
            typeof runtime.process?.versions?.bun === 'string' ||
            typeof runtime.Bun !== 'undefined')
    );
}

export class AbstractFetchClient<T extends AbstractFetchClient<T>> extends ClientBase {
    headers: Record<string, string>;
    _auth?: () => Promise<string>;
    _onUnauthorized?: () => Promise<boolean>;
    // callbacks useful to log requests and responses
    onRequest?: (req: Request) => unknown;
    onResponse?: (res: Response, req: Request) => void;
    // the last response. Can be used to inspect the response headers
    response?: Response;

    constructor(baseUrl: string, fetchImpl?: FETCH_FN | Promise<FETCH_FN>) {
        super(baseUrl, fetchImpl);
        this.baseUrl = baseUrl[baseUrl.length - 1] === '/' ? baseUrl.substring(0, baseUrl.length - 1) : baseUrl;
        this.headers = this.initialHeaders;
    }

    get initialHeaders() {
        const headers: Record<string, string> = { accept: 'application/json' };
        if (isServerFetchRuntime()) {
            headers['accept-encoding'] = 'br, gzip, deflate';
        }
        return headers;
    }

    /**
     * Install an auth callback. If the callback is undefined or null then remove the auth callback.
     * @param authCb a function returning a promise that resolves to the value to use for the authorization header
     * @returns the client instance
     */
    withAuthCallback(authCb?: (() => Promise<string>) | null) {
        this._auth = authCb || undefined;
        return this;
    }

    /**
     * Install a handler for 401 responses. It renews the credential the auth callback returns, and resolves
     * `true` when the request should be sent again. Each request is retried at most once, and only when its
     * authorization header came from the auth callback. Pass undefined or null to remove the handler.
     */
    withUnauthorizedHandler(handler?: (() => Promise<boolean>) | null) {
        this._onUnauthorized = handler || undefined;
        return this;
    }

    override async handleUnauthorized(req: Request): Promise<boolean> {
        const bound = callbackAuthorizedRequests.get(req);
        // Renew only the sign-in that authorized the request, and only while it is still the client's.
        if (!bound?.onUnauthorized || !this.isCurrentAuthorization(bound)) return false;
        const renewed = await bound.onUnauthorized();
        return renewed && this.isCurrentAuthorization(bound);
    }

    private isCurrentAuthorization(authorization: RequestAuthorization): boolean {
        return this._auth === authorization.auth && this._onUnauthorized === authorization.onUnauthorized;
    }

    withErrorFactory(factory: (err: RequestError) => Error) {
        this.errorFactory = factory;
        return this as unknown as T;
    }

    withLang(locale: string | undefined | null) {
        if (locale) {
            this.headers['accept-language'] = locale;
        } else {
            delete this.headers['accept-language'];
        }
        return this as unknown as T;
    }

    withHeaders(headers: Record<string, string>) {
        const thisHeaders = this.headers;
        for (const key in headers) {
            const value = headers[key];
            if (value != null) {
                thisHeaders[key.toLowerCase()] = value;
            }
        }
        return this as unknown as T;
    }

    setHeader(key: string, value: string | undefined) {
        if (!value) {
            delete this.headers[key.toLowerCase()];
        } else {
            this.headers[key.toLowerCase()] = value;
        }
    }

    async createRequest(url: string, init: RequestInit, previous?: Request) {
        // A retry or a replay keeps the sign-in of the request's first attempt.
        const bound = previous ? callbackAuthorizedRequests.get(previous) : undefined;
        if (bound && !this.isCurrentAuthorization(bound)) throw new AuthorizationChangedError();
        let authorization =
            bound ??
            (this._auth && !isAuthorizationHeaderSet(init.headers)
                ? { auth: this._auth, onUnauthorized: this._onUnauthorized }
                : undefined);
        if (authorization) {
            const headers = (init.headers ? init.headers : {}) as Record<string, string>;
            init.headers = headers;
            const auth = await authorization.auth();
            // Checked again once the credential is in hand, right before the request goes out.
            if (bound && !this.isCurrentAuthorization(bound)) throw new AuthorizationChangedError();
            if (auth) {
                init.headers.authorization = auth;
            } else {
                authorization = undefined;
            }
        }
        this.response = undefined;
        const request = await super.createRequest(url, init);
        if (authorization) callbackAuthorizedRequests.set(request, authorization);
        const observation = this.onRequest?.(request);
        if (observation !== undefined) {
            // Observation hooks are detached; their rejected promises must not crash the caller.
            void Promise.resolve(observation).catch(() => {});
        }
        return request;
    }

    handleFetchResponse(req: Request, res: Response): void {
        this.response = res; // store last response
        this.onResponse?.(res, req);
    }
}

export class FetchClient extends AbstractFetchClient<FetchClient> {}

export abstract class ApiTopic extends ClientBase {
    constructor(
        public client: ClientBase,
        basePath: string,
    ) {
        //TODO we should refactor the way ClientBase and ApiTopic is created
        // to avoid cloning all customizations
        super(client.getUrl(basePath), client._fetch);
        this.hasCustomFetch = client.hasCustomFetch;
        this.createServerError = client.createServerError;
        this.verboseErrors = client.verboseErrors;
    }

    createRequest(url: string, init: RequestInit, previous?: Request): Promise<Request> {
        return this.client.createRequest(url, init, previous);
    }

    handleResponse<T = unknown>(
        req: Request,
        res: Response,
        params: IRequestParamsWithPayload | undefined,
    ): T | Promise<T> {
        return this.client.handleResponse<T>(req, res, params);
    }

    override throwError(error: RequestError): never {
        return this.client.throwError(error);
    }

    handleConnectionError(error: ConnectionError): void {
        this.client.handleConnectionError(error);
    }

    handleFetchResponse(req: Request, res: Response): void {
        this.client.handleFetchResponse(req, res);
    }

    override handleUnauthorized(req: Request): Promise<boolean> {
        return this.client.handleUnauthorized(req);
    }

    override recoverResponse(
        req: Request,
        res: Response,
        attempt: number,
        signal?: AbortSignal,
    ): Promise<ResponseRecovery | false | undefined> {
        return this.client.recoverResponse(req, res, attempt, signal);
    }

    getRetryPolicy() {
        return this.client.getRetryPolicy();
    }

    getTimeout() {
        return this.client.getTimeout();
    }

    get headers() {
        return this.client.headers;
    }
}
