import branding from 'virtual:vertesia-branding';
import { Env, isLoopbackHostname, normalizeHostname } from '@vertesia/ui/env';
import { requestIframeHostAuthToken } from '@vertesia/ui/shell';

import { createFederationConfig } from './federation.js';
import { oauthScopeOverride } from './oauth-scope-override.js';

const appTitle = branding.title ?? branding.name;

document.title = appTitle;

const localOrigin = isLoopbackHostname(normalizeHostname(window.location.hostname));
// App Builder commits the app's own client for `dev` on localhost, where the App Gateway cannot sign users in. It
// accepts https://localhost/ on any port and nothing else. An explicit client wins, and a build never uses this one.
const localOauthClientId =
    import.meta.env.DEV && window.location.protocol === 'https:' && window.location.hostname === 'localhost'
        ? import.meta.env.VITE_LOCAL_OAUTH_CLIENT_ID?.trim()
        : undefined;
const oauthClientId = import.meta.env.VITE_OAUTH_CLIENT_ID?.trim() || localOauthClientId;

export class LocalOAuthConfigurationError extends Error {
    constructor() {
        super(
            (localOrigin
                ? 'Local sign-in requires a registered public OAuth client. '
                : 'Standalone OAuth sign-in requires a client ID configured in the Vertesia app installation. ') +
                "Set VITE_OAUTH_CLIENT_ID and register this app's callback URL " +
                '(VITE_OAUTH_REDIRECT_URI) in Vertesia. ' +
                (import.meta.env.DEV
                    ? 'Update .env.app.local, then restart the dev server. "vertesia apps local link" does all of this.'
                    : 'Set these build environment variables, then rebuild and redeploy the app.'),
        );
        this.name = 'LocalOAuthConfigurationError';
    }
}

export function validateLocalAuthConfiguration(): void {
    const runtime = window.__VERTESIA_RUNTIME_CONFIG__;
    const gatewaySession = runtime?.authMode === 'central' && runtime.gatewaySession;
    if (
        window.parent === window &&
        !gatewaySession &&
        window.AUTH_MODE !== 'firebase' &&
        !Env.oauth &&
        !Env.federation &&
        !Env.devAuthToken &&
        typeof (globalThis as Record<string, unknown>).__VERTESIA_AUTH_TOKEN__ !== 'string'
    ) {
        throw new LocalOAuthConfigurationError();
    }
}

// Endpoints must be supplied by the build environment via VITE_VERTESIA_*_URL.
// The appgen live-preview/version-build pipeline injects these — see
// packages/workflows/src/tools/builtins/app_workspace/version-build-activities.ts
// and scripts/app-preview.sh. Falling back to hardcoded production URLs would
// silently route a dev/branch app at the wrong cluster (CORS or 401 in the
// browser); fail fast instead so misconfiguration is caught at bootstrap.
function requiredEnv(name: 'VITE_VERTESIA_STUDIO_URL' | 'VITE_VERTESIA_ZENO_URL' | 'VITE_VERTESIA_STS_URL'): string {
    const value = import.meta.env[name];
    if (!value) {
        throw new Error(
            `${name} is required at build time. ` +
                'For live preview and version builds this is set automatically by the appgen pipeline; ' +
                'for local builds, set it in .env.app or .env.app.local.',
        );
    }
    return value;
}

// VITE_AUTH_MODE=federated: the app signs users in with its own identity provider (src/ui/federation-provider.ts)
// and exchanges that provider's token through the organization's OIDC federation connection. It applies only to
// the standalone app: inside Studio or behind the App Gateway the host's session is used instead.
const hostRuntimeConfig = window.__VERTESIA_RUNTIME_CONFIG__;
const federated =
    import.meta.env.VITE_AUTH_MODE === 'federated' &&
    window.parent === window &&
    !(hostRuntimeConfig?.authMode === 'central' && hostRuntimeConfig.gatewaySession);
const stsUrl = requiredEnv('VITE_VERTESIA_STS_URL');

Env.init(
    {
        name: appTitle,
        version: '1.0.0',
        isLocalDev: true,
        isDocker: true,
        type: 'development',
        devAuthToken: import.meta.env.DEV ? import.meta.env.VITE_VERTESIA_AUTH_TOKEN?.trim() || undefined : undefined,
        endpoints: {
            studio: requiredEnv('VITE_VERTESIA_STUDIO_URL'),
            zeno: requiredEnv('VITE_VERTESIA_ZENO_URL'),
            sts: stsUrl,
            auth: import.meta.env.VITE_AUTH_SERVER_URL?.trim() || undefined,
        },
        // Standalone auth mode is declared by VITE_AUTH_MODE; OAuth needs an explicit client ID.
        // Gateway and embedded sessions take precedence over this independent-host configuration.
        oauth:
            oauthClientId && !federated
                ? {
                      clientId: oauthClientId,
                      redirectUri:
                          import.meta.env.VITE_OAUTH_REDIRECT_URI?.trim() ||
                          `${window.location.origin}${import.meta.env.DEV ? '/' : '/app'}`,
                      ...oauthScopeOverride(import.meta.env.VITE_OAUTH_SCOPES),
                  }
                : undefined,
        federation: federated ? createFederationConfig(stsUrl) : undefined,
        authTokenProvider: requestIframeHostAuthToken,
    },
    import.meta.env,
);
