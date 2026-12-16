import type {
    OAuthAuthorizationServerMetadata,
    OAuthDeviceAuthorizationResponse,
    OAuthTokenResponse,
} from '@vertesia/common';
import {
    OAUTH_SCOPE_OFFLINE_ACCESS,
    OAUTH_SCOPE_OPENID,
    OAUTH_SCOPE_PROFILE,
    OAUTH_SCOPE_PROJECT_SWITCH,
    Permission,
} from '@vertesia/common';
import {
    OAuthAuthorizationServerMetadataSchema,
    OAuthDeviceAuthorizationResponseSchema,
    OAuthTokenResponseSchema,
} from '@vertesia/common/api-schemas';
import jwt from 'jsonwebtoken';
import open from 'open';
import type { ConfigResult } from './config-result.js';
import type { Profile } from './index.js';
import type { StoredAuthBundle } from './keyring.js';

const OAUTH_AUTHORIZATION_SERVER_PATH = '/.well-known/oauth-authorization-server';
const OAUTH_CLIENT_METADATA_PATH = '/.well-known/oauth-client/vertesia-cli';
// Base CLI scopes that are not platform API permissions.
const BASE_CLI_SCOPES = [
    OAUTH_SCOPE_OPENID,
    OAUTH_SCOPE_PROFILE,
    OAUTH_SCOPE_OFFLINE_ACCESS,
    OAUTH_SCOPE_PROJECT_SWITCH,
];

// Old servers may not advertise scopes_supported. In that case only, fall back to the local
// permission catalog; modern servers remain the source of truth for grantable scopes.
const ALL_PERMISSION_SCOPES = Object.values(Permission) as string[];

type OAuthProfile = Pick<Profile, 'name' | 'studio_server_url' | 'zeno_server_url'> &
    Partial<Pick<Profile, 'account' | 'config_url' | 'project' | 'oauth_server_url'>>;

interface TokenRefs {
    account?: string;
    project?: string;
    audience?: string;
}

interface OAuthDiscovery {
    metadata: OAuthAuthorizationServerMetadata;
    serverUrl: string;
}

interface OAuthWireSchema<T> {
    safeParse(value: unknown): { success: true; data: T } | { success: false; error: Error };
}

function parseOAuthWireResponse<T>(schema: OAuthWireSchema<T>, value: unknown, errorMessage: string): T {
    const result = schema.safeParse(value);
    if (!result.success) {
        throw new Error(`${errorMessage} ${result.error.message}`, { cause: result.error });
    }
    return result.data;
}

function parseOAuthTokenResponse(value: unknown): OAuthTokenResponse {
    const response = parseOAuthWireResponse(
        OAuthTokenResponseSchema,
        value,
        'OAuth token endpoint returned an invalid response.',
    );
    return { ...response, token_type: 'Bearer' };
}

export class OAuthUnavailableError extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'OAuthUnavailableError';
    }
}

/** Public deployment configuration; no browser session or credentials are sent. */
export async function discoverCliConfiguration(configUrl: string): Promise<
    | {
          studio_server_url: string;
          zeno_server_url: string;
          oauth_server_url: string;
      }
    | undefined
> {
    const url = new URL('/.well-known/vertesia-cli', configUrl);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.localhost');
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
        throw new Error('CLI discovery requires HTTPS or loopback HTTP');
    }
    const response = await fetch(url, {
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404 || response.status === 501) return undefined;
    if (!response.ok) throw new Error(`CLI discovery failed (${response.status})`);
    // Older SPAs return index.html for unknown paths.
    if (response.headers.get('content-type')?.includes('text/html')) return undefined;
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object') throw new Error('Invalid CLI discovery document');
    const read = (key: string): string => {
        const value = (data as Record<string, unknown>)[key];
        if (typeof value !== 'string') throw new Error(`CLI discovery is missing ${key}`);
        const endpoint = new URL(value);
        const local =
            ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname) || endpoint.hostname.endsWith('.localhost');
        if (
            endpoint.username ||
            endpoint.password ||
            endpoint.search ||
            endpoint.hash ||
            (endpoint.protocol !== 'https:' && !(loopback && local && endpoint.protocol === 'http:'))
        ) {
            throw new Error(`Invalid CLI endpoint: ${key}`);
        }
        return endpoint.toString().replace(/\/+$/, '');
    };
    return {
        studio_server_url: read('studio_server_url'),
        zeno_server_url: read('zeno_server_url'),
        oauth_server_url: read('oauth_server_url'),
    };
}

