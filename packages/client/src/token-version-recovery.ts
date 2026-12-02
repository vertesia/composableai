import {
    AbstractFetchClient,
    ConnectionError,
    FetchClient,
    RequestError,
    type ResponseRecovery,
} from '@vertesia/api-fetch-client';
import { compareJwtVersion, JWT_VERSION_ERROR, type TokenUpgradeResponse } from '@vertesia/common';
import { decodeJWT } from './jwt.js';

interface Replacement {
    expiresAt: number;
    pending: Promise<string>;
    token?: string;
}

/** Per-client, bounded cache. Never exchange a token with an issuer named by an unverified response or JWT. */
export class TokenVersionRecovery {
    private readonly origins: Set<string>;

    constructor(
        origins: string[],
        private readonly upgrade: (token: string) => Promise<TokenUpgradeResponse>,
        private readonly replacements = new Map<string, Replacement>(),
    ) {
        this.origins = new Set(origins.map((url) => new URL(url).origin));
    }

    /** Opt in one already-vetted remote endpoint, sharing this client's exchange and credential cache. */
    forResource(url: string): TokenVersionRecovery {
        return new TokenVersionRecovery([url], this.upgrade, this.replacements);
    }

    authorization(value: string): string {
        const token = /^Bearer\s+(.+)$/i.exec(value)?.[1];
        if (!token) return value;
        const entry = this.replacements.get(token);
        if (!entry) return value;
        if (entry.expiresAt <= Date.now()) {
            this.replacements.delete(token);
            return value;
        }
        return entry.token ? `Bearer ${entry.token}` : value;
    }

    async recover(
        req: Request,
        res: Response,
        attempt: number,
        signal?: AbortSignal,
    ): Promise<ResponseRecovery | false | undefined> {
        if (!this.origins.has(new URL(req.url).origin) || (res.status !== 401 && res.status !== 503)) return undefined;
        const body: unknown = await res
            .clone()
            .json()
            .catch(() => undefined);
        const code = body && typeof body === 'object' && 'errorCode' in body ? body.errorCode : undefined;
        if (res.status === 503 && code === JWT_VERSION_ERROR.newer) {
            if (attempt >= 3) return false;
            const retryAfter = res.headers.get('retry-after');
            const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
            const delay = Number.isFinite(seconds)
                ? seconds * 1000
                : retryAfter
                  ? Date.parse(retryAfter) - Date.now()
                  : 1000 * 2 ** attempt;
            // An invalid or unreasonably long hint surfaces the original error instead of hot-looping.
            if (!Number.isFinite(delay) || delay < 0 || delay > 60_000) return false;
            return { delayMs: delay };
        }
        if (res.status !== 401 || code !== JWT_VERSION_ERROR.older) return undefined;
        if (attempt >= 1) return false; // At most one upgrade/replay of an old-token request.
        const original = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
        if (!original) return false;
        signal?.throwIfAborted();
        const replacement = await waitForUpgrade(this.replacement(original, req), signal);
        return { headers: { authorization: `Bearer ${replacement}` } };
    }

    private replacement(original: string, req: Request): Promise<string> {
        const cached = this.replacements.get(original);
        if (cached && cached.expiresAt > Date.now()) return cached.pending;
        const previous = decodeJWT(original);
        if (!Number.isFinite(previous.exp) || previous.exp * 1000 <= Date.now()) {
            return Promise.reject(
                new RequestError('The token has expired; obtain fresh credentials', req, 401, {
                    errorCode: 'TOKEN_EXPIRED',
                }),
            );
        }
        for (const [key, entry] of this.replacements) {
            if (entry.expiresAt <= Date.now()) this.replacements.delete(key);
        }
        // Bound retained credentials; a cache miss can safely exchange again.
        for (const key of this.replacements.keys()) {
            if (this.replacements.size < 8) break;
            this.replacements.delete(key);
        }
        const entry: Replacement = {
            expiresAt: previous.exp * 1000,
            pending: this.upgrade(original)
                .then((response) => {
                    const next = decodeJWT(response.token);
                    if (
                        response.token_type !== 'Bearer' ||
                        response.token === original ||
                        compareJwtVersion(next.version, previous.version ?? 0) !== 'newer' ||
                        next.version !== response.jwt_version ||
                        !Number.isFinite(next.exp) ||
                        next.exp > previous.exp ||
                        next.exp * 1000 <= Date.now()
                    ) {
                        throw new RequestError(
                            'STS did not provide a valid newer token without extending its lifetime',
                            req,
                            409,
                            { errorCode: 'TOKEN_UPGRADE_UNSUPPORTED' },
                        );
                    }
                    entry.token = response.token;
                    entry.expiresAt = next.exp * 1000;
                    return response.token;
                })
                .catch((error: unknown) => {
                    if (this.replacements.get(original) === entry) this.replacements.delete(original);
                    throw error;
                }),
        };
        this.replacements.set(original, entry);
        return entry.pending;
    }
}

