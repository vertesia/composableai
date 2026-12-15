import { exchangeFederatedToken, type FederatedClientCredentials, FederatedTokenExchangeError } from '@vertesia/client';
import type { Context, Hono } from 'hono';
import {
    acquireRefreshLease,
    createSession,
    deleteSession,
    loadSession,
    openLogoutTicket,
    type ProviderSession,
    pkceChallenge,
    randomToken,
    readSessionId,
    releaseRefreshLease,
    replaceSession,
    type StoredSession,
    sealLogoutTicket,
    takeLogoutHint,
    takePendingLogin,
    writeLogoutHint,
    writePendingLogin,
    writeSessionId,
} from './federation-session.js';
import { type SessionStore, STORE_TIMEOUT_MS, sessionStoreFromEnv } from './federation-store.js';

export type { SessionStore, VersionedValue } from './federation-store.js';

/**
 * Sign-in with the organization's own identity provider, for `VITE_AUTH_MODE=federated`.
 *
 * This server runs the provider's sign-in (OpenID Connect authorization code flow with PKCE) and keeps the
 * provider's tokens in its session store (federation-store.ts), encrypted, named by an httpOnly cookie. The page
 * never holds them: it asks this server for a short-lived Vertesia token, which the server exchanges from the
 * session's own provider token through the organization's OIDC federation connection. A provider token copied from
 * elsewhere cannot be exchanged here, and with `APP_FEDERATION_CLIENT_ID` listed in the connection's allowed
 * clients, nowhere else either.
 *
 * - `GET  /api/auth/federation/login?return_to=/app/...`: redirects to the provider.
 * - `GET  /api/auth/federation/callback`: the provider's redirect URI; starts the session.
 * - `POST /api/auth/federation/token` `{ project_id }`: a Vertesia token for the session's user.
 * - `POST /api/auth/federation/logout`: ends the session, or the one a `logout_ticket` from a failed try names;
 *   answers where to navigate next for the provider's own
 *   sign-out, when it has one.
 * - `GET  /api/auth/federation/end-session`: right after a sign-out, redirects to the provider's sign-out.
 *
 * Server environment (never with a `VITE_` prefix unless stated, which would publish it in the page):
 * - `VITE_OIDC_FEDERATION_CONNECTION_ID`, `VITE_VERTESIA_STS_URL`, optional `VITE_FEDERATION_RESOURCE` (defaults
 *   to the token service URL) and `VITE_FEDERATION_SUBJECT_TOKEN_TYPE` (`id_token`, the default, `access_token`
 *   or `jwt`; it must be the connection's subject token type). The routes answer 404 without a connection.
 * - `APP_OIDC_ISSUER`, `APP_OIDC_CLIENT_ID`, optional `APP_OIDC_CLIENT_SECRET`: this app's client at the
 *   provider. Register `<origin>/api/auth/federation/callback` as its redirect URI.
 * - `APP_OIDC_SCOPES` (default `openid profile email offline_access`) and, for providers that need one to issue
 *   a JWT access token (Auth0), `APP_OIDC_AUDIENCE`.
 * - `APP_FEDERATION_SUBJECT_TOKEN`: with the `jwt` type, which provider token to send (`id_token` or
 *   `access_token`; default `id_token`).
 * - `APP_SESSION_SECRET`: at least 32 characters, encrypting the sessions and their cookies. Rotating it signs
 *   everyone out.
 * - `APP_SESSION_MAX_AGE_SECONDS`: how long a session lasts at most (default 12 hours).
 * - `APP_OIDC_PROVIDER_SIGN_OUT`: `false` keeps a sign-out in the app: it ends this app's session and, where the provider
 *   offers revocation, revokes its refresh token (best effort), but leaves the user signed in at the provider, so the next sign-in may not ask for credentials.
 *   By default (`true`) the browser also goes through the provider's sign-out.
 * - `APP_PUBLIC_ORIGIN`: the origin the browser uses for this app (`https://app.example.com`). Set it behind a proxy
 *   that ends TLS (Cloud Run, Fly.io, Docker), where the request this server receives is plain HTTP; by default the
 *   origin is taken from the request, which is right on Vercel and the HTTPS dev server.
 * - `APP_SESSION_STORE_URL` and `APP_SESSION_STORE_TOKEN`: the session store every server instance shares (Redis
 *   over HTTP), or `APP_SESSION_STORE=memory` for a single instance; see federation-store.ts.
 * - `APP_FEDERATION_CLIENT_ID`, `APP_FEDERATION_CLIENT_SECRET`: the confidential Vertesia client
 *   (`client_secret_post`) the exchange authenticates as.
 */
const BASE_PATH = '/api/auth/federation';
const CALLBACK_PATH = `${BASE_PATH}/callback`;
const END_SESSION_PATH = `${BASE_PATH}/end-session`;
const PROJECT_ID = /^[0-9a-f]{24}$/i;
/** Refresh the provider token when it has less than this left, so the exchange never sends an expired one. */
const REFRESH_BEFORE_MS = 60_000;
/** A provider token with less than this left is not sent: the token service could receive it expired. */
const MIN_USABLE_MS = 10_000;
/** Tolerated difference between this server's clock and the provider's, for `exp` and `iat`. */
const CLOCK_SKEW_MS = 60_000;
/** How long a refresh's result answers requests that read the session version it replaced. */
const REFRESH_RESULT_TTL_MS = 2 * 60_000;
/** The longest one request to the provider (discovery, token, revocation) may take. */
const PROVIDER_TIMEOUT_MS = 10_000;
/** The longest the token exchange at the Vertesia token service may take. */
const STS_TIMEOUT_MS = 10_000;
/**
 * How long a renewal holds the session's refresh token, at most: it releases it as soon as it is done. It outlasts
 * the renewal's slowest course (discovery and the token request, four store commands); a holder that outlives it
 * anyway is still safe, since its attempt record keeps the next holder from sending the refresh token.
 */
