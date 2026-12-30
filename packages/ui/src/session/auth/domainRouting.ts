import { markCentralAuthRoundTripStarted } from './authRoundTrip';

export { clearCentralAuthRoundTripMarker, markCentralAuthRoundTripStarted } from './authRoundTrip';

import { Env } from '@vertesia/ui/env';
import { generateAuthState } from './authState';
import { gatewayLoginUrl, usesGatewaySession } from './gateway';
import { stashInviteLinkSecret } from './inviteLink';
import { getAppOAuthToken, usesAppOAuth } from './oauth';
import { usesOidcSignIn } from './oidc';
import { setUiLocales } from './uiLocales';

declare global {
    interface Window {
        AUTH_MODE?: 'firebase' | 'central' | 'oidc';
    }
}

/**
 * The broker this app sends users to for sign-in and logout.
 *
 * A gateway or app can select a regional broker through Env.endpoints.auth.
 * Unconfigured apps use the first-party central broker.
 */
export const DEFAULT_CENTRAL_AUTH_URL = 'https://auth.vertesia.io/';

export function centralAuthUrl(): string {
    const configured = Env.endpoints.auth;
    return configured ? configured : DEFAULT_CENTRAL_AUTH_URL;
}

export function shouldUseFirebaseAuth(_hostname?: string) {
    return window.AUTH_MODE === 'firebase';
}

/** Whether sign-in goes through the central broker: not when this page signs in itself, with Firebase or OIDC. */
export function shouldRedirectToCentralAuth(_hostname?: string) {
    return !shouldUseFirebaseAuth() && !usesOidcSignIn();
}

interface AuthSelection {
    accountId?: string;
    projectId?: string;
}

/**
 * The page URL to return to after a central-auth round-trip (`redirect_uri`).
 *
 * Apps served under a deep gateway mount carry a `<base href="/tenants/<t>/apps/<app>/.../app/">`
 * that the app-gateway injects at serve time. The in-app router rewrites the address bar relative
 * to the origin rather than that mount, so by the time the auth flow runs `window.location` can
 * read as the bare origin `/`. Building `redirect_uri` from that drops the app path, and the
 * post-login token bounces back to a URL that serves no app.
 *
 * Prefer the live location when it still sits under the mount (preserves the in-app deep route);
 * otherwise fall back to `document.baseURI` — the mount, which the router cannot clobber. With no
 * `<base>` element (the Studio UI), `document.baseURI` is the document URL and its `pathname` is a
 * prefix of the live location, so the live URL is used unchanged — no behavior change there.
 */
export function authReturnUrl(): URL {
    const base = new URL(document.baseURI);
    const current = new URL(window.location.href);
    const target = current.pathname.startsWith(base.pathname) ? current : base;
    // An invitation link's secret stays in this tab rather than travel through the broker's URLs.
    stashInviteLinkSecret(target);
    target.hash = '';
    return target;
}

/**
 * The app's mount root URL — the served `<base href>` (or the origin root for the Studio UI).
 *
 * Used for full-reload navigations that intentionally reset to the app root (logout, account /
 * project switch). Building these from a bare `/` drops a gateway-mounted app off its mount and
 * lands on a URL that serves no app; resolving against `document.baseURI` keeps the reload inside
 * the mount. Without a `<base>` element (the Studio UI) `document.baseURI` is the current page URL,
 * not the origin root, so the origin root is used instead: otherwise an account switch reloads the
 * current page, which may need a project the new account does not have.
 */
export function mountRootUrl(): URL {
    const url = document.querySelector('base[href]') ? new URL(document.baseURI) : new URL('/', document.baseURI);
    url.hash = '';
    url.search = '';
    return url;
}

/**
 * The broker URL a sign-in or renewal round-trip navigates to.
 *
 * Every parameter goes on through `searchParams`, never by concatenating a query string onto
 * `centralAuth`. The endpoint is configurable, so it may already carry its own query or a
 * fragment -- and appending `?sts=...` to one of those folds the parameter into the existing value
 * or hides it in the fragment, leaving Central Auth with no `sts` at all. `searchParams` also
 * percent-encodes the values, which the interpolated URLs did not.
 */
