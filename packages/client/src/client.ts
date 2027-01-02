import { decodeJWT } from './jwt.js';

export { decodeJWT } from './jwt.js';

import type {
    FETCH_FN,
    IPacingRetryPolicy,
    IRequestRetryPolicy,
    RequestIdentityProvider,
} from '@vertesia/api-fetch-client';
import type { AppSessionTokenRequest, AppSessionTokenResponse, TokenUpgradeResponse } from '@vertesia/common';
import {
    APP_VERSION_HEADER,
    type AuthTokenPayload,
    type AuthTokenResponse,
    type ContentSecurity,
} from '@vertesia/common';
import { resolveAbacClaim, TokenClaimReferenceError } from '@vertesia/studio-utils/token-claims';
import A2AConnectionsApi from './A2AConnectionsApi.js';
import AccountApi from './AccountApi.js';
import AccountsApi from './AccountsApi.js';
import AnalyticsApi from './AnalyticsApi.js';
import { ApiKeysApi } from './ApiKeysApi.js';
import AppsApi from './AppsApi.js';
import AuditTrailApi from './AuditTrailApi.js';
import CommandsApi from './CommandsApi.js';
import ComparisonExperimentsApi from './ComparisonExperimentsApi.js';
import DelegationGrantsApi from './DelegationGrantsApi.js';
import EnvironmentsApi from './EnvironmentsApi.js';
import { GoogleDriveReadersApi } from './GoogleDriveReadersApi.js';
import { IamApi } from './IamApi.js';
import InferenceProfilesApi from './InferenceProfilesApi.js';
import InteractionConfigurationsApi from './InteractionConfigurationsApi.js';
import InteractionsApi from './InteractionsApi.js';
import NotificationSigningApi from './NotificationSigningApi.js';
import OAuthClientsApi from './OAuthClientsApi.js';
import OAuthGrantsApi from './OAuthGrantsApi.js';
import OAuthProvidersApi from './OAuthProvidersApi.js';
import OAuthServerApi from './OAuthServerApi.js';
import OidcFederationApi from './OidcFederationApi.js';
import OptonApi from './OptonApi.js';
import ProjectsApi from './ProjectsApi.js';
import PromptsApi from './PromptsApi.js';
import QuotaApi from './QuotaApi.js';
import { RefsApi } from './RefsApi.js';
import RemoteMcpConnectionsApi from './RemoteMcpConnectionsApi.js';
import { RunsApi } from './RunsApi.js';
import SecretsApi from './SecretsApi.js';
import ServiceAccountsApi from './ServiceAccountsApi.js';
import SharePointEntryApi from './SharePointEntryApi.js';
import { SharePointLibrariesApi } from './SharePointLibrariesApi.js';
import SharePointOnboardingApi from './SharePointOnboardingApi.js';
import SkillsApi from './SkillsApi.js';
import { ZenoClient } from './store/client.js';
import { VERSION, VERSION_HEADER } from './store/version.js';
import ToolsApi from './ToolsApi.js';
import TrainingApi from './TrainingApi.js';
import { VersionAwareFetchClient } from './token-version-recovery.js';
import UsersApi from './UsersApi.js';
import { warnUnknownOptions } from './unknown-options.js';
import { clientUserAgentHeaders } from './user-agent.js';
import ViewsApi from './ViewsApi.js';

/**
 * 1 min threshold constant in ms
 */
const EXPIRATION_THRESHOLD = 60000;