const REFRESH_LEASE_MS = 2 * PROVIDER_TIMEOUT_MS + 4 * STORE_TIMEOUT_MS;
/** While another request renews: how often to look for its renewal, and for how long. */
const RENEWAL_POLL_MS = 200;
const RENEWAL_WAIT_MS = PROVIDER_TIMEOUT_MS + 2_000;

class RenewalPendingError extends Error {
    constructor() {
        super('Another request is renewing the provider session and has not finished');
        this.name = 'RenewalPendingError';
    }
}

const DISCOVERY_TTL_MS = 60 * 60_000;
const DEFAULT_RETURN_PATH = '/app/';

type SubjectTokenType = 'id_token' | 'access_token' | 'jwt';

interface FederationServerConfig {
    connectionId: string;
    stsUrl: string;
    resource: string;
    subjectTokenType: SubjectTokenType;
    /** Which provider token is exchanged. */
    subjectToken: 'id_token' | 'access_token';
    credentials?: FederatedClientCredentials;
    issuer: string;
    clientId: string;
    clientSecret?: string;
    scopes: string;
    audience?: string;
    sessionSecret: string;
    sessionMaxAgeSeconds: number;
    /** `APP_OIDC_PROVIDER_SIGN_OUT`: whether a sign-out also ends the user's session at the provider. */
    providerSignOut: boolean;
    /** `APP_PUBLIC_ORIGIN`, when the request's own URL does not show the browser's origin. */
    publicOrigin?: string;
    store: SessionStore;
}

export interface FederationRouteOptions {
    /** Where sessions are kept; by default, the store the environment configures (federation-store.ts). */
    store?: SessionStore;
}

interface ProviderMetadata {
    issuer: string;
    authorization_endpoint: string;
    token_endpoint: string;
    end_session_endpoint?: string;
    revocation_endpoint?: string;
}

interface ProviderTokenResponse {
    id_token?: string;
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
}

class FederationConfigurationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'FederationConfigurationError';
    }
}

/**
 * The provider refused or lost the user's session: the page must sign the user in again. `endsSession` when the
 * session itself cannot continue (none, signed out, expired, or another user's); otherwise only this renewal failed,
 * and the current provider token still serves while it lasts.
 */
class LoginRequiredError extends Error {
    readonly endsSession: boolean;
    constructor(message: string, endsSession = false) {
        super(message);
        this.name = 'LoginRequiredError';
        this.endsSession = endsSession;
    }
}

/**
 * The authorization server refused the request with its own error answer (RFC 6749, 5.2: a 400, or a 401 for client
 * authentication, with an error code): it issued no tokens, so a refresh token it was sent is not spent. Any other
 * failure may come from a gateway in front of it, after the provider already rotated the token.
 */
class ProviderRefusal extends LoginRequiredError {
    /** The provider's error code (`invalid_grant`, `invalid_client`, ...). */
    readonly error: string;
    constructor(error: string) {
        super(`The identity provider refused the tokens: ${error}`);
        this.name = 'ProviderRefusal';
        this.error = error;
    }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Whether an endpoint that receives credentials is reached over TLS. Plain HTTP is accepted only on this machine's
 * loopback, for a provider run locally in development.
 */
function isSecureEndpoint(value: string | undefined): boolean {
    if (!value) return false;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
    } catch {
        return false;
    }
}

/** `APP_PUBLIC_ORIGIN`: a bare origin, over TLS unless on loopback, since the session cookies are `Secure`. */
function readPublicOrigin(value: string | undefined): string | undefined {
    if (!value) return undefined;
    let url: URL | undefined;
    try {
        url = new URL(value);
    } catch {
        url = undefined;
    }
    if (!url || !isSecureEndpoint(value) || url.origin !== value.replace(/\/$/, '')) {
        throw new FederationConfigurationError('APP_PUBLIC_ORIGIN must be an origin such as https://app.example.com');
    }
    return url.origin;
}

