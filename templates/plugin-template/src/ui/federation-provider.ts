/**
 * Your identity provider in the page, for `VITE_AUTH_MODE=federated` with `VITE_FEDERATION_EXCHANGE=browser` only.
 *
 * By default this app's server signs users in with your provider and keeps the provider's tokens out of the page
 * (src/tool-server/federation.ts), and this file is not used. Browser mode suits an app without a server: the page
 * signs in with your provider's SDK (MSAL for Entra ID, `@okta/okta-auth-js`, ...) and exchanges its token from the
 * page, with no client authentication. Its assurance then rests on the connection's audience and required claims.
 *
 * Replace the three functions below with calls to that SDK.
 */

/**
 * The signed JWT of the signed-in user, or `undefined` when nobody is signed in.
 *
 * Return the token of the connection's subject token type (VITE_FEDERATION_SUBJECT_TOKEN_TYPE): the ID token, or
 * an access token issued for an API of yours. Called again before every exchange, about every five minutes, so use
 * the SDK's silent renewal here rather than caching the token yourself.
 */
export async function getProviderToken(): Promise<string | undefined> {
    return undefined;
}

/**
 * Start your provider's sign-in. For a popup or an in-page sign-in, resolve once the user is signed in: the app then
 * exchanges the new token and logs in. For a redirect, return a promise that never settles, since the page is leaving
 * and the app logs in when it loads again.
 */
export function signInWithProvider(): Promise<void> {
    throw new Error(
        'VITE_FEDERATION_EXCHANGE=browser needs a sign-in: implement signInWithProvider() and getProviderToken() ' +
            'in src/ui/federation-provider.ts.',
    );
}

/** End the user's session with your provider. The Vertesia token is already discarded when this runs. */
export async function signOutOfProvider(): Promise<void> {
    // Nothing to do until a provider is wired in.
}