export type VertesiaClientProps = {
    /**
     * The site name of Vertesia.
     *
     * This is used to determine the API backend. It should not include the protocol. For more
     * advanced configurations, use `serverUrl` and `storeUrl` instead.
     *
     * @example api.us1.vertesia.io
     * @example api-preview.eu1.vertesia.io
     * @default api.us1.vertesia.io
     * @since 0.52.0
     */
    site?:
        | 'api.us1.vertesia.io'
        | 'api-preview.us1.vertesia.io'
        | 'api.eu1.vertesia.io'
        | 'api-preview.eu1.vertesia.io'
        | 'api.jp1.vertesia.io'
        | 'api-preview.jp1.vertesia.io'
        | 'api.dev1.vertesia.io'
        | 'api-preview.dev1.vertesia.io';
    serverUrl?: string;
    storeUrl?: string;
    tokenServerUrl?: string;
    apikey?: string;
    /** Supplies the complete Authorization header; takes precedence over apikey. */
    authCallback?: () => Promise<string>;
    sessionTags?: string | string[];
    requestIdentity?: RequestIdentityProvider;
    onRequest?: (request: Request) => void;
    onResponse?: (response: Response) => void;
    retryPolicy?: IRequestRetryPolicy;
    pacingRetry?: IPacingRetryPolicy | false;
    /**
     * Default request timeout in ms applied to every request (studio + store) unless overridden
     * per-request via `timeoutMs`. `false`/`null`/`0` disables it. Aborts the whole request
     * (connection + headers + body) via AbortSignal — browser + Node safe.
     */
    timeout?: number | false | null;
    fetch?: FETCH_FN | Promise<FETCH_FN>;
};

/**
 * Every option the constructor reads. Typing it as `Record<keyof Required<VertesiaClientProps>, true>`
 * keeps it exhaustive in both directions: a new prop that is missing here fails to compile, and a key
 * here that is not a prop fails too. Without that, the table would silently rot into false warnings.
 */
const KNOWN_CLIENT_OPTIONS: Record<keyof Required<VertesiaClientProps>, true> = {
    site: true,
    serverUrl: true,
    storeUrl: true,
    tokenServerUrl: true,
    apikey: true,
    authCallback: true,
    sessionTags: true,
    requestIdentity: true,
    onRequest: true,
    onResponse: true,
    retryPolicy: true,
    pacingRetry: true,
    timeout: true,
    fetch: true,
};

export class VertesiaClient extends VersionAwareFetchClient<VertesiaClient> {
    /**
     * The JWT token linked to the API KEY (sk or pk)
     */
    _jwt: string | null = null;
    private abacResolution?: { jwt: string; value: Promise<ContentSecurity | undefined> };

    /**
     * The store client
     */
    store: ZenoClient;

    /**
     * The session name will be sent when executing an interaction as a tag
     */
    sessionTags?: string | string[];

    /**
     * tokenServerUrl
     */
    tokenServerUrl: string;

    oidcFederation: OidcFederationApi;
    serviceAccounts: ServiceAccountsApi;
    googleDriveReaders: GoogleDriveReadersApi;
    sharepointLibraries: SharePointLibrariesApi;
    sharepointEntry: SharePointEntryApi;
    sharepointOnboarding: SharePointOnboardingApi;
    oauthClients: OAuthClientsApi;
    oauthGrants: OAuthGrantsApi;
    oauthServer: OAuthServerApi;
    oauthProviders: OAuthProvidersApi;
    remoteMcpConnections: RemoteMcpConnectionsApi;
    a2aConnections: A2AConnectionsApi;
    secrets: SecretsApi;
    opton: OptonApi;

    /**
     * Create a client from the given token.
     * If you already have the decoded token you can pass it as the second argument to avoid decodinf it again.
     *
     * @param token the raw JWT token
     * @param payload the decoded JWT token as an AuthTokenPayload - optional
     * @param endpoints optional endpoints to override those in the payload
     */
    static async fromAuthToken(
        token: string,
        payload?: AuthTokenPayload,
        endpoints?: { studio: string; store: string; token?: string; git?: string },
    ) {
        if (!token?.trim()) {
            throw new Error('VertesiaClient.fromAuthToken requires a non-empty auth token');
        }

        if (!payload) {
            payload = decodeJWT(token);
        }

        const resolvedEndpoints = endpoints || decodeEndpoints(payload.endpoints);
        return await new VertesiaClient({
            serverUrl: resolvedEndpoints.studio,
            storeUrl: resolvedEndpoints.store,
            tokenServerUrl: resolvedEndpoints.token || payload.iss,
        }).withApiKey(token);
    }

    static decodeEndpoints() {}