/** A cancelled waiter must not cancel a concurrent request's shared exchange. The exchange has its own timeout. */
async function waitForUpgrade(pending: Promise<string>, signal?: AbortSignal): Promise<string> {
    if (!signal) return pending;
    signal.throwIfAborted();
    let onAbort: () => void = () => {};
    const aborted = new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
        return await Promise.race([pending, aborted]);
    } finally {
        signal.removeEventListener('abort', onAbort);
    }
}

/** Shared by the Studio SDK and standalone store client; no workflow state or token lifetime changes. */
export class VersionAwareFetchClient<T extends AbstractFetchClient<T>> extends AbstractFetchClient<T> {
    private tokenUpgradeUrl?: string;
    /** @internal Shared with the child store client so concurrent requests exchange only once. */
    tokenVersionRecovery?: TokenVersionRecovery;

    protected enableTokenVersionRecovery(tokenServerUrl: string, resourceUrls: string[]): void {
        const upgradeUrl = new URL('/token/upgrade', tokenServerUrl).toString();
        this.tokenUpgradeUrl = upgradeUrl;
        this.tokenVersionRecovery = new TokenVersionRecovery(resourceUrls, (token) =>
            this.post<TokenUpgradeResponse>(upgradeUrl, {
                headers: { authorization: `Bearer ${token}` },
                payload: {},
                recoverResponse: false,
                timeoutMs: 10_000,
                retryPolicy: { attempts: 3, methods: ['POST'], statuses: [429, 502, 503, 504] },
            }),
        );
    }

    /**
     * Recover version refusals from a remote endpoint receiving a Vertesia bearer token. The caller must
     * authorize the destination and supply its existing SSRF-safe transport; this does not validate URLs.
     * Do not use for third-party OAuth credentials or API keys. Ordinary HTTP responses remain untouched.
     * Only empty or string request bodies (including JSON) are replayed; other bodies are sent once.
     */
    async fetchWithTokenVersionRecovery(
        url: string,
        init: RequestInit,
        send: (url: string, init: RequestInit) => Promise<Response>,
    ): Promise<Response> {
        const recovery = this.tokenVersionRecovery?.forResource(url);
        if (!recovery || (init.body != null && typeof init.body !== 'string')) return send(url, init);
        // Reuse the SDK's bounded, abortable replay loop while retaining the caller's body and transport.
        const transport = new FetchClient(url, async (input) => {
            const req = input as Request; // ClientBase always dispatches a Request.
            return send(url, { ...init, headers: req.headers, signal: req.signal });
        });
        transport.headers = {};
        transport.handleConnectionError = () => {}; // The caller owns transport-error reporting.
        transport.withErrorFactory((error) =>
            error instanceof ConnectionError && error.payload instanceof Error ? error.payload : error,
        );
        transport.createRequest = async (requestUrl, requestInit) => {
            const headers = new Headers(requestInit.headers);
            const auth = headers.get('authorization');
            if (auth) headers.set('authorization', recovery.authorization(auth));
            return new Request(requestUrl, { ...init, ...requestInit, headers });
        };
        transport.recoverResponse = (req, res, attempt, signal) => recovery.recover(req, res, attempt, signal);
        return transport.request<Response>(init.method ?? 'GET', url, {
            headers: Object.fromEntries(new Headers(init.headers)),
            payload: init.body,
            jsonPayload: false,
            signal: init.signal ?? undefined,
            timeoutMs: false,
            retryPolicy: false,
            pacingRetry: false,
            reader: (res) => res,
        });
    }

    override withAuthCallback(authCb?: (() => Promise<string>) | null) {
        return super.withAuthCallback(
            authCb
                ? async () => {
                      const value = await authCb();
                      return this.tokenVersionRecovery?.authorization(value) ?? value;
                  }
                : authCb,
        );
    }

    override async createRequest(url: string, init: RequestInit, previous?: Request): Promise<Request> {
        const request = await super.createRequest(url, init, previous);
        if (url === this.tokenUpgradeUrl) return request; // Explicit upgrade calls must send exactly the supplied token.
        const auth = request.headers.get('authorization');
        const current = auth && this.tokenVersionRecovery?.authorization(auth);
        if (!current || current === auth) return request;
        const headers = new Headers(request.headers);
        headers.set('authorization', current);
        return new Request(request, { headers });
    }

    override async recoverResponse(req: Request, res: Response, attempt: number, signal?: AbortSignal) {
        return this.tokenVersionRecovery?.recover(req, res, attempt, signal);
    }
}
