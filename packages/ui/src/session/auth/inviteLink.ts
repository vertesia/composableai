/**
 * The secret of an invitation email's link. The email opens the app with `#invite=<secret>` (a fragment, which no
 * server receives); the server accepts it in `/auth/ensure-user` as proof that the sign-in came through the invited
 * mailbox, so a provider that does not verify the address (Microsoft, password) can still claim the invitation.
 *
 * The secret is a credential until the invitation is claimed, so it does not travel to the sign-in broker in the
 * return URL, where browser telemetry would record it: {@link stashInviteLinkSecret} moves it into this tab's
 * session storage when a sign-in starts, and the return leg reads it from there.
 */
const STORAGE_KEY = 'vertesia.invite_link_secret';
const PARAM = 'invite';

function takeFromParams(params: URLSearchParams): string | null {
    const secret = params.get(PARAM);
    params.delete(PARAM);
    return secret;
}

/** The secret in the fragment of `url`, else in its query. */
function inviteParam(url: URL): string | undefined {
    return new URLSearchParams(url.hash.slice(1)).get(PARAM) || url.searchParams.get(PARAM) || undefined;
}

/**
 * Moves the invitation secret of `url` (modified in place) into this tab's session storage, for the sign-in that
 * starts from it. A sign-in that starts from a URL without one forgets any secret stashed for an earlier link, so
 * it cannot claim an invitation other than the one this page was opened for.
 */
export function stashInviteLinkSecret(url: URL): void {
    const fragment = new URLSearchParams(url.hash.slice(1));
    const secret = takeFromParams(fragment) || takeFromParams(url.searchParams);
    if (fragment.toString() !== url.hash.slice(1)) url.hash = fragment.toString();
    try {
        if (secret) sessionStorage.setItem(STORAGE_KEY, secret);
        else sessionStorage.removeItem(STORAGE_KEY);
    } catch {
        // No session storage (a privacy mode): the invitation falls back to the provider rule.
    }
}

/**
 * {@link stashInviteLinkSecret} for the page itself, also removing the secret from the address bar: an identity
 * provider redirect (Firebase's `signInWithRedirect`) sends the current URL along, where it would be recorded.
 */
export function stashInviteLinkSecretFromPage(): void {
    const url = new URL(window.location.href);
    const before = url.toString();
    stashInviteLinkSecret(url);
    if (url.toString() !== before) window.history.replaceState(window.history.state, '', url);
}

/** The secret stashed when the sign-in started, else the one in the current URL. */
export function readInviteLinkSecret(href: string = window.location.href): string | undefined {
    try {
        const stashed = sessionStorage.getItem(STORAGE_KEY);
        if (stashed) return stashed;
    } catch {
        // No session storage: read the URL.
    }
    try {
        return inviteParam(new URL(href));
    } catch {
        return undefined;
    }
}

/** Forgets the stashed secret once the server has answered for it. */
export function clearInviteLinkSecret(): void {
    try {
        sessionStorage.removeItem(STORAGE_KEY);
    } catch {
        // Nothing was stashed.
    }
}