    constructor(
        opts: VertesiaClientProps = {
            site: 'api.us1.vertesia.io',
        },
    ) {
        warnUnknownOptions('VertesiaClient', opts, KNOWN_CLIENT_OPTIONS);

        let studioServerUrl: string;
        let zenoServerUrl: string;

        if (opts.serverUrl) {
            studioServerUrl = opts.serverUrl;
        } else if (opts.site) {
            studioServerUrl = `https://${opts.site}`;
        } else {
            throw new Error("Parameter 'site' or 'serverUrl' is required for VertesiaClient");
        }

        if (opts.storeUrl) {
            zenoServerUrl = opts.storeUrl;
        } else if (opts.site) {
            zenoServerUrl = `https://${opts.site}`;
        } else {
            throw new Error("Parameter 'site' or 'storeUrl' is required for VertesiaClient");
        }

        super(studioServerUrl, opts.fetch);

        if (opts.tokenServerUrl) {
            this.tokenServerUrl = opts.tokenServerUrl;
        } else if (opts.site) {
            // Replace the leading api prefix with sts, preserving the env segment so each
            // environment hits its own STS. preview/preprod run a separately versioned STS
            // (sts-preview / sts-preprod); collapsing them onto the production sts.<region>
            // can route to an older STS that rejects scopes the env-matched STS supports
            // (e.g. `offline_access`).
            // Examples:
            //   api-preview.us1.vertesia.io -> sts-preview.us1.vertesia.io
            //   api.us1.vertesia.io         -> sts.us1.vertesia.io
            //   api-preview.eu1.vertesia.io -> sts-preview.eu1.vertesia.io
            const stsHost = opts.site.replace(/^api/, 'sts');
            this.tokenServerUrl = `https://${stsHost}`;
        } else if (opts.serverUrl || opts.storeUrl) {
            // Determine STS URL based on environment in serverUrl or storeUrl
            const urlToCheck = opts.serverUrl || opts.storeUrl || '';
            let inferredTokenServerUrl = '';
            try {
                const url = new URL(urlToCheck);
                if (url.hostname.startsWith('api')) {
                    // Replace the leading api prefix with sts, preserving the env segment so
                    // preview/preprod hit their own STS rather than production's.
                    // api.us1.vertesia.io         -> sts.us1.vertesia.io
                    // api-preview.us1.vertesia.io -> sts-preview.us1.vertesia.io
                    // api.vertesia.io             -> sts.vertesia.io
                    const stsHost = url.hostname.replace(/^api/, 'sts');
                    inferredTokenServerUrl = `https://${stsHost}`;
                } else {
                    // Direct Cloud Run service hosts such as
                    // studio-server-dev-main.api.dev1.vertesia.io -> sts.dev1.vertesia.io
                    const apiSegment = url.hostname.match(/\.api\.(.+)$/);
                    if (apiSegment?.[1]) {
                        inferredTokenServerUrl = `https://sts.${apiSegment[1]}`;
                    }
                }
            } catch {
                // Leave unset — never silently send credentials to another environment's STS.
            }
            this.tokenServerUrl = inferredTokenServerUrl;
        } else {
            this.tokenServerUrl = '';
        }

        if (!this.tokenServerUrl && !opts.authCallback && opts.apikey && isApiKey(opts.apikey)) {
            throw new Error(
                "Parameter 'tokenServerUrl' is required when using an API key with a custom 'serverUrl' or 'storeUrl' whose host does not start with 'api'",
            );
        }

        if (this.tokenServerUrl) {
            this.enableTokenVersionRecovery(this.tokenServerUrl, [studioServerUrl, zenoServerUrl, this.tokenServerUrl]);
        }
        this.store = new ZenoClient({
            serverUrl: zenoServerUrl,
            tokenServerUrl: this.tokenServerUrl || undefined,
            apikey: opts.apikey,
            authCallback: opts.authCallback,
            requestIdentity: opts.requestIdentity,
            onRequest: opts.onRequest,
            onResponse: opts.onResponse,
            retryPolicy: opts.retryPolicy,
            pacingRetry: opts.pacingRetry,
            timeout: opts.timeout,
            fetch: opts.fetch,
        });
        this.store.tokenVersionRecovery = this.tokenVersionRecovery;
        this.views = new ViewsApi(this, this.store.views);

        if (opts.retryPolicy) {
            this.withRetryPolicy(opts.retryPolicy);
        }

        if (opts.pacingRetry !== undefined) {
            this.withPacingRetry(opts.pacingRetry);
        }

        if (opts.timeout !== undefined) {
            this.withTimeout(opts.timeout);
        }

        if (opts.authCallback) {
            this.withAuthCallback(opts.authCallback);
        } else if (opts.apikey) {
            void this.withApiKey(opts.apikey);
        }

        this.requestIdentity = opts.requestIdentity;
        this.onRequest = opts.onRequest;
        this.onResponse = opts.onResponse;
        this.sessionTags = opts.sessionTags;
        this.oidcFederation = new OidcFederationApi(this);
        this.serviceAccounts = new ServiceAccountsApi(this);
        this.googleDriveReaders = new GoogleDriveReadersApi(this);
        this.sharepointLibraries = new SharePointLibrariesApi(this);
        this.sharepointEntry = new SharePointEntryApi(this);
        this.sharepointOnboarding = new SharePointOnboardingApi(this);
        this.oauthClients = new OAuthClientsApi(this);
        this.oauthGrants = new OAuthGrantsApi(this);
        this.oauthServer = new OAuthServerApi(this, this.tokenServerUrl);
        this.oauthProviders = new OAuthProvidersApi(this);
        this.remoteMcpConnections = new RemoteMcpConnectionsApi(this);
        this.a2aConnections = new A2AConnectionsApi(this);
        this.secrets = new SecretsApi(this);
        this.opton = new OptonApi(this);
    }

