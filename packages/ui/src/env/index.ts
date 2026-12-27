import { isTrustedAuthBrokerUrl } from '../session/auth/vertesiaHosts.js';

export {
    isLoopbackHostname,
    isTrustedAuthBrokerUrl,
    normalizeHostname,
} from '../session/auth/vertesiaHosts.js';

// hook to initialize the environment and auth session
// the main app must call this hook before rendering the page.

import type { AuthTokenPayload } from '@vertesia/common';

export interface EnvProps {
    name: string; // the app name
    version: string;
    commitTimestamp?: string; // ISO timestamp of the deployed commit
    sdkVersion?: string; // the @vertesia/ui package version
    isLocalDev: boolean;
    isDocker: boolean;
    type: 'production' | 'staging' | 'preview' | 'development' | string;
    endpoints: {
        zeno: string;
        studio: string;
        sts: string; // Security Token Service endpoint
        /**
         * Central Auth broker that issues the sign-in redirect and hosts `/logout`.
         *
         * Optional: when unset the session falls back to the first-party broker, so an app that
         * does not set it uses auth.vertesia.io. Set it to move one environment at a
         * time onto a different broker.
         */
        auth?: string;
        git?: string; // Smart HTTP app source git endpoint
        mcp?: string;
        /** Appgen app-gateway endpoint (serves live development previews and app bundles). */
        gateway?: string;
    };
    /** Explicitly allow legacy Firebase/central sign-in in an iframe when host authentication is unavailable. */
    allowLegacyIframeAuth?: boolean;
    /**
     * Ask the user to choose a project when the one to open is unavailable or not decided, instead of opening the
     * newest one. Also remembers the last project per user. Applies to the application's own sign-in page
     * and to its OAuth sign-in (`oauth`).
     */
    projectPicker?: boolean;
    /** Public OAuth client for independently hosted apps; ignored inside Studio or a gateway session. */
    oauth?: {
        clientId: string;
        redirectUri: string;
        /** The scopes to request. Defaults to `openid profile`, or to the `scope` of a client ID metadata document. */
        scopes?: string[];
        /**
         * Without `scopes`, request none, so the authorization server grants the client's registered default scopes
         * (RFC 6749 §3.3). Only for a registered client ID whose registration sets them, such as an installed app's
         * client. A client ID metadata document URL ignores it.
         */
        useClientDefaultScopes?: boolean;
        offlineAccess?: boolean;
        /** Logical authorization server, optionally including a tenant path; defaults to endpoints.sts. */
        issuer?: string;
        /** RFC 8707 audience, independent of the logical issuer; defaults to the discovered issuer. */
        resource?: string;
    };
    /**
     * The environment's own OpenID Connect user identity provider, used instead of Firebase when set:
     * a dedicated deployment whose users all sign in through one directory (Entra ID, Okta,
     * Keycloak). The page is a public PKCE client of the provider; see `session/auth/oidc`.
     */
    oidc?: {
        /** The provider's issuer, exactly as its ID tokens carry it. */
        issuer: string;
        /** This page's client ID at the provider. */
        clientId: string;
        /** Defaults to `openid email profile`. */
        scopes?: string[];
        /** The provider's name on the sign-in button, such as `Agency SSO`. */
        label?: string;
    };
    firebase?: {
        apiKey: string;
        authDomain: string;
        projectId: string;
        appId?: string;
        providerType?: string;
        /** Fixed Identity Platform tenant, preserved throughout sign-in. */
        tenantId?: string;
        /** `false` keeps Firebase Analytics off while Firebase still signs users in. */
        analytics?: boolean;
    };
    /** Default workspace selection when the URL does not explicitly select an account or project. */
    defaultAuthSelection?: { accountId?: string; projectId?: string };
    region?: string;
    /**
     * This application's own public URL, on a deployment with no production site under vertesia.io.
     * The restricted-environment sign-in step sends a user there instead of deriving a site from `region`.
     */
    publicUrl?: string;
    datadogRum?: boolean;
    datadogLogs?: boolean;
    /**
     * Development-only Vertesia auth token.
     *
     * This is intended for sandbox/dev previews where the host process already
     * has a short-lived Vertesia token. Production apps must not set this.
     */
    devAuthToken?: string;
    /**
     * Optional host-provided Vertesia auth token bootstrap.
     *
     * Embedded apps use this to obtain a scoped token from their trusted host.
     * Standalone generated apps use the gateway cookie session instead.
     */
    authTokenProvider?: () => Promise<string | undefined>;
    /**
     * Sign users in with the app's own identity provider and flow, then exchange the provider's token
     * through the organization's OIDC federation connection. With this set, Vertesia's sign-in (central
     * auth, Firebase, OIDC) is never started.
     */
    federation?: FederationConfig;
    logger?: {
        info: (msg: string, ...args: unknown[]) => void;
        warn: (msg: string, ...args: unknown[]) => void;
        error: (msg: string, ...args: unknown[]) => void;
        debug: (msg: string, ...args: unknown[]) => void;
    };
    onLogin?: (token: AuthTokenPayload) => void;
    onLogout?: () => void;
}

