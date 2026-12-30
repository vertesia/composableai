import {
    type AuthTokenPayload,
    PROJECT_SELECTION_REQUIRED_ERROR_CODE,
    type ProjectSelection,
    REQUESTED_SCOPE_UNAVAILABLE_ERROR_CODE,
} from '@vertesia/common';
import { Env } from '@vertesia/ui/env';
import { jwtDecode } from 'jwt-decode';
import {
    claimScopeSelections,
    forgetRejectedScopeSelection,
    resolveAuthSelection,
    type ScopeSelection,
} from '../scopeSelection';
import { markCentralAuthRoundTripStarted } from './authRoundTrip';
import { verifyAuthState } from './authState';
import { ProjectSelectionRequiredError, RequestedScopeUnavailableError } from './errors';
import { usesGatewaySession } from './gateway';
import { isStsTokenIssuer } from './tokenIssuer';
import { setUiLocales } from './uiLocales';
import { isLoopbackHostname } from './vertesiaHosts';

const TRANSACTION_KEY = 'vertesia.oauth.transaction';
const TOKEN_KEY = 'vertesia.oauth.access';
const MAX_TRANSACTION_AGE = 10 * 60_000;
let pending: Promise<string> | undefined;
// Whether the page may ask the user to choose a project (`Env.projectPicker`), as its last login request said.
let offerProjectChoice = true;
// Set when this page load ended with a refused project, or with one to choose. A new login would end the same way, so
// none starts until the user's next step, or a sign-out, loads the page again.
let refusedProjectError: Error | undefined;
// Long-lived credentials never enter browser storage. A reload resumes via the broker when access expires.
let refreshSession:
    | {
          token: string;
          clientId: string;
          issuer: string;
          resource?: string;
          tokenEndpoint: string;
          revocationEndpoint?: string;
      }
    | undefined;

export class OAuthLoginError extends Error {}

function hasVertesiaFragmentToken(): boolean {
    try {
        const fragment = new URLSearchParams(window.location.hash.slice(1));
        const token = fragment.get('token');
        if (!token || verifyAuthState(fragment.get('state'))) return false;
        return isStsTokenIssuer(jwtDecode<AuthTokenPayload>(token).iss, Env.endpoints.sts);
    } catch {
        return false;
    }
}

export function usesAppOAuth(): boolean {
    return Boolean(
        Env.oauth &&
            window.parent === window &&
            window.AUTH_MODE !== 'firebase' &&
            !usesGatewaySession() &&
            !hasVertesiaFragmentToken(),
    );
}

function base64url(bytes: Uint8Array): string {
    return btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}
function randomValue(): string {
    return base64url(crypto.getRandomValues(new Uint8Array(32)));
}
/** Validate a public protocol endpoint URL. The returned URL is routing metadata, not a credential. */
function validatedEndpointUrl(value: string): URL {
    const url = new URL(value);
    const localHttp = Env.isLocalDev && url.protocol === 'http:' && isLoopbackHostname(url.hostname);
    if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password) {
        throw new Error('OAuth endpoint must use HTTPS or local-development loopback HTTP');
    }
    return url;
}

interface Transaction {
    state: string;
    verifier: string;
    created: number;
    clientId: string;
    redirectUri: string;
    issuer: string;
    resource?: string;
    target: string;
    rememberedScope?: ScopeSelection;
    retryScope?: ScopeSelection;
    /** The account and project sent, when the authorization server was asked to refuse rather than open another. */
    projectChoice?: ScopeSelection;
    /**
     * What discovery resolved when the login started, so the callback can exchange the code without discovering
     * again. `resource` here is the audience actually requested (the configured one, else the issuer), unlike the
     * top-level `resource`, which is only the configured one. Absent in transactions started by older SDK versions.
     */
    discovered?: { tokenEndpoint: string; revocationEndpoint?: string; resource: string };
}

/** The refusal of a code whose sign-in opened no project, because the user has to choose one. */
async function readProjectChoiceError(
    response: Response,
    { accountId, projectId }: ScopeSelection,
): Promise<Error | undefined> {
    const body: { error?: string; error_description?: string; project_selection?: ProjectSelection } | undefined =
        await response.json().catch(() => undefined);
    const selection = body?.project_selection;
    if (!selection) return undefined;
    const stsUrl = Env.endpoints.sts;
    if (body.error === PROJECT_SELECTION_REQUIRED_ERROR_CODE) {
        return new ProjectSelectionRequiredError(stsUrl, selection, accountId, body.error_description);
    }
    if (body.error !== REQUESTED_SCOPE_UNAVAILABLE_ERROR_CODE) return undefined;
    // Refused once: do not request it again from this browser's memory.
    if (accountId) forgetRejectedScopeSelection(accountId, projectId);
    return new RequestedScopeUnavailableError(
        stsUrl,
        accountId,
        projectId,
        body.error_description,
        undefined,
        selection,
    );
}

