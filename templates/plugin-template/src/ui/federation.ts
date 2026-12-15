import {
    FederatedTokenExchangeError,
    type FederatedTokenExchangeOptions,
    FederatedTokenSource,
} from '@vertesia/client';
import type { FederatedSessionToken, FederationConfig } from '@vertesia/ui/env';

import { getProviderToken, signInWithProvider, signOutOfProvider } from './federation-provider.js';

/** The tool server's sign-in routes (src/tool-server/federation.ts). */
const FEDERATION_ROUTES = '/api/auth/federation';
/** Held by every renewal and the sign-out, across this app's tabs. */
const TOKEN_LOCK = 'vertesia-federated-session';
/** A sign-out the server could not complete is tried again after these waits, with the ticket it answered. */
const SIGN_OUT_RETRY_DELAYS_MS = [0, 500, 2000];

/**
 * From the server's answer to a sign-out it could not complete: names the session the user chose to end, so the next
 * tries, automatic or the user's "Sign out again", end that one, even if another tab signed in meanwhile.
 */
let pendingLogoutTicket: string | undefined;

type SubjectTokenType = NonNullable<FederatedTokenExchangeOptions['subjectTokenType']>;

/** The connection's subject token type: the token service refuses any other. */
function subjectTokenType(): SubjectTokenType {
    const configured = import.meta.env.VITE_FEDERATION_SUBJECT_TOKEN_TYPE?.trim() || 'id_token';
    if (configured !== 'id_token' && configured !== 'access_token' && configured !== 'jwt') {
        throw new Error('VITE_FEDERATION_SUBJECT_TOKEN_TYPE must be id_token, access_token or jwt.');
    }
    return `urn:ietf:params:oauth:token-type:${configured}`;
}

function projectFor(projectId: string | undefined): string {
    const project = projectId ?? import.meta.env.VITE_VERTESIA_PROJECT_ID?.trim();
    if (!project) {
        throw new Error('VITE_AUTH_MODE=federated needs a project: set VITE_VERTESIA_PROJECT_ID.');
    }
    return project;
}

async function readTokenResponse(response: Response): Promise<FederatedSessionToken> {
    const receivedAt = Date.now();
    const body = (await response.json().catch(() => undefined)) as
        | { access_token?: string; expires_in?: number; error?: string; error_description?: string }
        | undefined;
    if (!response.ok || !body?.access_token || typeof body.expires_in !== 'number') {
        throw new FederatedTokenExchangeError(
            body?.error ?? (response.ok ? 'invalid_response' : 'server_error'),
            response.status,
            body?.error_description,
        );
    }
    return { access_token: body.access_token, expires_at: receivedAt + body.expires_in * 1000 };
}

/**
 * The default: this app's server keeps the provider session in its session store, named by an httpOnly cookie, runs
 * the provider's sign-in and performs the exchange. The page never sees a provider token.
 */