function readConfig(options: FederationRouteOptions): FederationServerConfig | undefined {
    const env = process.env;
    const connectionId = env.VITE_OIDC_FEDERATION_CONNECTION_ID?.trim();
    if (!connectionId) return undefined;
    const required = (name: string) => {
        const value = env[name]?.trim();
        if (!value) throw new FederationConfigurationError(`${name} is not set`);
        return value;
    };
    const stsUrl = required('VITE_VERTESIA_STS_URL');
    if (!isSecureEndpoint(stsUrl)) throw new FederationConfigurationError('VITE_VERTESIA_STS_URL must use https');
    if (!isSecureEndpoint(env.APP_OIDC_ISSUER?.trim())) {
        throw new FederationConfigurationError('APP_OIDC_ISSUER must use https');
    }
    const sessionSecret = required('APP_SESSION_SECRET');
    if (sessionSecret.length < 32) throw new FederationConfigurationError('APP_SESSION_SECRET is too short');
    const clientId = env.APP_FEDERATION_CLIENT_ID?.trim();
    const clientSecret = env.APP_FEDERATION_CLIENT_SECRET?.trim();
    if (Boolean(clientId) !== Boolean(clientSecret)) {
        throw new FederationConfigurationError('Set both APP_FEDERATION_CLIENT_ID and APP_FEDERATION_CLIENT_SECRET');
    }
    const subjectTokenType = (env.VITE_FEDERATION_SUBJECT_TOKEN_TYPE?.trim() || 'id_token') as SubjectTokenType;
    if (!['id_token', 'access_token', 'jwt'].includes(subjectTokenType)) {
        throw new FederationConfigurationError(
            'VITE_FEDERATION_SUBJECT_TOKEN_TYPE must be id_token, access_token or jwt',
        );
    }
    const chosen = env.APP_FEDERATION_SUBJECT_TOKEN?.trim() || 'id_token';
    if (chosen !== 'id_token' && chosen !== 'access_token') {
        throw new FederationConfigurationError('APP_FEDERATION_SUBJECT_TOKEN must be id_token or access_token');
    }
    const publicOrigin = readPublicOrigin(env.APP_PUBLIC_ORIGIN?.trim());
    const providerSignOut = env.APP_OIDC_PROVIDER_SIGN_OUT?.trim().toLowerCase() || 'true';
    if (providerSignOut !== 'true' && providerSignOut !== 'false') {
        throw new FederationConfigurationError('APP_OIDC_PROVIDER_SIGN_OUT must be true or false');
    }
    const maxAge = Number(env.APP_SESSION_MAX_AGE_SECONDS || 12 * 60 * 60);
    if (!Number.isInteger(maxAge) || maxAge < 300) {
        throw new FederationConfigurationError('APP_SESSION_MAX_AGE_SECONDS must be at least 300');
    }
    return {
        connectionId,
        stsUrl,
        resource: env.VITE_FEDERATION_RESOURCE?.trim() || stsUrl,
        subjectTokenType,
        subjectToken: subjectTokenType === 'jwt' ? chosen : subjectTokenType,
        credentials: clientId && clientSecret ? { client_id: clientId, client_secret: clientSecret } : undefined,
        issuer: required('APP_OIDC_ISSUER').replace(/\/+$/, ''),
        clientId: required('APP_OIDC_CLIENT_ID'),
        clientSecret: env.APP_OIDC_CLIENT_SECRET?.trim() || undefined,
        scopes: env.APP_OIDC_SCOPES?.trim() || 'openid profile email offline_access',
        audience: env.APP_OIDC_AUDIENCE?.trim() || undefined,
        sessionSecret,
        sessionMaxAgeSeconds: maxAge,
        providerSignOut: providerSignOut === 'true',
        publicOrigin,
        store: options.store ?? sessionStoreFromEnv(env, isSecureEndpoint),
    };
}

const discovery = new Map<string, { metadata: ProviderMetadata; expires: number }>();

async function providerMetadata(issuer: string): Promise<ProviderMetadata> {
    const cached = discovery.get(issuer);
    if (cached && cached.expires > Date.now()) return cached.metadata;
    const response = await fetch(`${issuer}/.well-known/openid-configuration`, {
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
        headers: { accept: 'application/json' },
        redirect: 'error',
    });
    const metadata = (await response.json().catch(() => undefined)) as ProviderMetadata | undefined;
    if (
        !response.ok ||
        !metadata?.authorization_endpoint ||
        !metadata.token_endpoint ||
        metadata.issuer?.replace(/\/+$/, '') !== issuer
    ) {
        throw new Error(`The identity provider's discovery document is unusable (HTTP ${response.status})`);
    }
    // The token endpoint receives this app's client secret and the user's refresh token, the authorization endpoint
    // the user's sign-in, and the sign-out endpoint the ID token: all over TLS (OpenID Connect Core 3.1.2.1, 3.1.3).
    const endpoints = [
        metadata.authorization_endpoint,
        metadata.token_endpoint,
        metadata.end_session_endpoint,
        metadata.revocation_endpoint,
    ];
    if (!endpoints.every((endpoint) => endpoint === undefined || isSecureEndpoint(endpoint))) {
        throw new Error("The identity provider's discovery document lists an endpoint without https");
    }
    discovery.set(issuer, { metadata, expires: Date.now() + DISCOVERY_TTL_MS });
    return metadata;
}

/** The claims of a JWT, read without verifying it: the token service verifies what it is sent. */
function jwtClaims(token: string): Record<string, unknown> | undefined {
    try {
        const payload = token.split('.')[1];
        return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
    } catch {
        return undefined;
    }
}

