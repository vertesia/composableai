/// <reference types="vite/client" />

interface ImportMetaEnv {
    readonly VITE_AUTH_MODE?: 'central' | 'firebase' | 'federated';
    /** The organization's OIDC federation connection, for VITE_AUTH_MODE=federated. */
    readonly VITE_OIDC_FEDERATION_CONNECTION_ID?: string;
    /**
     * `server` (default): this app's server signs users in and exchanges from its session. `browser`: the page signs
     * in with the provider's SDK and exchanges from the page.
     */
    readonly VITE_FEDERATION_EXCHANGE?: 'server' | 'browser';
    /** OAuth resource of exchanged tokens; defaults to VITE_VERTESIA_STS_URL. */
    readonly VITE_FEDERATION_RESOURCE?: string;
    /** The connection's subject token type: `id_token` (default), `access_token` or `jwt`. */
    readonly VITE_FEDERATION_SUBJECT_TOKEN_TYPE?: 'id_token' | 'access_token' | 'jwt';
    /**
     * `auto` (default): start the provider's sign-in as soon as there is no session. `click`: wait on the signed-out
     * page until the user clicks its sign-in button.
     */
    readonly VITE_FEDERATION_SIGN_IN?: 'auto' | 'click';
    readonly VITE_OAUTH_CLIENT_ID?: string;
    /** The app's own client for `dev` on localhost, committed by App Builder; VITE_OAUTH_CLIENT_ID wins over it. */
    readonly VITE_LOCAL_OAUTH_CLIENT_ID?: string;
    readonly VITE_OAUTH_REDIRECT_URI?: string;
    readonly VITE_OAUTH_SCOPES?: string;
    readonly VITE_APP_NAME: string;
    /** The immutable app version id this bundle was built for (set by the appgen version build). */
    readonly VITE_APP_VERSION?: string;
    readonly VITE_VERTESIA_STUDIO_URL?: string;
    readonly VITE_VERTESIA_ZENO_URL?: string;
    readonly VITE_VERTESIA_STS_URL?: string;
    readonly VITE_VERTESIA_ACCOUNT_ID?: string;
    readonly VITE_VERTESIA_PROJECT_ID?: string;
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}
