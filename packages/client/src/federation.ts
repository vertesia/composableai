import type { OAuthTokenExchangeRequest, OAuthTokenExchangeResponse } from '@vertesia/common';

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** Client authentication fields a connection that sets `allowed_client_ids` requires. Server-side only. */
export type FederatedClientCredentials = Pick<
    OAuthTokenExchangeRequest,
    'client_id' | 'client_secret' | 'client_assertion' | 'client_assertion_type'
>;

export interface FederatedTokenExchangeOptions {
    /** Base URL of the Vertesia token service (STS), for example `https://sts.vertesia.io`. */
    stsUrl: string;
    /** ID of the organization's OIDC federation connection. It selects the policy; it is not a secret. */
    connectionId: string;
    /** OAuth resource the token is for: the audience the target Vertesia API accepts. */
    resource: string;
    /** The signed identity provider token for the signed-in user. */
    getSubjectToken: () => Promise<string>;
    subjectTokenType?: OAuthTokenExchangeRequest['subject_token_type'];
    /** Optional space-separated permission subset. Omit for the user's permissions within the connection policy. */
    scope?: string;
    /**
     * Client authentication, for a connection that requires it. Never use this in a browser: a secret or a
     * private key given to page JavaScript is public.
     */
    getClientCredentials?: () => Promise<FederatedClientCredentials>;
    fetch?: FetchFn;
}

export interface FederatedToken {
    access_token: string;
    /** Granted permissions, which can be narrower than requested. */
    scope: string;
    project_id: string;
    /**
     * When the token expires, in milliseconds of this machine's clock. Computed from `expires_in` and the time
     * the response arrived, so a clock that is off does not shorten or lengthen the token's life.
     */
    expires_at: number;
}

/** The token service refused the exchange. `error` is the OAuth error code, such as `invalid_grant`. */
export class FederatedTokenExchangeError extends Error {
    constructor(
        public readonly error: string,
        public readonly status: number,
        message?: string,
    ) {
        super(message ?? `Federated token exchange failed: ${error}`);
        this.name = 'FederatedTokenExchangeError';
    }

    /**
     * The user's session is over: the identity provider token, the user or the connection is no longer
     * accepted (`invalid_grant`), or there is no provider session at all (`login_required`, as an app's own
     * server answers). Retrying cannot help, so the app should sign the user in again.
     */
    get requiresSignIn(): boolean {
        return this.error === 'invalid_grant' || this.error === 'login_required';
    }
}

/** Exchange the user's identity provider token for a Vertesia access token scoped to one project. */
export async function exchangeFederatedToken(
    options: FederatedTokenExchangeOptions,
    projectId: string,
): Promise<FederatedToken> {
    const fetchImpl: FetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    const payload: OAuthTokenExchangeRequest = {
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        subject_token: await options.getSubjectToken(),
        subject_token_type: options.subjectTokenType ?? 'urn:ietf:params:oauth:token-type:jwt',
        federation_connection_id: options.connectionId,
        project_id: projectId,
        resource: options.resource,
        ...(options.scope ? { scope: options.scope } : {}),
        ...(options.getClientCredentials ? await options.getClientCredentials() : {}),
    };
    const response = await fetchImpl(new URL('/oauth/token', `${options.stsUrl.replace(/\/+$/, '')}/`).toString(), {
        method: 'POST',
        // A redirect that keeps the body (307, 308) would carry the provider token and the client secret to
        // wherever it points.
        redirect: 'error',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
    });
    const receivedAt = Date.now();
    const body = (await response.json().catch(() => undefined)) as
        | (Partial<OAuthTokenExchangeResponse> & { error?: string; error_description?: string })
        | undefined;
    if (!response.ok || !body?.access_token || typeof body.expires_in !== 'number') {
        throw new FederatedTokenExchangeError(
            body?.error ?? (response.ok ? 'invalid_response' : 'server_error'),
            response.status,
            body?.error_description,
        );
    }
    return {
        access_token: body.access_token,
        scope: body.scope ?? '',
        project_id: projectId,
        expires_at: receivedAt + body.expires_in * 1000,
    };
}

export interface FederatedTokenSourceOptions extends FederatedTokenExchangeOptions {
    /** Renew a token this many seconds before it expires. Defaults to 30. */
    renewBeforeSeconds?: number;
}

/**
 * Caches federated tokens per project for one signed-in user, renews them shortly before they expire, and
 * shares one exchange between callers that ask at the same time. Call {@link clear} when the user signs out.
 */
export class FederatedTokenSource {
    private readonly tokens = new Map<string, FederatedToken>();
    private readonly pending = new Map<string, Promise<FederatedToken>>();
    // Bumped by clear(), so an exchange that started before a sign-out cannot repopulate the cache.
    private generation = 0;

    constructor(private readonly options: FederatedTokenSourceOptions) {}

    /** A token for the project with at least `renewBeforeSeconds` of life left, exchanging one if needed. */
    getToken(projectId: string, opts: { forceRefresh?: boolean } = {}): Promise<FederatedToken> {
        const cached = this.tokens.get(projectId);
        const margin = (this.options.renewBeforeSeconds ?? 30) * 1000;
        if (!opts.forceRefresh && cached && cached.expires_at - margin > Date.now()) {
            return Promise.resolve(cached);
        }
        const inFlight = this.pending.get(projectId);
        if (inFlight !== undefined) return inFlight;
        const generation = this.generation;
        const exchange = exchangeFederatedToken(this.options, projectId)
            .then((token) => {
                if (generation === this.generation) this.tokens.set(projectId, token);
                return token;
            })
            .finally(() => {
                if (this.pending.get(projectId) === exchange) this.pending.delete(projectId);
            });
        this.pending.set(projectId, exchange);
        return exchange;
    }

    /** Forget every cached token, for example on sign-out. */
    clear(): void {
        this.generation++;
        this.tokens.clear();
        this.pending.clear();
    }
}