async function providerTokens(
    config: FederationServerConfig,
    metadata: ProviderMetadata,
    params: Record<string, string>,
): Promise<ProviderTokenResponse> {
    const response = await fetch(metadata.token_endpoint, {
        method: 'POST',
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
        // A redirect would carry the client secret and the refresh token to wherever it points.
        redirect: 'error',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({
            ...params,
            client_id: config.clientId,
            ...(config.clientSecret ? { client_secret: config.clientSecret } : {}),
        }),
    });
    const body = (await response.json().catch(() => undefined)) as ProviderTokenResponse | undefined;
    if (response.ok && body) return body;
    if ((response.status === 400 || response.status === 401) && typeof body?.error === 'string') {
        throw new ProviderRefusal(body.error);
    }
    if (response.status >= 400 && response.status < 500) {
        throw new LoginRequiredError(
            `The identity provider's token endpoint refused the request (HTTP ${response.status})`,
        );
    }
    // A 5xx, even with a JSON error a gateway wrote, or an unreadable answer: the provider may have issued tokens.
    throw new Error(`The identity provider's token endpoint failed (HTTP ${response.status})`);
}

/**
 * The ID token's claims when it is valid for this app (OpenID Connect Core 3.1.3.7 and, on refresh, 12.2), or
 * `undefined`. It came straight from the provider's token endpoint over TLS, which the specification accepts in
 * place of checking its signature here; the token service verifies the signature when it is the subject token.
 */
function validIdToken(
    config: FederationServerConfig,
    metadata: ProviderMetadata,
    idToken: string,
    expected: { nonce: string } | { issuer: string; subject: string },
): { iss: string; sub: string } | undefined {
    const claims = jwtClaims(idToken);
    if (!claims) return undefined;
    const now = Date.now();
    const audiences: unknown[] =
        typeof claims.aud === 'string' ? [claims.aud] : Array.isArray(claims.aud) ? claims.aud : [];
    const trusted = new Set([config.clientId, ...(config.audience ? [config.audience] : [])]);
    const valid =
        claims.iss === metadata.issuer &&
        typeof claims.sub === 'string' &&
        claims.sub !== '' &&
        audiences.includes(config.clientId) &&
        audiences.every((audience) => typeof audience === 'string' && trusted.has(audience)) &&
        // With several audiences, or an authorized party at all, that party must be this app.
        (audiences.length === 1 && claims.azp === undefined ? true : claims.azp === config.clientId) &&
        typeof claims.exp === 'number' &&
        claims.exp * 1000 + CLOCK_SKEW_MS > now &&
        typeof claims.iat === 'number' &&
        claims.iat * 1000 - CLOCK_SKEW_MS <= now &&
        ('nonce' in expected
            ? claims.nonce === expected.nonce
            : claims.iss === expected.issuer && claims.sub === expected.subject);
    return valid ? { iss: claims.iss as string, sub: claims.sub as string } : undefined;
}

/** The session from a provider token response, or an error when it lacks the token the connection needs. */
function sessionFrom(
    config: FederationServerConfig,
    tokens: ProviderTokenResponse,
    identity: { issuer: string; subject: string },
    previous?: ProviderSession,
): ProviderSession {
    const common = {
        id: previous?.id ?? randomToken(),
        // Providers that do not rotate refresh tokens omit them on refresh: keep the one we have.
        refresh_token: tokens.refresh_token ?? previous?.refresh_token,
        id_token: tokens.id_token ?? previous?.id_token,
        issuer: identity.issuer,
        subject: identity.subject,
        created_at: previous?.created_at ?? Date.now(),
    };
    const subject = config.subjectToken === 'id_token' ? tokens.id_token : tokens.access_token;
    if (!subject) {
        if (!previous) throw new LoginRequiredError(`The identity provider returned no ${config.subjectToken}`);
        // A refresh may leave the ID token out (OpenID Connect Core 12.2): keep the current one while it lasts.
        return {
            ...common,
            subject_token: previous.subject_token,
            subject_expires_at: previous.subject_expires_at,
            subject_not_renewable: true,
        };
    }
    const exp = jwtClaims(subject)?.exp;
    const expiresAt =
        typeof exp === 'number'
            ? exp * 1000
            : Date.now() + (typeof tokens.expires_in === 'number' ? tokens.expires_in : 300) * 1000;
    return { ...common, subject_token: subject, subject_expires_at: expiresAt };
}

function sessionAgeLeft(config: FederationServerConfig, session: ProviderSession): number {
    return Math.floor((session.created_at + config.sessionMaxAgeSeconds * 1000 - Date.now()) / 1000);
}

/**
 * Where to send the user after the sign-in: a URL of this app's own origin, as the browser will resolve it, or the
 * app's home. Anything else would make the sign-in an open redirect. The parsed URL is what is returned, so the
 * redirect cannot resolve differently from what was checked.
 */
function safeReturnUrl(value: string | undefined, origin: string): string {
    const home = new URL(DEFAULT_RETURN_PATH, origin).href;
    if (!value) return home;
    try {
        const url = new URL(value, origin);
        return url.origin === origin ? url.href : home;
    } catch {
        return home;
    }
}

function oauthError(c: Context, status: 400 | 401 | 403 | 404 | 500 | 502 | 503, error: string) {
    return c.json({ error }, status, { 'Cache-Control': 'no-store' });
}

/** Run a route with the configuration, answering 404 when federation is off and 500 when it is misconfigured. */
async function withConfig(
    c: Context,
    options: FederationRouteOptions,
    handler: (config: FederationServerConfig) => Promise<Response>,
) {
    let config: FederationServerConfig | undefined;
    try {
        config = readConfig(options);
    } catch (error: unknown) {
        console.error('Federated sign-in is misconfigured', error);
        return oauthError(c, 500, 'server_error');
    }
    if (!config) return oauthError(c, 404, 'not_found');
    return handler(config);
}