/** A Vertesia token from an OIDC federation exchange, with its expiry in milliseconds of this machine's clock. */
export interface FederatedSessionToken {
    access_token: string;
    /** Compute it from `expires_in` and the time the exchange answered, never from the token's `exp`. */
    expires_at: number;
}

export interface FederationConfig {
    /**
     * Return a Vertesia token for the project. Called before a request when the cached token has less than
     * 30 seconds left, after a 401 with `forceRefresh`, and on a project change. It renews the identity
     * provider's token silently when needed. Reject with an error whose `requiresSignIn` is `true` (as
     * `FederatedTokenExchangeError` from `@vertesia/client` does for `invalid_grant`) when the user must sign
     * in again.
     */
    getToken(projectId: string | undefined, opts: { forceRefresh?: boolean }): Promise<FederatedSessionToken>;
    /**
     * Start the app's own sign-in, for example a redirect to the identity provider. Called when the session ends
     * (at most once every five minutes, so a provider that signs the user straight back in to a refused exchange
     * cannot loop) and by the sign-in screen's button. Never redirect to Vertesia's sign-in.
     *
     * Resolve once the user is signed in without leaving the page (a popup, or an SDK that signs in in place):
     * the sign-in screen then exchanges the new provider token and logs in. A redirect leaves the page, so return
     * a promise that does not settle, or the screen would try to exchange before the provider answers.
     */
    signIn?: (reason?: unknown) => void | Promise<void>;
    /**
     * Called on sign-out, after the session's Vertesia token is dropped. End the provider session here, and reject
     * when it could not end, or when its end was not confirmed (a lost answer): the signed-out page then says so and
     * offers to sign out again.
     */
    onSignOut?: () => void | Promise<void>;
}

export type VertesiaRuntimeConfig = (
    | {
          authMode: 'firebase';
          allowLegacyIframeAuth?: boolean;
          projectPicker?: boolean;
          firebase: {
              apiKey: string;
              authDomain: string;
              projectId: string;
              appId: string;
          };
      }
    | {
          /** Sign in on the application's own page through the environment's OIDC provider. */
          authMode: 'oidc';
          allowLegacyIframeAuth?: boolean;
          projectPicker?: boolean;
          oidc: NonNullable<EnvProps['oidc']>;
      }
    | {
          authMode: 'central';
          allowLegacyIframeAuth?: boolean;
          projectPicker?: boolean;
          oauth?: EnvProps['oauth'];
          /** Deployment-injected API endpoints for dev branch path-served apps. */
          endpoints?: Pick<EnvProps['endpoints'], 'studio' | 'zeno' | 'sts'>;
          /** Broker selected by the serving gateway. Overrides build-time configuration. */
          authUrl?: string;
          /** The serving gateway owns this standalone app's OAuth session. */
          gatewaySession?: boolean;
          /** Optional path prefix for an ephemeral version launch on the application host. */
          gatewayPathPrefix?: string;
      }
) & {
    /** Ephemeral selector injected by App Gateway for an advanced App Builder version launch. */
    appVersionSelector?: string;
};

declare global {
    interface Window {
        AUTH_MODE?: 'firebase' | 'central' | 'oidc';
        __VERTESIA_RUNTIME_CONFIG__?: VertesiaRuntimeConfig;
    }
}