    withApiVersion(version: string | number | null) {
        if (!version) {
            delete this.headers[VERSION_HEADER];
        } else {
            this.headers[VERSION_HEADER] = String(version);
        }
        return this;
    }

    /**
     * Pin the app version this client's requests resolve against. A generated app's UI sets this from
     * its build-time `VITE_APP_VERSION` so studio/zeno resolve its `app:<app>:…` refs against that
     * exact built version instead of the promoted version. Pass null/empty to clear (→ promoted).
     */
    withAppVersion(version: string | null | undefined) {
        this.store.withAppVersion(version);
        if (!version) {
            delete this.headers[APP_VERSION_HEADER];
        } else {
            this.headers[APP_VERSION_HEADER] = String(version);
        }
        return this;
    }

    /**
     * Overwrite to keep store and composable clients synchronized on the auth callback
     * @param authCb
     * @returns
     */
    withAuthCallback(authCb?: (() => Promise<string>) | null) {
        this.store.withAuthCallback(authCb);
        return super.withAuthCallback(authCb);
    }

    /** Keep store and composable clients synchronized on the 401 handler too. */
    withUnauthorizedHandler(handler?: (() => Promise<boolean>) | null) {
        this.store.withUnauthorizedHandler(handler);
        return super.withUnauthorizedHandler(handler);
    }

    withRetryPolicy(policy?: IRequestRetryPolicy | null) {
        this.store.withRetryPolicy(policy);
        return super.withRetryPolicy(policy);
    }

    withTimeout(timeoutMs?: number | false | null) {
        this.store.withTimeout(timeoutMs);
        return super.withTimeout(timeoutMs);
    }

    async withApiKey(apiKey: string | null) {
        return this.withAuthCallback(
            apiKey
                ? async () => {
                      if (!isApiKey(apiKey)) {
                          return `Bearer ${apiKey}`;
                      }

                      if (isTokenExpired(this._jwt)) {
                          const jwt = await this.getAuthToken(apiKey);
                          this._jwt = jwt.token;
                      }
                      return `Bearer ${this._jwt}`;
                  }
                : undefined,
        );
    }

    async getRawJWT() {
        if (this._auth) {
            const auth = await this._auth();
            this._jwt = auth.trim().split(' ')[1]; // remove Bearer prefix
        }
        return this._jwt || null;
    }