function serverSession(): FederationConfig {
    const requestToken = async (projectId: string | undefined) =>
        readTokenResponse(
            await fetch(`${FEDERATION_ROUTES}/token`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify({ project_id: projectFor(projectId) }),
            }),
        );
    return {
        // One renewal at a time across this app's tabs: each then finds the session the previous one stored, so two
        // tabs never spend the same refresh token, which a provider that rotates them would refuse.
        getToken: (projectId) =>
            navigator.locks
                ? navigator.locks.request(TOKEN_LOCK, () => requestToken(projectId))
                : requestToken(projectId),
        signIn: () => {
            const returnTo = `${window.location.pathname}${window.location.search}`;
            window.location.assign(`${FEDERATION_ROUTES}/login?return_to=${encodeURIComponent(returnTo)}`);
            // The page is leaving for the provider: never settle, so nothing exchanges before it comes back.
            return new Promise<void>(() => undefined);
        },
        onSignOut: async () => {
            const signOut = async () => {
                let failure: unknown;
                for (const [attempt, delay] of SIGN_OUT_RETRY_DELAYS_MS.entries()) {
                    // A try without a ticket ends whatever session the cookie names by then, which another tab may
                    // have signed in since: only the first goes without one. A lost answer leaves this sign-out
                    // unconfirmed, for the user to decide.
                    if (attempt > 0 && !pendingLogoutTicket) break;
                    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
                    try {
                        const response = await fetch(`${FEDERATION_ROUTES}/logout`, {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'content-type': 'application/json', accept: 'application/json' },
                            body: JSON.stringify(pendingLogoutTicket ? { logout_ticket: pendingLogoutTicket } : {}),
                        });
                        if (response.ok) {
                            pendingLogoutTicket = undefined;
                            return response;
                        }
                        failure = new Error(`The server did not end the session (HTTP ${response.status})`);
                        // Only an unavailable session store is worth another try.
                        if (response.status !== 503) {
                            pendingLogoutTicket = undefined;
                            break;
                        }
                        const body = (await response.json().catch(() => undefined)) as
                            | { logout_ticket?: unknown }
                            | undefined;
                        if (typeof body?.logout_ticket === 'string') pendingLogoutTicket = body.logout_ticket;
                    } catch (error: unknown) {
                        failure = error;
                    }
                }
                throw failure;
            };
            // Behind the renewals of this browser's tabs. The server also refuses to store a renewal that finishes
            // after the sign-out, on any instance, so this only saves the provider a wasted refresh. A sign-out the
            // server could not complete, or whose answer was lost, rejects: the session could sign the user back
            // in, so @vertesia/ui offers to sign out again.
            const response = await (navigator.locks ? navigator.locks.request(TOKEN_LOCK, signOut) : signOut());
            const body = (await response.json().catch(() => undefined)) as { end_session_url?: string } | undefined;
            // End the provider's session too, so the next sign-in asks for credentials again. This is a route of
            // this app, which redirects to the provider with the ID token hint: the page never sees the ID token.
            if (body?.end_session_url?.startsWith(`${FEDERATION_ROUTES}/`)) {
                window.location.assign(body.end_session_url);
            }
        },
    };
}

/**
 * `VITE_FEDERATION_EXCHANGE=browser`: the page signs in with the provider's own SDK (src/ui/federation-provider.ts)
 * and exchanges from the page, with no client authentication. Use it only with a connection whose audience and
 * required claims pin the provider token to this app.
 */
function browserSession(stsUrl: string, connectionId: string): FederationConfig {
    const source = new FederatedTokenSource({
        stsUrl,
        connectionId,
        resource: import.meta.env.VITE_FEDERATION_RESOURCE?.trim() || stsUrl,
        subjectTokenType: subjectTokenType(),
        getSubjectToken: async () => {
            const token = await getProviderToken();
            if (!token) throw new FederatedTokenExchangeError('login_required', 401, 'Not signed in');
            return token;
        },
    });
    return {
        // @vertesia/ui caches the token, renews it 30 seconds before it expires, and asks again with
        // forceRefresh after a 401.
        getToken: (projectId, opts) => source.getToken(projectFor(projectId), opts),
        signIn: () => signInWithProvider(),
        onSignOut: async () => {
            source.clear();
            await signOutOfProvider();
        },
    };
}

/** `Env.federation` for `VITE_AUTH_MODE=federated`. */
export function createFederationConfig(stsUrl: string): FederationConfig {
    const connectionId = import.meta.env.VITE_OIDC_FEDERATION_CONNECTION_ID?.trim();
    if (!connectionId) {
        throw new Error('VITE_AUTH_MODE=federated needs VITE_OIDC_FEDERATION_CONNECTION_ID.');
    }
    const session =
        import.meta.env.VITE_FEDERATION_EXCHANGE === 'browser' ? browserSession(stsUrl, connectionId) : serverSession();
    return signInStart() === 'click' ? { ...session, signIn: signInOnClick(session.signIn) } : session;
}

/**
 * `VITE_FEDERATION_SIGN_IN`: `auto` (default) starts the provider's sign-in as soon as there is no session; `click`
 * waits on the signed-out page until the user clicks its sign-in button.
 */
function signInStart(): 'auto' | 'click' {
    const configured = import.meta.env.VITE_FEDERATION_SIGN_IN?.trim() || 'auto';
    if (configured !== 'auto' && configured !== 'click') {
        throw new Error('VITE_FEDERATION_SIGN_IN must be auto or click.');
    }
    return configured;
}

/**
 * @vertesia/ui calls `signIn` by itself when a session ends, passing the error that ended it; the sign-in button calls
 * it with no reason. Resolving without a redirect for the automatic call leaves the user on the signed-out page.
 */
function signInOnClick(signIn: FederationConfig['signIn']): FederationConfig['signIn'] {
    if (!signIn) return signIn;
    return (reason) => (reason === undefined ? signIn() : undefined);
}
