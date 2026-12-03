/**
 * The secret of an invitation email's link. The email opens the app with `?a=<account>#invite=<secret>` (a
 * fragment, which no server receives); the server accepts it in `/auth/ensure-user` as proof that the sign-in came
 * through the invited mailbox, so a provider that does not verify the address (Microsoft, password) can still claim
 * the invitation.
 *
 * The secret is a credential until the invitation is claimed, so it does not travel to the sign-in broker or an
 * identity provider in a URL, where it would be recorded: {@link stashInviteLinkSecret} moves it into this tab's
 * session storage when a sign-in starts, and the return leg reads it from there. The stash is kept for the account
 * the link names (`a`): a retried sign-in still has it, also once a refused scope dropped `a` from the URL, and a
 * page opened for another account never presents it.
 */
const STORAGE_KEY = 'vertesia.invite_link_secret';
const PARAM = 'invite';
const ACCOUNT_PARAM = 'a';

interface StashedSecret {
    secret: string;
    account: string | null;
}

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

function readStash(): StashedSecret | undefined {
    try {
        const stashed = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<StashedSecret> | null;
        if (typeof stashed?.secret !== 'string') return undefined;
        return { secret: stashed.secret, account: stashed.account ?? null };
    } catch {
        return undefined;
    }
}

/** Moves the invitation secret of `url` (modified in place), if any, into this tab's session storage. */
export function stashInviteLinkSecret(url: URL): void {
    const secret = takeInviteParam(url);
    if (!secret) return;
    const stashed: StashedSecret = { secret, account: url.searchParams.get(ACCOUNT_PARAM) };
    try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stashed));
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

/** The secret of the link this page was opened with, else the stashed one, unless the page names another account. */
export function readInviteLinkSecret(href: string = window.location.href): string | undefined {
    let url: URL;
    try {
        url = new URL(href);
    } catch {
        return undefined;
    }
    const inPage = takeInviteParam(url);
    if (inPage) return inPage;
    const stashed = readStash();
    const pageAccount = url.searchParams.get(ACCOUNT_PARAM);
    return stashed && (!pageAccount || pageAccount === stashed.account) ? stashed.secret : undefined;
}

/** Forgets the stashed secret once the server has answered for it. */
export function clearInviteLinkSecret(): void {
    try {
        sessionStorage.removeItem(STORAGE_KEY);
    } catch {
        // Nothing was stashed.
    }
}