export function buildCentralAuthRedirectUrl(
    centralAuth: string,
    stsUrl: string,
    returnUrl: URL,
    state: string,
    selection: AuthSelection = {},
): URL {
    const selectedReturnUrl = new URL(returnUrl);
    if (selection.projectId) selectedReturnUrl.searchParams.set('p', selection.projectId);
    if (selection.accountId) selectedReturnUrl.searchParams.set('a', selection.accountId);

    const url = new URL(centralAuth);
    url.searchParams.set('sts', stsUrl);
    url.searchParams.set('redirect_uri', selectedReturnUrl.toString());
    url.searchParams.set('state', state);
    setUiLocales(url);
    return url;
}

/**
 * A short-lived marker saying "a Central Auth round-trip is in flight for this browser".
 *
 * It exists for the server that generates index.html. Preload hints are markup, so they start
 * fetching before any script runs: a page load that is going to bounce off to the broker cannot
 * avoid downloading the application by any decision made in the page itself. The server can, but
 * only if it can tell the outgoing leg from the return leg -- and the token comes back in the URL
 * *fragment*, which a server never sees. Hence a cookie: set here, immediately before navigating to
 * the broker, and cleared by the app as soon as it mounts.
 *
 * It carries no identity and grants nothing; it is a hint about which of two page loads this is.
 * The TTL bounds the cost of the case where the app never mounts (the visitor abandons the login
 * screen): after it lapses, cold loads are back to withholding the application preloads.
 */
/**
 * Start a Central Auth round-trip for the current page.
 *
 * The single place the broker URL is assembled, so the boot-time shortcut in an app's entry module
 * and {@link isCentralAuthRedirectPending}'s counterpart inside `UserSessionProvider` cannot drift
 * into producing different `redirect_uri` / `state` / `sts` values for the same page load.
 */
export function redirectToCentralAuth(selection: AuthSelection = {}): void {
    if (usesAppOAuth()) {
        void getAppOAuthToken().catch((error: unknown) => Env.logger.error('Application OAuth sign-in failed', error));
        return;
    }
    if (usesGatewaySession()) {
        window.location.replace(gatewayLoginUrl());
        return;
    }
    const url = buildCentralAuthRedirectUrl(
        centralAuthUrl(),
        Env.endpoints.sts ?? 'https://sts.vertesia.io',
        authReturnUrl(),
        generateAuthState(),
        // A remembered project belongs to one user, and who signs in is not known yet. It stays in this browser's
        // storage and is read on the way back; in the address it would count as the next user's own request.
        Env.projectPicker ? {} : selection,
    );
    markCentralAuthRoundTripStarted();
    location.replace(url.toString());
}

/**
 * Whether this page load is already certain to end in a Central Auth round-trip, decidable before
 * any application module has run.
 *
 * A fresh `UserSession` holds no token and nothing persists one across loads, so on a cold load
 * `session.isLoggedIn()` in `UserSessionProvider` is always false. Every condition that can keep
 * that provider from redirecting is therefore knowable up front, and this predicate enumerates
 * them in the same order:
 *
 *   - Firebase-allowlisted hosts sign in in place rather than at the broker;
 *   - a host app that injects a token through `Env.authTokenProvider` may not need the broker
 *     (and when its token turns out to be empty the provider still redirects — answering `false`
 *     here just lets the normal flow decide, which is the safe direction);
 *   - local development with a configured dev token skips auth entirely;
 *   - a load carrying `#token=…&state=…` *is* the return leg and must be allowed to exchange it.
 *
 * When this returns true the app is going to navigate away, so an entry module can redirect
 * immediately instead of mounting a full React tree, initializing telemetry and warming route
 * chunks that the navigation is about to discard.
 */
export function isCentralAuthRedirectPending(): boolean {
    if (usesGatewaySession() || usesAppOAuth()) return false;
    if (!shouldRedirectToCentralAuth()) return false;
    if (Env.authTokenProvider) return false;
    // A federated app signs users in with its own identity provider and never uses the broker.
    if (Env.federation) return false;
    if (Env.isLocalDev && Env.devAuthToken) return false;
    const hashParams = new URLSearchParams(window.location.hash.substring(1));
    return !(hashParams.get('token') && hashParams.get('state'));
}