/** Session-changing POSTs only from this app's own pages. The session cookie is SameSite=Lax, which allows
 * same-site but cross-origin requests to carry it. */
function sameOrigin(c: Context, config: FederationServerConfig): boolean {
    return c.req.header('origin') === appOrigin(c, config);
}

/** The origin the browser uses for this app: behind a proxy that ends TLS, the request's own URL is plain HTTP. */
function appOrigin(c: Context, config: FederationServerConfig): string {
    return config.publicOrigin ?? new URL(c.req.url).origin;
}

async function login(c: Context, config: FederationServerConfig) {
    const metadata = await providerMetadata(config.issuer);
    const pending = {
        state: randomToken(),
        nonce: randomToken(),
        code_verifier: randomToken(48),
        return_to: safeReturnUrl(c.req.query('return_to'), appOrigin(c, config)),
    };
    await writePendingLogin(c, config.sessionSecret, pending);
    const url = new URL(metadata.authorization_endpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', config.clientId);
    url.searchParams.set('redirect_uri', new URL(CALLBACK_PATH, appOrigin(c, config)).toString());
    url.searchParams.set('scope', config.scopes);
    url.searchParams.set('state', pending.state);
    url.searchParams.set('nonce', pending.nonce);
    url.searchParams.set('code_challenge', await pkceChallenge(pending.code_verifier));
    url.searchParams.set('code_challenge_method', 'S256');
    if (config.audience) url.searchParams.set('audience', config.audience);
    return c.redirect(url.toString(), 302);
}

async function callback(c: Context, config: FederationServerConfig) {
    const pending = await takePendingLogin(c, config.sessionSecret);
    const state = c.req.query('state');
    if (!pending || !state || state !== pending.state) return oauthError(c, 400, 'invalid_request');
    const returnTo = safeReturnUrl(pending.return_to, appOrigin(c, config));
    const code = c.req.query('code');
    // A refusal or a cancelled sign-in at the provider: back to the app, which offers to sign in again.
    if (!code) return c.redirect(returnTo, 302);
    try {
        const metadata = await providerMetadata(config.issuer);
        const tokens = await providerTokens(config, metadata, {
            grant_type: 'authorization_code',
            code,
            redirect_uri: new URL(CALLBACK_PATH, appOrigin(c, config)).toString(),
            code_verifier: pending.code_verifier,
        });
        const identity = tokens.id_token
            ? validIdToken(config, metadata, tokens.id_token, { nonce: pending.nonce })
            : undefined;
        if (!identity) return oauthError(c, 400, 'invalid_grant');
        const session = sessionFrom(config, tokens, { issuer: identity.iss, subject: identity.sub });
        const previous = await readSessionId(c, config.sessionSecret);
        await createSession(config.store, config.sessionSecret, session, config.sessionMaxAgeSeconds);
        // The browser's previous session ends here: a renewal of it still running cannot store it any more.
        if (previous) {
            await deleteSession(config.store, previous).catch((error: unknown) => {
                console.warn('The previous session could not be deleted', error);
            });
        }
        // The only write of the session cookie besides the sign-out's: a renewal never changes it.
        await writeSessionId(c, config.sessionSecret, session.id, config.sessionMaxAgeSeconds);
        return c.redirect(returnTo, 302);
    } catch (error: unknown) {
        if (error instanceof LoginRequiredError) return c.redirect(returnTo, 302);
        console.error('Federated sign-in could not complete', error);
        return oauthError(c, 502, 'server_error');
    }
}

/** Renewals in progress or just done on this instance, by the session and version they renew. */
const refreshes = new Map<string, { result: Promise<ProviderSession>; expires: number }>();

async function refreshSession(
    config: FederationServerConfig,
    metadata: ProviderMetadata,
    session: ProviderSession,
): Promise<ProviderSession> {
    const tokens = await providerTokens(config, metadata, {
        grant_type: 'refresh_token',
        refresh_token: session.refresh_token ?? '',
        scope: config.scopes,
    });
    // A new ID token must be the same user's (OpenID Connect Core 12.2).
    if (
        tokens.id_token &&
        !validIdToken(config, metadata, tokens.id_token, { issuer: session.issuer, subject: session.subject })
    ) {
        throw new LoginRequiredError('The refreshed ID token is not valid for this session', true);
    }
    return sessionFrom(config, tokens, { issuer: session.issuer, subject: session.subject }, session);
}

/** The stored session now, or `LoginRequiredError` when it is gone (signed out, or replaced by a new sign-in). */
async function storedNow(config: FederationServerConfig, id: string): Promise<StoredSession> {
    const current = await loadSession(config.store, config.sessionSecret, id);
    if (!current) throw new LoginRequiredError('Signed out', true);
    return current;
}

const usable = (session: ProviderSession) => session.subject_expires_at - Date.now() > MIN_USABLE_MS;

/** Whether the stored session needs no renewal from this request: renewed meanwhile, or not renewable. */
const renewalDone = (session: ProviderSession) =>
    session.subject_expires_at - Date.now() > REFRESH_BEFORE_MS ||
    !session.refresh_token ||
    session.subject_not_renewable === true;

/**
 * Renew the session. Only the holder of the session's refresh lease, on any instance, calls the provider; the others
 * keep using the current token while it lasts, or wait for the holder's renewal. The renewal is stored only over the
 * version it renewed: a sign-out deletes the session and a new sign-in replaces it, so a renewal that finishes
 * afterwards stores nothing.
 *
 * Before the refresh token goes to the provider, the session records the attempt (`refresh_attempted_at`). A provider
 * that rotates refresh tokens may complete a refresh whose answer never reaches this server (a timeout), or whose
 * renewal the store then fails to save: the stored refresh token is then spent, and sending it again would trip the
 * provider's reuse detection, which revokes the user's tokens. A holder that finds the record of an earlier attempt
 * never sends the token: the current subject token serves until it expires, then the user signs in again.
 */
async function renewSession(config: FederationServerConfig, stored: StoredSession): Promise<ProviderSession> {
    const { store, sessionSecret } = config;
    const deadline = Date.now() + RENEWAL_WAIT_MS;
    let lease = await acquireRefreshLease(store, stored.id, REFRESH_LEASE_MS);
    while (!lease) {
        if (usable(stored.session)) return stored.session;
        if (Date.now() > deadline) throw new RenewalPendingError();
        await new Promise((resolve) => setTimeout(resolve, RENEWAL_POLL_MS));
        const current = await storedNow(config, stored.id);
        if (usable(current.session)) return current.session;
        lease = await acquireRefreshLease(store, stored.id, REFRESH_LEASE_MS);
    }
    try {
        const current = await storedNow(config, stored.id);
        // Renewed by another request between this one's read and its lease: that renewal spent the token.
        if (renewalDone(current.session)) return current.session;
        if (current.session.refresh_attempted_at) {
            throw new LoginRequiredError('An earlier refresh of this session has no known outcome');
        }
        const metadata = await providerMetadata(config.issuer);
        const ttl = sessionAgeLeft(config, current.session);
        const attempt: StoredSession = {
            id: current.id,
            version: current.version + 1,
            session: { ...current.session, refresh_attempted_at: Date.now() },
        };
        // If the record cannot be stored, the provider never sees the refresh token.
        if (!(await replaceSession(store, sessionSecret, current, attempt.session, ttl))) {
            return (await storedNow(config, stored.id)).session;
        }
        let renewed: ProviderSession;
        try {
            renewed = await refreshSession(config, metadata, current.session);
        } catch (error: unknown) {
            // The provider's own refusal spent nothing. `invalid_grant` means the refresh token is no longer valid
            // (expired, revoked): it is dropped, so the current subject token serves while it lasts and the user then
            // signs in again, rather than every request sending it again. After another refusal (`invalid_client`,
            // say) a later request may try again. Any other failure may have rotated the token, so the record stays.
            if (error instanceof ProviderRefusal) {
                const after: ProviderSession =
                    error.error === 'invalid_grant'
                        ? { ...current.session, refresh_token: undefined }
                        : current.session;
                await replaceSession(store, sessionSecret, attempt, after, ttl).catch((cause: unknown) => {
                    console.warn('The refresh attempt could not be cleared; the next renewal needs a sign-in', cause);
                });
            }
            throw error;
        }
        let saved: boolean;
        try {
            // `sessionFrom` builds the renewal from the provider's answer, without the attempt's record.
            saved = await replaceSession(store, sessionSecret, attempt, renewed, sessionAgeLeft(config, renewed));
        } catch (error: unknown) {
            // The rotated refresh token is lost with this request; the record keeps the spent one from being sent
            // again. This request uses the new subject token, and the user signs in again once the stored one expires.
            console.error('The renewed session could not be stored; its next renewal needs a new sign-in', error);
            return renewed;
        }
        if (saved) return renewed;
        // Deleted while the provider answered (the lease keeps other renewals out): the rotated refresh token
        // belongs to no session now.
        const latest = await loadSession(store, sessionSecret, stored.id);
        if (latest) return latest.session;
        if (renewed.refresh_token && renewed.refresh_token !== current.session.refresh_token) {
            if (metadata.revocation_endpoint) {
                await revokeRefreshToken(config, metadata.revocation_endpoint, renewed.refresh_token);
            }
        }
        throw new LoginRequiredError('Signed out', true);
    } finally {
        await releaseRefreshLease(store, stored.id, lease).catch((error: unknown) => {
            console.warn('The refresh lease could not be released; it expires on its own', error);
        });
    }
}

/**
 * One renewal per session version on this instance: requests, or tabs without Web Locks, that read the same version
 * share it, including for a while after it finished.
 */
async function refreshOnce(config: FederationServerConfig, stored: StoredSession): Promise<ProviderSession> {
    const key = `${stored.id}:${stored.version}`;
    const now = Date.now();
    for (const [entry, value] of refreshes) if (value.expires <= now) refreshes.delete(entry);
    const existing = refreshes.get(key);
    if (existing) return existing.result;
    const result = renewSession(config, stored);
    refreshes.set(key, { result, expires: now + REFRESH_RESULT_TTL_MS });
    result.catch(() => refreshes.delete(key));
    return result;
}

/** The session with a usable provider token, renewed when it is about to expire. */
async function currentSession(c: Context, config: FederationServerConfig): Promise<ProviderSession> {
    const id = await readSessionId(c, config.sessionSecret);
    const stored = id ? await loadSession(config.store, config.sessionSecret, id) : undefined;
    if (!stored?.session.subject) throw new LoginRequiredError('No session', true);
    const session = stored.session;
    if (sessionAgeLeft(config, session) <= 0) {
        await deleteSession(config.store, stored.id);
        throw new LoginRequiredError('The session expired', true);
    }
    const left = session.subject_expires_at - Date.now();
    if (left > REFRESH_BEFORE_MS) return session;
    if (!session.refresh_token || session.subject_not_renewable) {
        if (left > MIN_USABLE_MS) return session;
        throw new LoginRequiredError('The provider session expired');
    }
    let renewed: ProviderSession;
    try {
        renewed = await refreshOnce(config, stored);
    } catch (error: unknown) {
        if (error instanceof LoginRequiredError && error.endsSession) {
            // Signed out already, or another user's ID token: the session ends.
            await deleteSession(config.store, stored.id).catch(() => undefined);
            throw error;
        }
        // The provider may be briefly unavailable: the current token still serves while it lasts, as of now, since the
        // failed renewal took time of its own. Past that, a transient failure stays one (503, the page tries again)
        // rather than an expired token sent on to the token service, which would refuse it and sign the user out.
        if (usable(session)) {
            console.warn('The provider session could not be renewed yet; using the current token', error);
            return session;
        }
        throw error;
    }
    if (renewed.subject_expires_at - Date.now() <= MIN_USABLE_MS) {
        throw new LoginRequiredError('The provider session expired');
    }
    return renewed;
}

async function token(c: Context, config: FederationServerConfig) {
    if (!sameOrigin(c, config)) return oauthError(c, 403, 'invalid_origin');
    const body = (await c.req.json().catch(() => undefined)) as { project_id?: unknown } | undefined;
    const projectId = body?.project_id;
    if (typeof projectId !== 'string' || !PROJECT_ID.test(projectId)) return oauthError(c, 400, 'invalid_request');

    let session: ProviderSession;
    try {
        session = await currentSession(c, config);
    } catch (error: unknown) {
        // The cookie is left alone: by the time this answers, the browser may hold a newer session's.
        if (error instanceof LoginRequiredError) return oauthError(c, 401, 'login_required');
        console.error('The provider session could not be renewed', error);
        return oauthError(c, 503, 'temporarily_unavailable');
    }

    const credentials = config.credentials;
    try {
        const exchanged = await exchangeFederatedToken(
            {
                stsUrl: config.stsUrl,
                connectionId: config.connectionId,
                resource: config.resource,
                subjectTokenType: `urn:ietf:params:oauth:token-type:${config.subjectTokenType}`,
                getSubjectToken: () => Promise.resolve(session.subject_token),
                getClientCredentials: credentials ? () => Promise.resolve(credentials) : undefined,
                // The page waits for this behind the lock its other tabs need to renew: a stalled token service
                // fails the request instead.
                fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(STS_TIMEOUT_MS) }),
            },
            projectId,
        );
        return c.json(
            {
                access_token: exchanged.access_token,
                token_type: 'Bearer',
                expires_in: Math.max(0, Math.floor((exchanged.expires_at - Date.now()) / 1000)),
                scope: exchanged.scope,
            },
            200,
            { 'Cache-Control': 'no-store' },
        );
    } catch (error: unknown) {
        if (error instanceof FederatedTokenExchangeError) {
            // A refused user ends the session in the page; a refused client is this server's own configuration,
            // which the page must not mistake for a signed-out user. Never log either token.
            if (error.error === 'invalid_client' || error.error === 'unauthorized_client') {
                console.error(`The token service refused this app's client: ${error.error}`);
                return oauthError(c, 500, 'server_error');
            }
            if (error.status === 503) return oauthError(c, 503, 'temporarily_unavailable');
            return oauthError(c, error.status >= 500 ? 502 : 400, error.error);
        }
        console.error('Federation exchange failed', error);
        return oauthError(c, 502, 'server_error');
    }
}