export function canUseOAuthProfile(profile: Partial<Pick<Profile, 'studio_server_url' | 'oauth_server_url'>>): boolean {
    if (!profile.studio_server_url) {
        return false;
    }
    try {
        const url = new URL(profile.studio_server_url);
        const isLoopbackHost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
        const isLocalDev = process.env.IS_LOCAL_DEV === 'true' || Boolean(profile.oauth_server_url);
        if (url.protocol === 'https:') {
            return !isLoopbackHost || isLocalDev;
        }
        return isLocalDev && url.protocol === 'http:' && isLoopbackHost;
    } catch {
        return false;
    }
}

export function getOAuthClientId(oauthServerUrl: string): string {
    return new URL(OAUTH_CLIENT_METADATA_PATH, withTrailingSlash(oauthServerUrl)).toString();
}

export function getOAuthClientIdFromMetadata(
    metadata: Pick<OAuthAuthorizationServerMetadata, 'issuer' | 'token_endpoint'>,
): string {
    // Regional STS aliases can advertise canonical endpoints. CIMD client_id values must
    // match the canonical client metadata document URL, not the alias used for discovery.
    return getOAuthClientId(new URL(metadata.token_endpoint || metadata.issuer).origin);
}

export function getOAuthResource(metadata: Pick<OAuthAuthorizationServerMetadata, 'issuer'>): string {
    return new URL(metadata.issuer).toString();
}

export async function startOAuthSession(profile: OAuthProfile, signal?: AbortSignal): Promise<ConfigResult> {
    assertOAuthProfile(profile);

    const { metadata, serverUrl } = await discoverAuthorizationServer(profile);
    const clientId = getOAuthClientIdFromMetadata(metadata);
    const resource = getOAuthResource(metadata);
    const scope = getDefaultOAuthScope(metadata);
    const deviceAuthorization = await createDeviceAuthorization(metadata, {
        clientId,
        resource,
        scope,
        projectId: profile.project,
    });
    const verificationUrl = buildDeviceVerificationUrl(profile, deviceAuthorization);

    console.log('Opening browser to', verificationUrl);
    console.log('The session code is', deviceAuthorization.user_code);
    console.log('Waiting for browser authorization...');
    open(verificationUrl).catch((error) => {
        console.error('Unable to open browser:', error instanceof Error ? error.message : String(error));
    });

    const response = await pollDeviceToken(metadata, clientId, deviceAuthorization, signal);
    return buildConfigResult(profile, response, clientId, resource, serverUrl);
}

export async function refreshOAuthSession(
    profile: OAuthProfile,
    refreshToken: string,
    bundle?: StoredAuthBundle,
    options: {
        projectId?: string;
    } = {},
): Promise<ConfigResult> {
    assertOAuthProfile(profile);

    const { metadata, serverUrl } = await discoverAuthorizationServer(profile);
    const clientId = getOAuthClientIdFromMetadata(metadata);
    const resource = bundle?.oauthResource || readTokenRefs(bundle?.accessToken).audience || getOAuthResource(metadata);
    const response = await exchangeRefreshToken(metadata, clientId, refreshToken, resource, options.projectId);
    return buildConfigResult(profile, response, clientId, resource, serverUrl);
}

function assertOAuthProfile(
    profile: OAuthProfile,
): asserts profile is OAuthProfile & Required<Pick<OAuthProfile, 'name' | 'studio_server_url' | 'zeno_server_url'>> {
    if (!profile.name) {
        throw new Error('Profile name is required for OAuth authentication.');
    }
    if (!profile.studio_server_url || !profile.zeno_server_url) {
        throw new Error('Studio and Zeno server URLs are required for OAuth authentication.');
    }
    if (!canUseOAuthProfile(profile)) {
        throw new Error(`OAuth login is not supported for studio endpoint "${profile.studio_server_url}".`);
    }
}

function withTrailingSlash(url: string): string {
    return url.endsWith('/') ? url : `${url}/`;
}