function injectedRuntimeConfig(): VertesiaRuntimeConfig | undefined {
    if (typeof window === 'undefined') return undefined;
    const runtimeConfig = window.__VERTESIA_RUNTIME_CONFIG__;
    if (runtimeConfig?.authMode === 'central') return runtimeConfig;
    if (runtimeConfig?.authMode === 'oidc') {
        const oidc = runtimeConfig.oidc;
        return typeof oidc?.issuer === 'string' && oidc.issuer && typeof oidc.clientId === 'string' && oidc.clientId
            ? runtimeConfig
            : undefined;
    }
    if (runtimeConfig?.authMode !== 'firebase') return undefined;

    const firebase = runtimeConfig.firebase;
    if (!firebase?.apiKey || !firebase.authDomain || !firebase.projectId || !firebase.appId) return undefined;
    return runtimeConfig;
}

function servedProjectPicker(): boolean | undefined {
    if (typeof window === 'undefined') return undefined;
    return window.__VERTESIA_RUNTIME_CONFIG__?.projectPicker;
}

/** The runtime selector takes precedence over the immutable version compiled into an app bundle. */
export function getRuntimeAppVersionSelector(): string | undefined {
    if (typeof window === 'undefined') return undefined;
    const selector = window.__VERTESIA_RUNTIME_CONFIG__?.appVersionSelector;
    return typeof selector === 'string' && selector ? selector : undefined;
}

/** Public build-time settings, for example Vite's import.meta.env. */
export type AppBuildEnvironment = Record<string, string | boolean | undefined>;

function buildRuntimeConfig(env?: AppBuildEnvironment): VertesiaRuntimeConfig | undefined {
    if (!env) return undefined;
    const value = (name: string) => (typeof env[name] === 'string' ? env[name].trim() : '');
    const mode = value('VITE_AUTH_MODE');
    if (mode && mode !== 'firebase' && mode !== 'central' && mode !== 'federated') {
        throw new Error('VITE_AUTH_MODE must be firebase, central or federated');
    }
    // Firebase build settings are only consumed after an explicit opt-in. A federated app signs users in
    // itself and selects that through `federation` in its props, so it has no runtime auth mode.
    if (!mode || mode === 'federated') return undefined;
    if (mode === 'central') return { authMode: 'central' };
    const fields = {
        apiKey: 'VITE_FIREBASE_API_KEY',
        authDomain: 'VITE_FIREBASE_AUTH_DOMAIN',
        projectId: 'VITE_FIREBASE_PROJECT_ID',
        appId: 'VITE_FIREBASE_APP_ID',
    };
    const missing = Object.values(fields).filter((name) => !value(name));
    if (missing.length) {
        throw new Error(`Firebase authentication requires: ${missing.join(', ')}`);
    }
    return {
        authMode: 'firebase',
        firebase: {
            apiKey: value(fields.apiKey),
            authDomain: value(fields.authDomain),
            projectId: value(fields.projectId),
            appId: value(fields.appId),
        },
    };
}

export class VertesiaEnvironment implements Readonly<EnvProps> {
    constructor(private _props?: EnvProps | undefined) {}