    async getDecodedJWT(): Promise<AuthTokenPayload | null> {
        const jwt = await this.getRawJWT();
        return jwt ? decodeJWT(jwt) : null;
    }

    /**
     * Resolve ABAC only when it is needed. JWT decoding alone deliberately keeps opaque claim
     * references intact. The existing STS validation endpoint verifies the complete bearer before
     * loading Redis; knowing a reference alone never authorizes reading its policy.
     */
    async getAbac(): Promise<ContentSecurity | undefined> {
        const jwt = await this.getRawJWT();
        if (!jwt) return undefined;
        if (this.abacResolution?.jwt === jwt) return this.abacResolution.value;

        const payload = decodeJWT(jwt);
        const value = resolveAbacClaim(payload.abac ?? payload.content_security, async () => {
            const response = await this.post<{ valid: boolean; payload?: AuthTokenPayload }>(
                new URL('/validate', this.requireTokenServerUrl()).toString(),
                { payload: { token: jwt } },
            );
            const abac = response.payload?.abac;
            if (!response.valid || !abac || typeof abac !== 'object' || Array.isArray(abac)) {
                throw new TokenClaimReferenceError('STS could not resolve token authorization context');
            }
            return { abac };
        });
        const entry = { jwt, value };
        this.abacResolution = entry;
        try {
            return await value;
        } catch (error: unknown) {
            if (this.abacResolution === entry) this.abacResolution = undefined;
            throw error;
        }
    }

    async getProject() {
        const jwt = await this.getDecodedJWT();
        return jwt?.project || null;
    }

    async getAccount() {
        const jwt = await this.getDecodedJWT();
        return jwt?.account || null;
    }

    /**
     * Alias for store.agents
     */
    get agents() {
        return this.store.agents;
    }

    /**
     * Alias for store.workflows
     */
    get workflows() {
        return this.store.workflows;
    }

    /**
     * Alias for store.objects
     */
    get objects() {
        return this.store.objects;
    }

    /**
     * Alias for store.collections
     */
    get collections() {
        return this.store.collections;
    }

    /**
     * Alias for store.query
     */
    get query() {
        return this.store.query;
    }

    /**
     * Alias for store.ontology
     */
    get ontology() {
        return this.store.ontology;
    }

    get files() {
        return this.store.files;
    }

    get contentSources() {
        return this.store.contentSources;
    }

    get processes() {
        return this.store.processes;
    }

    get processTestRuns() {
        return this.store.processTestRuns;
    }

    get tasks() {
        return this.store.tasks;
    }

    /**
     * Alias for store.types
     */
    get types() {
        return this.store.types;
    }

    /**
     * Alias for store.data
     */
    get data() {
        return this.store.data;
    }

    get events() {
        return this.store.events;
    }

    get storeUrl() {
        return this.store.baseUrl;
    }

    private requireTokenServerUrl(): string {
        if (!this.tokenServerUrl) {
            throw new Error(
                "Parameter 'tokenServerUrl' is required for token server requests when 'serverUrl' or 'storeUrl' uses a custom host that does not start with 'api'",
            );
        }
        return this.tokenServerUrl;
    }

    /**
     *
     * Generate a token for use with other Vertesia's services
     *
     * @returns AuthTokenResponse
     */
    async mintAppSessionToken(request: AppSessionTokenRequest): Promise<AppSessionTokenResponse> {
        return this.post<AppSessionTokenResponse>(`${this.requireTokenServerUrl()}/token/app-session`, {
            payload: request,
        });
    }

    /**
     * Transport helper for migrations and JWT feature upgrades only. Targets the STS's current version, never extends
     * the token's lifetime, and does not replace the client's credentials automatically.
     * Preparation returns the original JWT when current; other versions raise TOKEN_UPGRADE_UNSUPPORTED.
     */
    upgradeToken(token: string, signal?: AbortSignal): Promise<TokenUpgradeResponse> {
        return this.post<TokenUpgradeResponse>(new URL('/token/upgrade', this.requireTokenServerUrl()).toString(), {
            headers: { authorization: `Bearer ${token}` },
            payload: {},
            signal,
            recoverResponse: false,
        });
    }