async function logout(c: Context, config: FederationServerConfig) {
    if (!sameOrigin(c, config)) return oauthError(c, 403, 'invalid_origin');
    const body = (await c.req.json().catch(() => undefined)) as { logout_ticket?: unknown } | undefined;
    const cookieId = await readSessionId(c, config.sessionSecret);
    // A try after a failed sign-out ends the session the user chose to end, not whatever the cookie names now: another
    // tab may have signed in since.
    let id = cookieId;
    if (body?.logout_ticket !== undefined) {
        id =
            typeof body.logout_ticket === 'string'
                ? await openLogoutTicket(config.sessionSecret, body.logout_ticket)
                : undefined;
        if (!id) return oauthError(c, 400, 'invalid_request');
    }
    const newerSession = cookieId !== undefined && cookieId !== id;
    let session: ProviderSession | undefined;
    if (id) {
        try {
            session = (await loadSession(config.store, config.sessionSecret, id))?.session;
            await deleteSession(config.store, id);
        } catch (error: unknown) {
            // The session would stay usable until it expires: report the failure, with a ticket naming this session
            // for the page's next try, and keep the cookie. Revoking the refresh token at least stops its renewals.
            console.error('The session could not be deleted at sign-out', error);
            if (session?.refresh_token) {
                const metadata = await providerMetadata(config.issuer).catch(() => undefined);
                if (metadata?.revocation_endpoint) {
                    await revokeRefreshToken(config, metadata.revocation_endpoint, session.refresh_token);
                }
            }
            const ticket = await sealLogoutTicket(config.sessionSecret, id, config.sessionMaxAgeSeconds);
            return c.json({ error: 'temporarily_unavailable', logout_ticket: ticket }, 503, {
                'Cache-Control': 'no-store',
            });
        }
    }
    // The cookie is left as it is: deleting the session already makes it name nothing, and the browser may hold a
    // newer session's cookie by the time this answer arrives (another tab signed in while it was on its way), which
    // a deletion by name would erase. The next sign-in replaces it, and it expires with the session's lifetime.
    let endSessionUrl: string | undefined;
    try {
        const metadata = await providerMetadata(config.issuer);
        if (session?.refresh_token && metadata.revocation_endpoint) {
            await revokeRefreshToken(config, metadata.revocation_endpoint, session.refresh_token);
        }
        // A newer session in the request's cookie signed in with the provider's session: leave that one too.
        if (config.providerSignOut && metadata.end_session_endpoint && !newerSession) {
            // The ID token hint stays in an httpOnly cookie: the page navigates, and this server redirects.
            await writeLogoutHint(c, config.sessionSecret, session?.id_token);
            endSessionUrl = END_SESSION_PATH;
        }
    } catch (error: unknown) {
        // The local session is gone either way; the provider's own session then outlives it.
        console.warn('The identity provider sign-out is unavailable', error);
    }
    return c.json({ end_session_url: endSessionUrl }, 200, { 'Cache-Control': 'no-store' });
}

