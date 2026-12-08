import { Env, type FederatedSessionToken } from '@vertesia/ui/env';

/**
 * Sessions whose Vertesia token comes from the app itself: the app signs the user in with its own identity
 * provider and exchanges that provider's token through the organization's OIDC federation connection
 * (`Env.federation`). Vertesia's own sign-in (central auth, Firebase, OIDC) is never started, and
 * `/token/issue` is never called: a federated token is a third-party delegate it would refuse to upgrade.
 *
 * Federated tokens live five minutes at most, so they are renewed on demand: every request asks for the
 * token, which is reused until shortly before it expires. That needs no timer, so a tab that was hidden
 * renews on its first request after it wakes.
 */

/** Renew a token this long before it expires. */
const RENEW_BEFORE_MS = 30_000;
/** How long a started sign-in blocks starting another one automatically. */
const SIGN_IN_RETRY_MS = 5 * 60_000;
// Kept in sessionStorage because a redirect sign-in reloads the page, which resets every in-memory guard.
const SIGN_IN_STARTED_AT = 'vertesia.federation.sign_in_started_at';

let projectId: string | undefined;
let cached: FederatedSessionToken | undefined;
let pending: Promise<string> | undefined;
// Bumped on sign-out, so a renewal that started before it cannot bring the session back.
let generation = 0;
let sessionEnded: ((error: FederatedSignInRequiredError) => void) | undefined;

/**
 * The session ended and needs the app's sign-in. `refused` means a sign-in started less than five minutes ago and
 * the exchange is still refused, for example for a user without access to the project or the app: signing in again
 * would only loop, so the refusal is shown instead.
 */
export class FederatedSignInRequiredError extends Error {
    constructor(
        public readonly cause?: unknown,
        public readonly refused = false,
    ) {
        super(
            refused
                ? 'Your sign-in was refused for this app. Contact your administrator if you should have access.'
                : 'The sign-in for this app has ended; sign in again.',
        );
        this.name = 'FederatedSignInRequiredError';
    }
}

/**
 * The session this renewal was for ended (a sign-out, or a sign-in since) before it finished. Its outcome belongs to
 * no current session: its token is not handed out, and its refusal neither ends a newer session nor signs in again.
 */
export class FederatedRenewalSupersededError extends Error {
    constructor(public readonly cause?: unknown) {
        super('The session ended while its token was being renewed');
        this.name = 'FederatedRenewalSupersededError';
    }
}

/**
 * The app could not end its own session at sign-out, or could not confirm that it did (`Env.federation.onSignOut`
 * rejected). This page holds no token, but the app's session may still sign the user back in, so the signed-out page
 * offers to sign out again.
 */
export class FederatedSignOutIncompleteError extends Error {
    constructor(public readonly cause?: unknown) {
        super('Sign-out not confirmed; sign out again.');
        this.name = 'FederatedSignOutIncompleteError';
    }
}

export function usesFederatedAuth(): boolean {
    return Env.federation !== undefined;
}

/** The project the session's tokens are exchanged for. Chosen once per page load. */
export function setFederatedProject(id: string | undefined): void {
    if (id !== projectId) cached = undefined;
    projectId = id;
}

/** The signed-in session to end when the exchange is refused. Set by the login, cleared by the logout. */
export function onFederatedSessionEnded(listener: ((error: FederatedSignInRequiredError) => void) | undefined): void {
    sessionEnded = listener;
}

// Without sessionStorage (blocked, or not a browser) the bound holds for this page load only.
let signInStartedInPage: number | undefined;

function signInStartedAt(): number | undefined {
    try {
        const value = Number(sessionStorage.getItem(SIGN_IN_STARTED_AT));
        return Number.isFinite(value) && value > 0 ? value : signInStartedInPage;
    } catch {
        return signInStartedInPage;
    }
}

function recordSignInStart(at: number | undefined): void {
    signInStartedInPage = at;
    try {
        if (at === undefined) sessionStorage.removeItem(SIGN_IN_STARTED_AT);
        else sessionStorage.setItem(SIGN_IN_STARTED_AT, String(at));
    } catch {
        // Kept in memory above.
    }
}

/**
 * Start the app's sign-in. The sign-in screen calls it when the user asks, so it is not bounded. True once the app's
 * `signIn` resolved, which means the user signed in without leaving the page; false when it failed.
 */
export async function startFederatedSignIn(reason?: unknown): Promise<boolean> {
    recordSignInStart(Date.now());
    try {
        await Env.federation?.signIn?.(reason);
        return true;
    } catch (error: unknown) {
        Env.logger.error('The app sign-in could not start', { vertesia: { error } });
        return false;
    }
}

function requiresSignIn(error: unknown): boolean {
    return (
        error instanceof FederatedSignInRequiredError ||
        (typeof error === 'object' && error !== null && (error as { requiresSignIn?: unknown }).requiresSignIn === true)
    );
}

function oauthError(error: unknown): unknown {
    return typeof error === 'object' && error !== null ? (error as { error?: unknown }).error : undefined;
}

async function acquire(forceRefresh: boolean, startedIn: number): Promise<string> {
    const federation = Env.federation;
    if (!federation) throw new Error('Federated sign-in is not configured');
    let token: FederatedSessionToken;
    try {
        token = await federation.getToken(projectId, { forceRefresh });
    } catch (error: unknown) {
        if (startedIn !== generation) throw new FederatedRenewalSupersededError(error);
        if (!requiresSignIn(error)) throw error;
        // A refused exchange cannot succeed again with the same provider token: end the session instead of
        // retrying on every request, and start the app's sign-in unless one started moments ago.
        clearFederatedSession();
        const startedAt = signInStartedAt();
        const recentlyStarted = startedAt !== undefined && Date.now() - startedAt < SIGN_IN_RETRY_MS;
        if (!recentlyStarted) void startFederatedSignIn(error);
        // No provider session at all is a sign-out, not a refusal, even right after an abandoned sign-in.
        const ended = new FederatedSignInRequiredError(
            error,
            recentlyStarted && oauthError(error) !== 'login_required',
        );
        sessionEnded?.(ended);
        throw ended;
    }
    if (!token?.access_token || !Number.isFinite(token.expires_at)) {
        throw new Error('The federated token provider returned no usable token');
    }
    if (startedIn !== generation) throw new FederatedRenewalSupersededError();
    cached = token;
    recordSignInStart(undefined);
    return token.access_token;
}

/**
 * The session's current Vertesia token. Reuses the cached one while it has more than 30 seconds left, and
 * shares one renewal between the requests that need it at the same time.
 */
export function getFederatedToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && cached && cached.expires_at - RENEW_BEFORE_MS > Date.now()) {
        return Promise.resolve(cached.access_token);
    }
    if (pending !== undefined) return pending;
    const startedIn = generation;
    const renewal = acquire(forceRefresh, startedIn).finally(() => {
        if (pending === renewal) pending = undefined;
    });
    pending = renewal;
    return renewal;
}

/** Forget the session's token, for example on sign-out. */
export function clearFederatedSession(): void {
    generation++;
    cached = undefined;
    pending = undefined;
}