interface ClientDocument {
    scope?: string;
    redirect_uris?: string[];
}

/**
 * Fetch a client ID metadata document (CIMD). `no-store`: a deploy that changes the callback list or scopes must
 * take effect at the next sign-in. Until it expired, a cached copy would reject a just-added callback, or request the
 * old scopes, which the session then keeps. A login fetches it in parallel with discovery, so its round trip is
 * already overlapped.
 */
async function fetchClientDocument(clientId: string): Promise<ClientDocument> {
    const response = await fetch(validatedEndpointUrl(clientId), { cache: 'no-store' });
    if (!response.ok) throw new Error(`Application CIMD unavailable (${response.status})`);
    return response.json();
}

export function clearAppOAuth(): void {
    refreshSession = undefined;
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TRANSACTION_KEY);
}

/** Public-client PKCE for independently hosted apps. No Firebase identity token or client secret. */
async function acquireToken(forceRefresh = false): Promise<string> {
    if (refusedProjectError) throw refusedProjectError;
    const config = Env.oauth;
    if (!config) throw new Error('Application OAuth is not configured');
    const clientId = config.clientId.trim();
    if (!clientId) throw new Error('OAuth client ID is required');
    const redirect = new URL(config.redirectUri);
    const loopback =
        redirect.hostname === 'localhost' ||
        redirect.hostname.endsWith('.localhost') ||
        redirect.hostname === '[::1]' ||
        /^127\.\d+\.\d+\.\d+$/.test(redirect.hostname);
    if (redirect.protocol !== 'https:' && !(loopback && redirect.protocol === 'http:')) {
        throw new Error('OAuth callback must use HTTPS or loopback HTTP');
    }
    const redirectUri = redirect.toString();
    if (new URL(redirectUri).origin !== window.location.origin) throw new Error('OAuth callback must be same-origin');
    const issuer = validatedEndpointUrl(config.issuer ?? Env.endpoints.sts)
        .toString()
        .replace(/\/+$/, '');
    // A token is issued for one audience. The default audience follows the issuer, which is already part of every
    // stored credential's identity; a configured one is recorded alongside it, so changing it never reuses a token,
    // refresh session or login transaction issued for the previous audience.
    const configuredResource = config.resource ? validatedEndpointUrl(config.resource).toString() : undefined;
    const sameClient = (stored: { clientId: string; issuer: string; resource?: string }) =>
        stored.clientId === clientId && stored.issuer === issuer && stored.resource === configuredResource;
    let current = new URL(window.location.href);
    let { accountId, projectId } = resolveAuthSelection(current);
    const callback = current.origin + current.pathname === new URL(redirectUri).origin + new URL(redirectUri).pathname;
    const state = callback ? current.searchParams.get('state') : null;
    const code = callback ? current.searchParams.get('code') : null;
    const error = callback ? current.searchParams.get('error') : null;
    let refreshCredential: string | undefined;
    // Whether the stored token is on a default project, granted to a page with its own project choice.
    let defaultProject: boolean | undefined;
    let transaction: Transaction | undefined;
    let mustChooseProject = false;
    if (state || code || error) {
        const raw = sessionStorage.getItem(TRANSACTION_KEY);
        sessionStorage.removeItem(TRANSACTION_KEY);
        transaction = raw ? (JSON.parse(raw) as Transaction) : undefined;
        if (
            !transaction ||
            transaction.state !== state ||
            !sameClient(transaction) ||
            transaction.redirectUri !== redirectUri ||
            Date.now() - transaction.created > MAX_TRANSACTION_AGE ||
            transaction.created > Date.now()
        ) {
            throw new Error('Invalid or expired OAuth login state');
        }
        const unavailable = error === REQUESTED_SCOPE_UNAVAILABLE_ERROR_CODE;
        // A page with its own project choice asked for no other, and the server does not pick a project for it.
        mustChooseProject =
            error === PROJECT_SELECTION_REQUIRED_ERROR_CODE && Env.projectPicker && !transaction.projectChoice;
        if (unavailable || mustChooseProject) {
            // The page the user asked for goes back in the address, without the callback parameters.
            const target = new URL(transaction.target);
            if (target.origin !== window.location.origin) throw new Error('Invalid OAuth return target');
            clearAppOAuth();
            current = target;
            window.history.replaceState(window.history.state, '', current);
        }
        if (unavailable && transaction.rememberedScope?.accountId) {
            forgetRejectedScopeSelection(transaction.rememberedScope.accountId, transaction.rememberedScope.projectId);
            accountId = transaction.retryScope?.accountId;
            projectId = undefined;
            transaction = undefined;
        } else if (unavailable) {
            const requested = resolveAuthSelection(current);
            refusedProjectError = new RequestedScopeUnavailableError(
                Env.endpoints.sts,
                requested.accountId,
                requested.projectId,
            );
            throw refusedProjectError;
        } else if (mustChooseProject) {
            ({ accountId, projectId } = resolveAuthSelection(current));
            transaction = undefined;
        } else if (error || !code) {
            throw new Error(`Application sign-in was not completed (${error || 'missing code'})`);
        }
    } else {
        const raw = sessionStorage.getItem(TOKEN_KEY);
        if (raw) {
            const cached = JSON.parse(raw) as {
                token: string;
                clientId: string;
                issuer: string;
                resource?: string;
                refreshToken?: string;
                defaultProject?: boolean;
            };
            const claims = jwtDecode<AuthTokenPayload>(cached.token);
            defaultProject = cached.defaultProject === true;
            // Nobody chose that project, so a page that offers the choice signs in again to ask.
            const mustAsk = defaultProject && Env.projectPicker && offerProjectChoice && !projectId;
            if (
                config.offlineAccess &&
                !mustAsk &&
                sameClient(cached) &&
                (!projectId || claims.project?.id === projectId) &&
                (!accountId || claims.account?.id === accountId)
            )
                refreshCredential = refreshSession && sameClient(refreshSession) ? refreshSession.token : undefined;
            // Discard credentials persisted by older SDK versions rather than loading them into the new session.
            if (cached.refreshToken) sessionStorage.removeItem(TOKEN_KEY);
            if (
                sameClient(cached) &&
                !mustAsk &&
                !forceRefresh &&
                claims.exp > Date.now() / 1000 + (config.offlineAccess ? 300 : 30) &&
                (!projectId || claims.project?.id === projectId) &&
                (!accountId || claims.account?.id === accountId)
            ) {
                return cached.token;
            }
        }
    }
    // A callback carries what its login discovered, so the code exchange needs no second discovery.
    const known = transaction && code ? transaction.discovered : undefined;
    // A new login needs the client's metadata document as well as discovery. Fetch both at once rather than one
    // after the other: they are independent requests to different servers. Not for a callback or a refresh, which
    // do not use it; a refresh that fails falls back to fetching it below.
    const clientDocument =
        !(transaction && code) && !refreshCredential && clientId.startsWith('https://')
            ? fetchClientDocument(clientId)
            : undefined;
    // Observed below or on an error path; this only keeps an early discovery failure from leaving it unhandled.
    clientDocument?.catch(() => {});
    let authorize: URL | undefined;
    let tokenEndpoint: URL;
    let revocationEndpoint: string | undefined;
    let choosesProject = false;
    let resource: string;
    if (known) {
        tokenEndpoint = validatedEndpointUrl(known.tokenEndpoint);
        revocationEndpoint =
            known.revocationEndpoint === undefined
                ? undefined
                : validatedEndpointUrl(known.revocationEndpoint).toString();
        resource = known.resource;
    } else {
        const issuerUrl = new URL(issuer);
        const discoveryUrl = new URL(
            `/.well-known/oauth-authorization-server${issuerUrl.pathname.replace(/\/$/, '')}`,
            issuerUrl.origin,
        );
        const discovery = await fetch(discoveryUrl);
        if (!discovery.ok) throw new Error(`OAuth discovery failed (${discovery.status})`);
        const metadata: {
            issuer: string;
            authorization_endpoint: string;
            token_endpoint: string;
            revocation_endpoint?: string;
            project_selection_supported?: boolean;
        } = await discovery.json();
        if (metadata.issuer.replace(/\/+$/, '') !== issuer) throw new Error('OAuth issuer mismatch');
        authorize = validatedEndpointUrl(metadata.authorization_endpoint);
        tokenEndpoint = validatedEndpointUrl(metadata.token_endpoint);
        revocationEndpoint =
            metadata.revocation_endpoint === undefined
                ? undefined
                : validatedEndpointUrl(metadata.revocation_endpoint).toString();
        // An older server may refuse the parameter, so only ask one that says it knows it.
        choosesProject =
            Env.projectPicker &&
            (offerProjectChoice || mustChooseProject) &&
            metadata.project_selection_supported === true;
        // The same request again would get the same refusal, without end.
        if (mustChooseProject && !choosesProject) {
            refusedProjectError = new Error(
                `Application sign-in was not completed (${PROJECT_SELECTION_REQUIRED_ERROR_CODE})`,
            );
            throw refusedProjectError;
        }
        resource = configuredResource ?? new URL(metadata.issuer).toString();
    }
    if (refreshCredential) {
        try {
            const response = await fetch(tokenEndpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({
                    grant_type: 'refresh_token',
                    client_id: clientId,
                    refresh_token: refreshCredential,
                    resource,
                }),
            });
            if (response.ok) {
                const grant = (await response.json()) as {
                    access_token?: string;
                    refresh_token?: string;
                    token_type?: string;
                };
                if (!grant.access_token || grant.token_type?.toLowerCase() !== 'bearer')
                    throw new OAuthLoginError('Invalid OAuth refresh grant');
                const claims = jwtDecode<AuthTokenPayload & { client_id?: string }>(grant.access_token);
                if (
                    claims.iss.replace(/\/+$/, '') !== issuer ||
                    claims.client_id !== clientId ||
                    claims.exp <= Date.now() / 1000 ||
                    (!!accountId && claims.account?.id !== accountId) ||
                    (!!projectId && claims.project?.id !== projectId)
                )
                    throw new OAuthLoginError('Invalid OAuth refresh identity');
                sessionStorage.setItem(
                    TOKEN_KEY,
                    JSON.stringify({
                        token: grant.access_token,
                        clientId,
                        issuer,
                        resource: configuredResource,
                        defaultProject,
                    }),
                );
                refreshSession = {
                    token: grant.refresh_token ?? refreshCredential,
                    clientId,
                    issuer,
                    resource: configuredResource,
                    tokenEndpoint: tokenEndpoint.toString(),
                    revocationEndpoint,
                };
                return grant.access_token;
            }
        } catch {
            // A failed or invalid refresh starts a fresh authorization transaction.
        }
        refreshSession = undefined;
        sessionStorage.removeItem(TOKEN_KEY);
    }
    if (transaction && code) {
        const response = await fetch(tokenEndpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'authorization_code',
                resource,
                code,
                client_id: clientId,
                redirect_uri: redirectUri,
                code_verifier: transaction.verifier,
            }),
        });
        const target = new URL(transaction.target);
        if (target.origin !== window.location.origin) throw new Error('Invalid OAuth return target');
        if (target.pathname === '/auth/callback') target.pathname = '/';
        if (!response.ok) {
            const choice = transaction.projectChoice;
            refusedProjectError = choice && (await readProjectChoiceError(response, choice));
            if (!refusedProjectError) throw new Error(`OAuth code exchange failed (${response.status})`);
            // The page the user asked for goes back in the address, without the used code.
            clearAppOAuth();
            window.history.replaceState(window.history.state, '', target);
            throw refusedProjectError;
        }
        const grant: { access_token?: string; token_type?: string; refresh_token?: string } = await response.json();
        if (!grant.access_token || grant.token_type?.toLowerCase() !== 'bearer') throw new Error('Invalid OAuth grant');
        const claims = jwtDecode<AuthTokenPayload & { client_id?: string }>(grant.access_token);
        if (
            claims.iss.replace(/\/+$/, '') !== issuer ||
            claims.client_id !== clientId ||
            claims.exp <= Date.now() / 1000
        ) {
            throw new Error('OAuth grant does not match this application');
        }
        if (Env.projectPicker) claimScopeSelections(claims.sub);
        if (transaction.projectChoice) {
            const own = resolveAuthSelection(target);
            const sent = transaction.projectChoice;
            if (own.accountId !== sent.accountId || own.projectId !== sent.projectId) {
                // The project came from what another user left in this browser. That is dropped now, so ask again with
                // what this user requested.
                clearAppOAuth();
                window.history.replaceState(window.history.state, '', target);
                return acquireToken();
            }
        }
        sessionStorage.setItem(
            TOKEN_KEY,
            JSON.stringify({
                token: grant.access_token,
                clientId,
                issuer,
                resource: configuredResource,
                defaultProject:
                    Env.projectPicker &&
                    !transaction.projectChoice &&
                    !!claims.project &&
                    resolveAuthSelection(target).projectId !== claims.project.id,
            }),
        );
        refreshSession =
            config.offlineAccess && grant.refresh_token
                ? {
                      token: grant.refresh_token,
                      clientId,
                      issuer,
                      resource: configuredResource,
                      tokenEndpoint: tokenEndpoint.toString(),
                      revocationEndpoint,
                  }
                : undefined;
        if (claims.account?.id) target.searchParams.set('a', claims.account.id);
        else target.searchParams.delete('a');
        if (claims.project?.id) target.searchParams.set('p', claims.project.id);
        else target.searchParams.delete('p');
        window.history.replaceState(window.history.state, '', target);
        return grant.access_token;
    }
    // Only a callback can skip discovery, and a callback has returned above.
    if (!authorize) throw new Error('OAuth authorization endpoint unavailable');
    let scopes = config.scopes;
    if (clientId.startsWith('https://')) {
        const document = await (clientDocument ?? fetchClientDocument(clientId));
        if (!document.redirect_uris?.includes(redirectUri))
            throw new Error('Application CIMD does not allow this callback');
        scopes ??= document.scope ? document.scope.split(/\s+/) : ['openid', 'profile'];
    } else if (!config.useClientDefaultScopes) {
        scopes ??= ['openid', 'profile'];
    }
    // Left undefined only for a registered client that asked for its registered default scopes: the request then
    // names none, and the authorization server grants those.
    const explicitScope =
        current.searchParams.has('a') || current.searchParams.has('p')
            ? {
                  accountId: current.searchParams.get('a') ?? undefined,
                  projectId: current.searchParams.get('p') ?? undefined,
              }
            : Env.defaultAuthSelection;
    const verifier = randomValue();
    const next: Transaction = {
        state: randomValue(),
        verifier,
        clientId,
        redirectUri,
        issuer,
        resource: configuredResource,
        target: current.toString(),
        rememberedScope:
            accountId && explicitScope?.projectId === undefined && (!explicitScope?.accountId || projectId)
                ? { accountId, projectId }
                : undefined,
        retryScope: explicitScope?.accountId ? { accountId: explicitScope.accountId } : undefined,
        projectChoice: choosesProject ? { accountId, projectId } : undefined,
        created: Date.now(),
        discovered: { tokenEndpoint: tokenEndpoint.toString(), revocationEndpoint, resource },
    };
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    authorize.searchParams.set('client_id', clientId);
    authorize.searchParams.set('redirect_uri', redirectUri);
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('resource', resource);
    authorize.searchParams.set('state', next.state);
    authorize.searchParams.set('code_challenge_method', 'S256');
    authorize.searchParams.set('code_challenge', base64url(new Uint8Array(digest)));
    if (scopes) {
        authorize.searchParams.set(
            'scope',
            (config.offlineAccess
                ? [...new Set([...scopes, 'offline_access'])]
                : scopes.filter((s) => s !== 'offline_access')
            ).join(' '),
        );
    }
    if (accountId) authorize.searchParams.set('account_id', accountId);
    if (projectId) authorize.searchParams.set('project_id', projectId);
    if (choosesProject) authorize.searchParams.set('project_selection', 'true');
    setUiLocales(authorize);
    sessionStorage.setItem(TRANSACTION_KEY, JSON.stringify(next));
    markCentralAuthRoundTripStarted();
    window.location.replace(authorize.toString());
    return new Promise(() => {});
}

export interface AppOAuthLoginOptions {
    /**
     * Whether a login may ask the user to choose a project when `Env.projectPicker` is on. Off on a page that has its
     * own project choice. Later calls of the page keep the last value.
     */
    offerProjectChoice?: boolean;
}

export function getAppOAuthToken(forceRefresh = false, options: AppOAuthLoginOptions = {}): Promise<string> {
    offerProjectChoice = options.offerProjectChoice ?? offerProjectChoice;
    pending ??= acquireToken(forceRefresh).finally(() => {
        pending = undefined;
    });
    return pending;
}

export function isAppOAuthLoginPending(): boolean {
    return usesAppOAuth();
}
export const startAppOAuthLogin = getAppOAuthToken;

export async function revokeAppOAuthSession(): Promise<void> {
    const cached = refreshSession;
    clearAppOAuth();
    if (!cached) return;
    const revoke = validatedEndpointUrl(cached.revocationEndpoint ?? cached.tokenEndpoint);
    if (cached.revocationEndpoint === undefined) revoke.pathname = revoke.pathname.replace(/\/token$/, '/revoke');
    await fetch(revoke, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            client_id: cached.clientId,
            token: cached.token,
            token_type_hint: 'refresh_token',
        }),
    });
}