/**
 * The provider's sign-out, as a navigation right after a sign-out: only then does this browser hold the hint
 * cookie, so another site cannot sign the user out of the provider through this route. A browser that signed in
 * again since (another tab, while the sign-out was on its way) keeps the provider's session, which the new app
 * session signed in with.
 */
async function endSession(c: Context, config: FederationServerConfig) {
    const home = new URL(DEFAULT_RETURN_PATH, appOrigin(c, config)).toString();
    const hint = await takeLogoutHint(c, config.sessionSecret);
    if (!hint || !config.providerSignOut) return c.redirect(home, 302);
    if (await signedInAgain(c, config)) return c.redirect(home, 302);
    try {
        const metadata = await providerMetadata(config.issuer);
        if (!metadata.end_session_endpoint) return c.redirect(home, 302);
        const url = new URL(metadata.end_session_endpoint);
        url.searchParams.set('client_id', config.clientId);
        url.searchParams.set('post_logout_redirect_uri', home);
        if (hint.id_token) url.searchParams.set('id_token_hint', hint.id_token);
        c.header('Cache-Control', 'no-store');
        c.header('Referrer-Policy', 'no-referrer');
        return c.redirect(url.toString(), 302);
    } catch (error: unknown) {
        console.warn('The identity provider sign-out is unavailable', error);
        return c.redirect(home, 302);
    }
}

