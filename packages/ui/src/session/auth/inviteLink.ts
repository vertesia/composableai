/**
 * The secret of an invitation email's link. The email opens the app with `?invite=<secret>`; the server accepts
 * it in `/auth/ensure-user` as proof that the sign-in came through the invited mailbox, so a provider that does
 * not verify the address (Microsoft, password) can still claim the invitation.
 *
 * The secret is a credential until the invitation is claimed, so it does not travel to the sign-in broker in the
 * return URL, where browser telemetry would record it: {@link stashInviteLinkSecret} moves it into this tab's
 * session storage instead, and the return leg reads it from there.
 */
const STORAGE_KEY = 'vertesia.invite_link_secret';
const PARAM = 'invite';

/** Moves the `invite` parameter of `url` (modified in place) into this tab's session storage. */
export function stashInviteLinkSecret(url: URL): void {
    const secret = url.searchParams.get(PARAM);
    if (secret === null) return;
    url.searchParams.delete(PARAM);
    if (!secret) return;
    try {
        sessionStorage.setItem(STORAGE_KEY, secret);
    } catch {
        // No session storage (a privacy mode): the invitation falls back to the provider rule.
    }
}

/** The secret stashed before a sign-in round-trip, else the one in the current URL. */
export function readInviteLinkSecret(href: string = window.location.href): string | undefined {
    try {
        const stashed = sessionStorage.getItem(STORAGE_KEY);
        if (stashed) return stashed;
    } catch {
        // No session storage: read the URL.
    }
    try {
        return new URL(href).searchParams.get(PARAM) || undefined;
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