async function discoverAuthorizationServer(
    profile: Pick<Profile, 'studio_server_url'> & Partial<Pick<Profile, 'config_url' | 'oauth_server_url'>>,
): Promise<OAuthDiscovery> {
    const candidates = getOAuthServerUrlCandidates(profile);
    let unavailableError: OAuthUnavailableError | undefined;
    for (const candidate of candidates) {
        try {
            const metadata = await fetchAuthorizationServerMetadata(candidate);
            return {
                metadata: applyProfileAuthorizationEndpoint(metadata, profile),
                serverUrl: candidate,
            };
        } catch (error) {
            if (error instanceof OAuthUnavailableError) {
                unavailableError = error;
                continue;
            }
            throw error;
        }
    }
    throw (
        unavailableError ||
        new OAuthUnavailableError(`OAuth discovery is not available for ${profile.studio_server_url}.`)
    );
}

function getDefaultOAuthScope(metadata: Partial<Pick<OAuthAuthorizationServerMetadata, 'scopes_supported'>>): string {
    // Request every scope the server advertises — no exclusions. When the server does not advertise
    // a list, fall back to the full known permission set. The authorization server downscopes the
    // issued token to the user's entitlements, so this never grants more than the signed-in user's
    // roles allow.
    const requested =
        Array.isArray(metadata.scopes_supported) && metadata.scopes_supported.length > 0
            ? metadata.scopes_supported
            : ALL_PERMISSION_SCOPES;
    return Array.from(new Set([...BASE_CLI_SCOPES, ...requested])).join(' ');
}

function applyProfileAuthorizationEndpoint(
    metadata: OAuthAuthorizationServerMetadata,
    profile: Partial<Pick<Profile, 'config_url'>>,
): OAuthAuthorizationServerMetadata {
    if (!profile.config_url) {
        return metadata;
    }
    const configUrl = new URL(profile.config_url);
    return {
        ...metadata,
        authorization_endpoint: new URL('/oauth/authorize', configUrl.origin).toString(),
    };
}

export function getOAuthServerUrlCandidates(
    profile: Pick<Profile, 'studio_server_url'> & Partial<Pick<Profile, 'oauth_server_url'>>,
): string[] {
    if (process.env.VERTESIA_TOKEN_SERVER_URL) {
        return [process.env.VERTESIA_TOKEN_SERVER_URL];
    }
    return getProfileOAuthServerUrlCandidates(profile);
}

/**
 * The token service URLs of the profile itself, without the VERTESIA_TOKEN_SERVER_URL override of this process: the
 * ones an app configured for the profile's environment signs in with.
 */
export function getProfileOAuthServerUrlCandidates(
    profile: Pick<Profile, 'studio_server_url'> & Partial<Pick<Profile, 'oauth_server_url'>>,
): string[] {
    if (profile.oauth_server_url) {
        return [profile.oauth_server_url.replace(/\/+$/, '')];
    }

    // Back-compat for profiles that predate explicit oauth_server_url: derive the STS host
    // from the studio URL. studio-server itself is intentionally NOT in this list — it used
    // to serve OAuth metadata in-process (apps/studio-server/src/public/oauth.ts, deleted in
    // commit 254532963) but the canonical owner is now token-server (STS).
    const studioUrl = new URL(profile.studio_server_url);
    const isLoopbackHost = studioUrl.hostname === 'localhost' || studioUrl.hostname === '127.0.0.1';
    if (isLoopbackHost) {
        return ['https://sts.dev1.vertesia.io'];
    }

    const candidates: string[] = [];
    // api{,-preview}.{region}.vertesia.io → sts{,-preview}.{region}.vertesia.io
    if (studioUrl.hostname.startsWith('api')) {
        const stsHost = studioUrl.hostname.replace(/^api/, 'sts');
        candidates.push(`${studioUrl.protocol}//${stsHost}`);
    }
    // dev branch services (studio-server-dev-*.api.dev1.vertesia.io) → shared dev1 STS
    if (studioUrl.hostname.endsWith('.api.dev1.vertesia.io') || studioUrl.hostname.endsWith('.ui.dev1.vertesia.io')) {
        candidates.push('https://sts.dev1.vertesia.io');
    }
    return Array.from(new Set(candidates.map((candidate) => candidate.replace(/\/+$/, ''))));
}