/** Whether the browser's cookie names a live session: the one the sign-out ended no longer exists. */
async function signedInAgain(c: Context, config: FederationServerConfig): Promise<boolean> {
    const id = await readSessionId(c, config.sessionSecret);
    if (!id) return false;
    try {
        return (await loadSession(config.store, config.sessionSecret, id)) !== undefined;
    } catch (error: unknown) {
        // Unknown: ending the provider's session could sign out a new one, while skipping it only leaves the user
        // signed in at the provider, as when it has no sign-out endpoint.
        console.warn('The session store is unavailable; the provider sign-out is skipped', error);
        return true;
    }
}

/**
 * Revoke the session's refresh token at the provider (RFC 7009), so neither a copy of the old cookie nor a renewal
 * still running elsewhere can renew the session. Best effort: the local session is gone either way.
 */
async function revokeRefreshToken(config: FederationServerConfig, endpoint: string, refreshToken: string) {
    try {
        const response = await fetch(endpoint, {
            method: 'POST',
            // A provider that stalls must not hold the sign-out, and the page's lock with it, which other tabs
            // need to renew: past the timeout the sign-out goes on, its session already deleted.
            signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
            redirect: 'error',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                token: refreshToken,
                token_type_hint: 'refresh_token',
                client_id: config.clientId,
                ...(config.clientSecret ? { client_secret: config.clientSecret } : {}),
            }),
        });
        if (!response.ok)
            console.warn(`The identity provider did not revoke the refresh token (HTTP ${response.status})`);
    } catch (error: unknown) {
        console.warn('The identity provider did not revoke the refresh token', error);
    }
}

export function registerFederationRoutes(app: Hono, options: FederationRouteOptions = {}): void {
    app.get(`${BASE_PATH}/login`, (c) => withConfig(c, options, (config) => login(c, config)));
    app.get(CALLBACK_PATH, (c) => withConfig(c, options, (config) => callback(c, config)));
    app.post(`${BASE_PATH}/token`, (c) => withConfig(c, options, (config) => token(c, config)));
    app.post(`${BASE_PATH}/logout`, (c) => withConfig(c, options, (config) => logout(c, config)));
    app.get(END_SESSION_PATH, (c) => withConfig(c, options, (config) => endSession(c, config)));
}
