/**
 * The secret of an invitation email's link. The email opens the app with `?a=<account>#invite=<secret>` (a
 * fragment, which browsers never send in a request); the server accepts it in `/auth/ensure-user` as proof that the
 * sign-in came through the invited mailbox, so a provider that does not verify the address (Microsoft, password) can
 * still claim the invitation.
 *
 * The secret is a credential until the invitation is claimed, so it does not travel to the sign-in broker or an
 * identity provider in a URL, where it would be recorded: {@link stashInviteLinkSecret} moves it into this tab's
 * session storage when a sign-in starts, and the return leg reads it from there. The stash outlives a failed or
 * retried sign-in, whatever account the page selects by then: the secret names its invitation by itself, and
 * proves the mailbox it was sent to.
 */
const STORAGE_KEY = 'vertesia.invite_link_secret';
const OAUTH_HANDOFF_KEY = 'vertesia.oauth_invitation_state';
const PARAM = 'invite';

/**
 * Removes the secret from `url` (in place), from its fragment or its query, and returns it. A fragment without the
 * parameter is left as it is: it may be a tab selector such as `#cost`.
 */
function takeInviteParam(url: URL): string | undefined {
    let secret: string | null = null;
    const fragment = new URLSearchParams(url.hash.slice(1));
    if (fragment.has(PARAM)) {
        secret = fragment.get(PARAM);
        fragment.delete(PARAM);
        url.hash = fragment.toString();
    }
    if (url.searchParams.has(PARAM)) {
        secret ||= url.searchParams.get(PARAM);
        url.searchParams.delete(PARAM);
    }
    return secret || undefined;
}

function readStash(): string | undefined {
    try {
        return sessionStorage.getItem(STORAGE_KEY) || undefined;
    } catch {
        return undefined;
    }
}

/** Moves the invitation secret of `url` (modified in place), if any, into this tab's session storage. */
export function stashInviteLinkSecret(url: URL): void {
    const secret = takeInviteParam(url);
    if (!secret) return;
    try {
        sessionStorage.setItem(STORAGE_KEY, secret);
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

/** The secret of the link this page was opened with, else the one stashed when the sign-in started. */
export function readInviteLinkSecret(href: string = window.location.href): string | undefined {
    let url: URL;
    try {
        url = new URL(href);
    } catch {
        return undefined;
    }
    return takeInviteParam(url) ?? readStash();
}

/** Force activation only on an actual invitation visit or its matching broker return. */
export function readOAuthInvitationProof(href: string = window.location.href): string | undefined {
    try {
        const url = new URL(href);
        const secret = takeInviteParam(url);
        if (secret) return secret;
        const fragment = new URLSearchParams(url.hash.slice(1));
        const state = fragment.get('state');
        if (fragment.has('token') && state && sessionStorage.getItem(OAUTH_HANDOFF_KEY) === state) return readStash();
    } catch {
        // Storage may be disabled.
    }
    return undefined;
}

export function markOAuthInvitationHandoff(state: string): void {
    try {
        sessionStorage.setItem(OAUTH_HANDOFF_KEY, state);
    } catch {
        // Without tab storage the broker return uses the usual sign-in path.
    }
}

export function finishOAuthInvitationHandoff(): void {
    try {
        sessionStorage.removeItem(OAUTH_HANDOFF_KEY);
    } catch {
        // Nothing was stored.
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