async function fetchAuthorizationServerMetadata(oauthServerUrl: string): Promise<OAuthAuthorizationServerMetadata> {
    let response: Response;
    try {
        response = await fetch(new URL(OAUTH_AUTHORIZATION_SERVER_PATH, withTrailingSlash(oauthServerUrl)).toString(), {
            headers: {
                Accept: 'application/json',
            },
        });
    } catch (error) {
        throw new OAuthUnavailableError(
            `OAuth discovery is not reachable at ${oauthServerUrl}: ${error instanceof Error ? error.message : String(error)}`,
        );
    }

    if (!response.ok) {
        if (response.status === 404 || response.status === 501) {
            throw new OAuthUnavailableError(`OAuth discovery is not available at ${oauthServerUrl}.`);
        }
        throw new Error(
            `Failed to load OAuth authorization metadata from ${oauthServerUrl} (${response.status} ${response.statusText}).`,
        );
    }

    return parseOAuthWireResponse(
        OAuthAuthorizationServerMetadataSchema,
        await response.json(),
        `Invalid OAuth authorization metadata returned by ${oauthServerUrl}.`,
    );
}

async function createDeviceAuthorization(
    metadata: OAuthAuthorizationServerMetadata,
    input: {
        clientId: string;
        resource: string;
        scope: string;
        projectId?: string;
    },
): Promise<OAuthDeviceAuthorizationResponse> {
    if (!metadata.device_authorization_endpoint) {
        throw new OAuthUnavailableError('OAuth device authorization is not available for this endpoint.');
    }

    const body = new URLSearchParams({
        client_id: input.clientId,
        resource: input.resource,
        scope: input.scope,
    });
    if (input.projectId) {
        body.set('project_id', input.projectId);
    }

    const response = await fetch(metadata.device_authorization_endpoint, {
        method: 'POST',
        headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
    });

    if (!response.ok) {
        const error = await readOAuthError(response);
        if (response.status === 404 || response.status === 501) {
            throw new OAuthUnavailableError(
                `OAuth device authorization is not available for this endpoint: ${error.message}`,
            );
        }
        throw new Error(`OAuth device authorization failed (${response.status}): ${error.message}`);
    }

    return parseOAuthWireResponse(
        OAuthDeviceAuthorizationResponseSchema,
        await response.json(),
        'OAuth device authorization endpoint returned an invalid response.',
    );
}

function buildDeviceVerificationUrl(profile: OAuthProfile, device: OAuthDeviceAuthorizationResponse): string {
    if (!profile.config_url) {
        return device.verification_uri_complete;
    }

    const configUrl = new URL(profile.config_url);
    const verificationUrl = new URL('/oauth/device', configUrl.origin);
    verificationUrl.searchParams.set('user_code', device.user_code);
    return verificationUrl.toString();
}

async function pollDeviceToken(
    metadata: OAuthAuthorizationServerMetadata,
    clientId: string,
    device: OAuthDeviceAuthorizationResponse,
    signal?: AbortSignal,
): Promise<OAuthTokenResponse> {
    const expiresAt = Date.now() + device.expires_in * 1000;
    let intervalMs = Math.max(device.interval, 1) * 1000;

    while (Date.now() < expiresAt) {
        throwIfAborted(signal);
        const body = new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
            device_code: device.device_code,
            client_id: clientId,
        });
        const response = await fetch(metadata.token_endpoint, {
            method: 'POST',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: body.toString(),
        });

        if (response.ok) {
            return parseOAuthTokenResponse(await response.json());
        }

        const error = await readOAuthError(response);
        if (response.status === 400 && error.error === 'authorization_pending') {
            await delay(intervalMs, signal);
            continue;
        }
        if (response.status === 400 && error.error === 'slow_down') {
            intervalMs += 5000;
            await delay(intervalMs, signal);
            continue;
        }
        if (response.status === 400 && error.error === 'access_denied') {
            throw new Error('OAuth device authorization was denied.');
        }
        if (response.status === 400 && error.error === 'expired_token') {
            throw new Error('OAuth device authorization expired.');
        }
        throw new Error(`OAuth token exchange failed (${response.status}): ${error.message}`);
    }

    throw new Error('OAuth device authorization expired.');
}