    async getAuthToken(token?: string): Promise<AuthTokenResponse> {
        const tokenServerUrl = this.requireTokenServerUrl();
        // Route through the base client (absolute URL) so the call benefits from the
        // retry policy. The default retry methods exclude POST as non-idempotent, but
        // /token/issue is safe to retry, so we opt POST in explicitly for this request.
        return this.post<AuthTokenResponse>(`${tokenServerUrl}/token/issue`, {
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${token}`,
            },
            retryPolicy: {
                attempts: 4,
                methods: ['POST'],
                statuses: [429, 500, 502, 503, 504],
            },
        }).catch((error) => {
            console.error(`Error fetching token from ${tokenServerUrl}:`, { error });
            throw error;
        });
    }

    get initialHeaders() {
        return {
            ...super.initialHeaders,
            ...clientUserAgentHeaders(),
            [VERSION_HEADER]: VERSION,
        };
    }

    projects = new ProjectsApi(this);
    interactionConfigurations = new InteractionConfigurationsApi(this);
    inferenceProfiles = new InferenceProfilesApi(this);
    comparisonExperiments = new ComparisonExperimentsApi(this);
    environments = new EnvironmentsApi(this);
    interactions = new InteractionsApi(this);
    skills = new SkillsApi(this);
    prompts = new PromptsApi(this);
    runs = new RunsApi(this);
    account = new AccountApi(this);
    accounts = new AccountsApi(this);
    apikeys = new ApiKeysApi(this);
    analytics = new AnalyticsApi(this);
    auditTrail = new AuditTrailApi(this);
    training = new TrainingApi(this);
    delegationGrants = new DelegationGrantsApi(this);
    users = new UsersApi(this);
    iam = new IamApi(this);
    refs = new RefsApi(this);
    commands = new CommandsApi(this);
    apps = new AppsApi(this);
    tools = new ToolsApi(this);
    quota = new QuotaApi(this);
    notificationSigning = new NotificationSigningApi(this);
    views: ViewsApi;
}

function isApiKey(apiKey: string) {
    return apiKey.startsWith('pk-') || apiKey.startsWith('sk-');
}

/**
 * Returns true when the token should be refreshed: either missing, or within
 * EXPIRATION_THRESHOLD of its `exp` claim, or already expired. Exported for tests.
 */
export function isTokenExpired(token: string | null) {
    if (!token) {
        return true;
    }

    const decoded = decodeJWT(token);
    const exp = decoded.exp;
    const currentTime = Date.now();
    return currentTime >= exp * 1000 - EXPIRATION_THRESHOLD;
}

type RuntimeProcess = {
    env?: Record<string, string | undefined>;
};

function getRuntimeStsUrl() {
    const runtimeProcess = (globalThis as typeof globalThis & { process?: RuntimeProcess }).process;
    return runtimeProcess?.env?.STS_URL;
}

export function decodeEndpoints(endpoints: string | Record<string, string> | undefined): Record<string, string> {
    if (!endpoints) {
        return getEndpointsFromDomain('api.us1.vertesia.io');
    }
    if (typeof endpoints === 'string') {
        return getEndpointsFromDomain(endpoints);
    } else {
        return endpoints;
    }
}

function getEndpointsFromDomain(domain: string) {
    if (domain === 'local') {
        return {
            studio: `http://localhost:8091`,
            store: `http://localhost:8092`,
            token: getRuntimeStsUrl() ?? 'https://sts.dev1.vertesia.io',
            git: 'https://git.dev1.vertesia.io',
        };
    } else {
        const url = `https://${domain}`;
        // Supports both dot-separated (api.us1.vertesia.io → sts.us1.vertesia.io)
        // and legacy (api.vertesia.io → sts.vertesia.io)
        return {
            studio: url,
            store: url,
            token: url.replace('api', 'sts'),
            git: url.replace('api', 'git'),
        };
    }
}