    init(props?: EnvProps, buildEnv?: AppBuildEnvironment) {
        // Host runtime configuration takes precedence over static deployment defaults.
        const runtimeConfig = injectedRuntimeConfig() ?? buildRuntimeConfig(buildEnv);
        const runtimeFirebase = runtimeConfig?.authMode === 'firebase' ? runtimeConfig.firebase : undefined;
        this._props = props && runtimeFirebase && !props.firebase ? { ...props, firebase: runtimeFirebase } : props;
        if (this._props && runtimeConfig?.authMode === 'oidc' && !this._props.oidc) {
            this._props = { ...this._props, oidc: runtimeConfig.oidc };
        }
        const authUrl = runtimeConfig?.authMode === 'central' ? runtimeConfig.authUrl?.trim() : undefined;
        if (this._props && authUrl && isTrustedAuthBrokerUrl(authUrl, { allowLoopback: this._props.isLocalDev })) {
            this._props = { ...this._props, endpoints: { ...this._props.endpoints, auth: authUrl } };
        }
        if (this._props && runtimeConfig?.authMode === 'central' && runtimeConfig.oauth) {
            this._props = {
                ...this._props,
                oauth: runtimeConfig.oauth,
                endpoints: { ...this._props.endpoints, ...runtimeConfig.endpoints },
            };
        }
        if (this._props && runtimeConfig?.allowLegacyIframeAuth !== undefined) {
            this._props = { ...this._props, allowLegacyIframeAuth: runtimeConfig.allowLegacyIframeAuth };
        }
        // Read from the page itself: `runtimeConfig` leaves out a Firebase configuration served without the client
        // settings, which a host may compile into its bundle instead.
        const projectPicker = servedProjectPicker();
        if (this._props && projectPicker !== undefined) {
            this._props = { ...this._props, projectPicker };
        }
        const tenantId =
            typeof buildEnv?.VITE_FIREBASE_TENANT_ID === 'string' ? buildEnv.VITE_FIREBASE_TENANT_ID.trim() : '';
        if (this._props?.firebase && tenantId && !this._props.firebase.tenantId) {
            this._props = { ...this._props, firebase: { ...this._props.firebase, tenantId } };
        }
        if (this._props && this._props.defaultAuthSelection === undefined && buildEnv) {
            const accountId =
                typeof buildEnv.VITE_VERTESIA_ACCOUNT_ID === 'string'
                    ? buildEnv.VITE_VERTESIA_ACCOUNT_ID.trim() || undefined
                    : undefined;
            const projectId =
                typeof buildEnv.VITE_VERTESIA_PROJECT_ID === 'string'
                    ? buildEnv.VITE_VERTESIA_PROJECT_ID.trim() || undefined
                    : undefined;
            if (accountId || projectId)
                this._props = { ...this._props, defaultAuthSelection: { accountId, projectId } };
        }
        if (runtimeConfig && typeof window !== 'undefined' && window.AUTH_MODE === undefined) {
            window.AUTH_MODE = runtimeConfig.authMode;
        }
        return this;
    }

    private prop<K extends keyof EnvProps>(name: K): EnvProps[K] {
        if (!this._props) {
            throw new Error('VertesiaEnvironment was not initialized');
        }
        return this._props[name];
    }

    get version() {
        return this.prop('version');
    }

    get commitTimestamp() {
        return this._props?.commitTimestamp;
    }

    get sdkVersion() {
        return this._props?.sdkVersion;
    }

    get name() {
        return this.prop('name');
    }

    get type() {
        return this.prop('type');
    }

    get isProd() {
        return this.type === 'production' || this.type === 'preview';
    }

    get isDev() {
        return !this.isProd;
    }

    get isLocalDev() {
        return this.prop('isLocalDev');
    }

    get isDocker() {
        return this.prop('isDocker');
    }

    get endpoints() {
        return this.prop('endpoints');
    }

    get firebase() {
        return this.prop('firebase');
    }

    get region() {
        return this._props?.region;
    }

    get publicUrl() {
        return this._props?.publicUrl;
    }

    /**
     * @deprecated Use datadogRum and datadogLogs instead for more granular control. This will be removed in a future release. Is an alias for DatadogRUM
     *
     */
    get datadog() {
        return this.datadogRum;
    }

    get datadogRum() {
        return this._props?.datadogRum ?? false;
    }

    get datadogLogs() {
        return this._props?.datadogLogs ?? false;
    }

    get devAuthToken() {
        return this._props?.devAuthToken;
    }

    get defaultAuthSelection() {
        return this._props?.defaultAuthSelection;
    }

    get allowLegacyIframeAuth() {
        return this._props?.allowLegacyIframeAuth ?? false;
    }

    get projectPicker() {
        return this._props?.projectPicker ?? false;
    }

    get oauth() {
        return this._props?.oauth;
    }

    get oidc() {
        return this._props?.oidc;
    }

    get authTokenProvider() {
        return this._props?.authTokenProvider;
    }

    get federation() {
        return this._props?.federation;
    }

    get logger() {
        return this._props?.logger ?? console;
    }

    /**
     * Callback to notify the host app when the user logs in.
     */
    onLogin(token: AuthTokenPayload) {
        this._props?.onLogin?.(token);
    }

    /**
     * Callback to notify the host app when the user logs out
     */
    onLogout() {
        this._props?.onLogout?.();
    }
}

const Env = new VertesiaEnvironment();

export { Env };