async function exchangeRefreshToken(
    metadata: OAuthAuthorizationServerMetadata,
    clientId: string,
    refreshToken: string,
    resource: string,
    projectId?: string,
): Promise<OAuthTokenResponse> {
    const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
        resource,
    });
    if (projectId) {
        body.set('project_id', projectId);
    }
    return exchangeToken(metadata.token_endpoint, body);
}

async function exchangeToken(endpoint: string, body: URLSearchParams): Promise<OAuthTokenResponse> {
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
    });

    if (!response.ok) {
        throw new Error(`OAuth token exchange failed (${response.status}): ${await readErrorMessage(response)}`);
    }

    return parseOAuthTokenResponse(await response.json());
}

async function readErrorMessage(response: Response): Promise<string> {
    return (await readOAuthError(response)).message;
}

async function readOAuthError(response: Response): Promise<{ error?: string; message: string }> {
    const text = await response.text();
    if (!text) {
        return { message: response.statusText || 'Unknown error' };
    }
    try {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        const error = typeof parsed.error === 'string' ? parsed.error : undefined;
        if (typeof parsed.error_description === 'string') {
            return { error, message: parsed.error_description };
        }
        if (typeof parsed.message === 'string') {
            return { error, message: parsed.message };
        }
        if (error) {
            return { error, message: error };
        }
    } catch {
        // Ignore non-JSON error responses.
    }
    return { message: text };
}

function throwIfAborted(signal?: AbortSignal): void {
    if (signal?.aborted) {
        throw new Error('Authentication aborted.');
    }
}

async function delay(milliseconds: number, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, milliseconds);
        function onAbort() {
            clearTimeout(timeout);
            signal?.removeEventListener('abort', onAbort);
            reject(new Error('Authentication aborted.'));
        }
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

function buildConfigResult(
    profile: OAuthProfile,
    response: OAuthTokenResponse,
    oauthClientId: string,
    oauthResource: string,
    oauthServerUrl: string,
): ConfigResult {
    const refs = readTokenRefs(response.access_token);
    const account = refs.account || profile.account;
    const project = refs.project || profile.project;

    if (!profile.name || !profile.studio_server_url || !profile.zeno_server_url) {
        throw new Error('Profile metadata is incomplete after OAuth authentication.');
    }
    if (!account || !project) {
        throw new Error('OAuth access token did not contain an account or project reference.');
    }

    return {
        profile: profile.name,
        account,
        project,
        studio_server_url: profile.studio_server_url,
        zeno_server_url: profile.zeno_server_url,
        oauth_server_url: oauthServerUrl,
        token: response.access_token,
        id_token: response.id_token,
        refresh_token: response.refresh_token,
        expires_in: response.expires_in,
        refresh_token_expires_in: response.refresh_token_expires_in,
        oauth_client_id: oauthClientId,
        oauth_resource: oauthResource,
    };
}

function readTokenRefs(token: string | undefined): TokenRefs {
    if (!token) {
        return {};
    }
    const decoded = jwt.decode(token, { json: true });
    if (!decoded || typeof decoded !== 'object') {
        return {};
    }
    const audience = readAudience(decoded);
    return {
        account: readRefId(decoded, 'account') || readStringField(decoded, 'account_id'),
        project: readRefId(decoded, 'project') || readStringField(decoded, 'project_id'),
        audience,
    };
}

function readAudience(decoded: object): string | undefined {
    const audience = Reflect.get(decoded, 'aud');
    if (typeof audience === 'string') {
        return audience;
    }
    if (Array.isArray(audience)) {
        const first = audience.find((value) => typeof value === 'string');
        return typeof first === 'string' ? first : undefined;
    }
    return undefined;
}

function readRefId(value: object, key: string): string | undefined {
    const field = Reflect.get(value, key);
    if (typeof field === 'string') {
        return field;
    }
    if (!field || typeof field !== 'object' || Array.isArray(field)) {
        return undefined;
    }
    const id = Reflect.get(field, 'id');
    return typeof id === 'string' ? id : undefined;
}

function readStringField(value: object, key: string): string | undefined {
    const field = Reflect.get(value, key);
    return typeof field === 'string' ? field : undefined;
}
