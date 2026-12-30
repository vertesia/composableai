import { decodeJWT, VertesiaClient } from '@vertesia/client';
import type { AuthTokenPayload } from '@vertesia/common';
import { Env } from '@vertesia/ui/env';
import { createContext, useContext } from 'react';

import { getComposableToken, RequestedScopeUnavailableError } from './auth/composable';
import { authReturnUrl, centralAuthUrl, mountRootUrl, shouldRedirectToCentralAuth } from './auth/domainRouting';
import {
    clearFederatedSession,
    FederatedSignOutIncompleteError,
    getFederatedToken,
    onFederatedSessionEnded,
    startFederatedSignIn,
} from './auth/federated';
import { getFirebaseAuth } from './auth/firebase';
import {
    gatewayFetch,
    gatewayPath,
    loadGatewaySession,
    logoutGatewaySession,
    usesGatewaySession,
} from './auth/gateway';
import { getAppOAuthToken, revokeAppOAuthSession } from './auth/oauth';
import { clearOidcSession, usesOidcSignIn } from './auth/oidc';
import { recordOidcSignOut } from './auth/oidcAutoStart';
import { setUiLocales } from './auth/uiLocales';

import { LastSelectedAccountId_KEY, LastSelectedProjectId_KEY } from './constants';
import { forgetTabScopeSelection, ownsStoredDefaults, rememberScopeSelection } from './scopeSelection';

export { LastSelectedAccountId_KEY, LastSelectedProjectId_KEY };

export interface UserSessionLoginOptions {
    /** Studio-only onboarding; custom apps leave this disabled. */
    loadOnboardingStatus?: boolean;
    authMethod?: SessionAuthMethod;
    /** Make the token's project the one the next load opens. Off when nobody chose it. */
    rememberScope?: boolean;
}

/** Where the session's Vertesia token comes from: STS issuance, the app's OAuth client, or a federation exchange. */
type SessionAuthMethod = 'token' | 'oauth' | 'federated';

/** The address without the account and project it names. */
function withoutSelection(url: URL): URL {
    url.searchParams.delete('a');
    url.searchParams.delete('p');
    return url;
}

/**
 * Where the auth app returns after a sign-out. With the project picker, the next user must not inherit the project of
 * the one who left as if they had asked for it.
 */
function signedOutReturnUrl(): URL {
    return Env.projectPicker ? withoutSelection(authReturnUrl()) : authReturnUrl();
}

class UserSession {
    private authMethod: SessionAuthMethod = 'token';
    isLoading = true;
    client: VertesiaClient;
    authError?: Error;
    authToken?: AuthTokenPayload;
    setSession?: (session: UserSession) => void;
    lastSelectedAccount?: string | null;
    lastSelectedProject?: string | null;
    onboardingComplete?: boolean;
    /** How the provider logs a federated session in, so a sign-in from the signed-out page logs in the same way. */
    federatedLoginOptions: UserSessionLoginOptions = { authMethod: 'federated' };

    constructor(client?: VertesiaClient, setSession?: (session: UserSession) => void) {
        if (client) {
            this.client = client;
        } else {
            this.client = new VertesiaClient({
                serverUrl: usesGatewaySession()
                    ? `${window.location.origin}${gatewayPath('/__appgen/session/studio')}`
                    : Env.endpoints.studio,
                storeUrl: usesGatewaySession()
                    ? `${window.location.origin}${gatewayPath('/__appgen/session/store')}`
                    : Env.endpoints.zeno,
                tokenServerUrl: Env.endpoints.sts,
                fetch: usesGatewaySession() ? gatewayFetch : undefined,
            });
        }

        if (setSession) {
            this.setSession = setSession;
        }

        this.logout = this.logout.bind(this);
        this.signOut = this.signOut.bind(this);
    }

    get store() {
        return this.client.store;
    }

    get user() {
        //compatibility
        return this.authToken;
    }

    get account() {
        //compatibility
        return this.authToken?.account;
    }

    get project() {
        return this.authToken?.project;
    }

    get accounts() {
        //compatibility
        return this.authToken?.accounts;
    }

    get authCallback() {
        return this.rawAuthToken.then((token) => `Bearer ${token}`);
    }

    get rawAuthToken() {
        if (this.authMethod === 'oauth') return getAppOAuthToken();
        if (this.authMethod === 'federated') {
            // The app's provider session can change under this page, for example when another tab signs in as
            // someone else: check each renewed token before anything is sent with it.
            return getFederatedToken().then((token) => {
                this.adoptToken(token);
                return token;
            });
        }
        if (usesGatewaySession())
            return Promise.reject(new Error('Gateway session credentials are not available to application JavaScript'));
        return this.renewToken().then((token) => {
            this.adoptToken(token);
            return token;
        });
    }

    /** The session's token, renewed when it is about to expire or when `forceRefresh` asks for it. */
    private async renewToken(forceRefresh = false): Promise<string> {
        try {
            const res = await getComposableToken(undefined, undefined, undefined, forceRefresh);
            if (!res?.rawToken) throw new Error('No token available');
            return res.rawToken;
        } catch (error: unknown) {
            if (Env.projectPicker && this.authToken && error instanceof RequestedScopeUnavailableError) {
                this.reloadAfterLostAccess(this.authToken);
            }
            throw error;
        }
    }

    /**
     * The user lost access to the project of this session. Load the page again as a request for that same project: the
     * sign-in then says it is unavailable and offers the others, instead of opening one the user did not choose.
     */
    private reloadAfterLostAccess({ account, project }: AuthTokenPayload) {
        Env.logger.warn('Access to the session project was lost; reloading to choose another', {
            vertesia: { account_id: account.id, project_id: project?.id },
        });
        const url = new URL(window.location.href);
        url.searchParams.set('a', account.id);
        if (project) url.searchParams.set('p', project.id);
        else url.searchParams.delete('p');
        window.history.replaceState(window.history.state, '', url);
        location.reload();
    }

    /**
     * Adopt a token refreshed for this session. A token for another user, account or project means the
     * session moved under the rendered view, which would then mix data from both or send this view's
     * requests as someone else: reload so the view starts over as one user in one scope, and fail the
     * call so nothing is sent with the other token.
     */
    private adoptToken(token: string): AuthTokenPayload {
        const next = decodeJWT(token);
        const current = this.authToken;
        // An account-only session gaining a project rendered no project data, so it has nothing to mix.
        // With the project picker, nobody chose that project: the page load opens the only one or asks.
        const projectChanged = (!!current?.project || Env.projectPicker) && current?.project?.id !== next.project?.id;
        const userChanged = !!current && current.sub !== next.sub;
        if (current && (userChanged || current.account?.id !== next.account?.id || projectChanged)) {
            Env.logger.warn('Auth token user or scope changed under the session; reloading', {
                vertesia: {
                    user_changed: userChanged,
                    account_id: current.account?.id,
                    project_id: current.project?.id,
                    next_account_id: next.account?.id,
                    next_project_id: next.project?.id,
                },
            });
            if (userChanged && Env.projectPicker) {
                // The address names the previous user's project, which this user never asked for.
                window.history.replaceState(window.history.state, '', withoutSelection(new URL(window.location.href)));
            }
            location.reload();
            throw new Error('The session user, account or project changed; reloading');
        }
        this.authToken = next;
        return next;
    }

    /**
     * Force a fresh Vertesia JWT from STS, bypassing the in-memory cache.
     * Use this when the current token's claims (e.g. `apps`) are suspected
     * stale — STS recomputes the `apps` claim from ACEs on every issuance.
     */
    async refreshAuthToken(): Promise<AuthTokenPayload> {
        if (usesGatewaySession()) {
            const payload = await this.loginGatewaySession();
            this.setSession?.(this.clone());
            return payload;
        }
        if (this.authMethod === 'oauth') {
            this.authToken = decodeJWT(await getAppOAuthToken(true));
            this.setSession?.(this.clone());
            return this.authToken;
        }
        if (this.authMethod === 'federated') {
            const payload = this.adoptToken(await getFederatedToken(true));
            this.setSession?.(this.clone());
            return payload;
        }
        const payload = this.adoptToken(await this.renewToken(true));
        this.setSession?.(this.clone());
        return payload;
    }

    signOut() {
        //compatibility
        this.logout();
    }

    /**
     * Sign in from the signed-out page: start the app's sign-in and, when it completes in the page (a popup, or a
     * provider SDK that signs in without leaving it), exchange its token and log in. A redirect sign-in leaves the
     * page, and the provider logs the user in when the app loads again.
     */
    async signInFederated(): Promise<void> {
        if (!(await startFederatedSignIn())) return;
        try {
            const token = await getFederatedToken(true);
            await this.login(token, this.federatedLoginOptions);
        } catch (error: unknown) {
            this.isLoading = false;
            this.authError = error instanceof Error ? error : new Error(String(error));
        }
        this.setSession?.(this.clone());
    }

    /** Drop the federated session's token and user. `error` is what the sign-in screen shows; none on sign-out. */
    private endFederatedSession(error: Error | undefined) {
        clearFederatedSession();
        onFederatedSessionEnded(undefined);
        this.client.withAuthCallback(undefined);
        this.client.withUnauthorizedHandler(undefined);
        this.authToken = undefined;
        this.authError = error;
        this.isLoading = false;
        Env.onLogout?.();
        this.setSession?.(this.clone());
    }

    getAccount() {
        return this.authToken?.account;
    }

    async login(token: string, options: UserSessionLoginOptions = {}) {
        // Bind credential lookup to the completed login, not the transient URL hash/state.
        this.authMethod = options.authMethod ?? 'token';
        this.authError = undefined;
        this.isLoading = false;
        this.client.withAuthCallback(() => this.authCallback);
        // A federated token can expire between the check before a request and the server reading it, for
        // example on a slow clock: renew it once and replay the request instead of failing.
        // Only a federated login installs the handler, and its logout removes it, so other logins leave the
        // client as they found it.
        if (this.authMethod === 'federated') {
            // The renewed token is checked like any other, so a replay is never sent as another user.
            this.client.withUnauthorizedHandler(() =>
                getFederatedToken(true).then((renewed) => {
                    this.adoptToken(renewed);
                    return true;
                }),
            );
            // A refused renewal ends this session, so no later request keeps asking for a token.
            onFederatedSessionEnded((error) => this.endFederatedSession(error));
        }
        this.authToken = decodeJWT(token);
        console.log(
            `Logging in as ${this.authToken?.name} with account ${this.authToken?.account.name} (${this.authToken?.account.id}, and project ${this.authToken?.project?.name} (${this.authToken?.project?.id})`,
        );

        if (options.rememberScope !== false) {
            rememberScopeSelection(this.authToken.account.id, this.authToken.project?.id);
        }
        // notify the host app of the login
        Env.onLogin?.(this.authToken);

        if (options.loadOnboardingStatus) {
            // Not awaited: nothing on the first screen needs it, and waiting held every page's first request back by
            // one round trip. It handles its own errors and publishes the status through setSession when it lands.
            void this.fetchOnboardingStatus();
        }

        return Promise.resolve();
    }

    async loginGatewaySession() {
        // The gateway has already authenticated the token; the UI uses its projected claims directly.
        this.authToken = await loadGatewaySession();
        this.client.withAuthCallback(undefined);
        this.authError = undefined;
        this.isLoading = false;
        Env.onLogin?.(this.authToken);
        return this.authToken;
    }

    isLoggedIn() {
        return !!this.authToken;
    }

    logout() {
        console.log('Logging out');
        if (usesGatewaySession()) {
            void logoutGatewaySession()
                .then(() => {
                    this.authToken = undefined;
                    this.authError = undefined;
                    this.isLoading = false;
                    Env.onLogout?.();
                    this.setSession?.(this.clone());
                })
                .catch((error: unknown) => {
                    this.authError = error instanceof Error ? error : new Error(String(error));
                    this.setSession?.(this.clone());
                });
            return;
        }

        if (this.authMethod === 'federated') {
            // The identity provider session is the app's: drop the Vertesia token and let the app end it. If the
            // app cannot, its session could sign the user straight back in: say so, and offer to sign out again.
            this.endFederatedSession(undefined);
            void Promise.resolve(Env.federation?.onSignOut?.()).catch((error: unknown) => {
                Env.logger.warn('Federated sign-out hook failed', { vertesia: { error } });
                if (this.authToken) return;
                this.authError = new FederatedSignOutIncompleteError(error);
                this.setSession?.(this.clone());
            });
            return;
        }

        if (this.authMethod === 'oauth') {
            void revokeAppOAuthSession()
                .catch(() => undefined)
                .finally(() => {
                    const logoutUrl = new URL(centralAuthUrl());
                    logoutUrl.pathname = '/logout';
                    logoutUrl.searchParams.set('redirect_uri', signedOutReturnUrl().toString());
                    setUiLocales(logoutUrl);
                    location.replace(logoutUrl.toString());
                });
            this.client.withAuthCallback(undefined);
            this.authToken = undefined;
            this.authError = undefined;
            this.isLoading = false;
            Env.onLogout?.();
            this.setSession?.(this.clone());
            return;
        }

        if (usesOidcSignIn()) {
            // Forget the provider's ID token in this tab. The provider's own session outlives it, so the
            // sign-in page then waits for a click rather than signing the user straight back in.
            const wasLoggedIn = !!this.authToken;
            if (wasLoggedIn) {
                clearOidcSession();
                recordOidcSignOut();
            }
            this.authError = undefined;
            this.isLoading = false;
            this.authToken = undefined;
            this.setSession = undefined;
            this.client.withAuthCallback(undefined);
            if (wasLoggedIn) {
                location.replace(mountRootUrl().toString());
            }
            return;
        }

        if (shouldRedirectToCentralAuth()) {
            // Redirect to central auth for logout
            // Central auth will handle Firebase logout
            console.log('Using central auth logout');
            this.authError = undefined;
            this.isLoading = false;
            this.authToken = undefined;
            this.setSession = undefined;
            this.client.withAuthCallback(undefined);

            const logoutUrl = new URL(centralAuthUrl());
            logoutUrl.pathname = '/logout';
            logoutUrl.searchParams.set('redirect_uri', signedOutReturnUrl().toString());
            setUiLocales(logoutUrl);
            location.replace(logoutUrl.toString());
        } else {
            // Use Firebase logout directly
            console.log('Using Firebase logout');
            const wasLoggedIn = !!this.authToken;
            if (this.authToken) {
                void getFirebaseAuth().signOut();
            }
            this.authError = undefined;
            this.isLoading = false;
            this.authToken = undefined;
            this.setSession = undefined;
            this.client.withAuthCallback(undefined);
            // Navigate to the app root to avoid React rendering errors when
            // unmounting deeply nested route components during logout.
            // Use the mount root (not bare '/') so a gateway-mounted app stays
            // on its mount. Only navigate if user was actually logged in to
            // avoid an infinite reload loop on fresh/incognito sessions.
            if (wasLoggedIn) {
                location.replace(mountRootUrl().toString());
            }
        }
    }

    async switchAccount(targetAccountId: string) {
        if (ownsStoredDefaults()) {
            localStorage.setItem(LastSelectedAccountId_KEY, targetAccountId);
            if (this?.account && this.project) {
                localStorage.setItem(`${LastSelectedProjectId_KEY}-${this.account.id}`, this.project.id);
            } else if (this?.account) {
                localStorage.removeItem(`${LastSelectedProjectId_KEY}-${this.account.id}`);
            }
        }
        // The next load picks the target account's last project, not this tab's current one.
        forgetTabScopeSelection();

        const url = mountRootUrl();
        url.searchParams.set('a', targetAccountId);
        window.location.replace(url.toString());
    }

    async switchProject(targetProjectId: string) {
        if (this.account) {
            rememberScopeSelection(this.account.id, targetProjectId);
        }

        const url = mountRootUrl();
        if (this.account?.id) {
            url.searchParams.set('a', this.account.id);
        }
        url.searchParams.set('p', targetProjectId);
        window.location.replace(url.toString());
    }

    async fetchAccounts() {
        return this.client.accounts
            .list()
            .then((accounts) => {
                if (!this.authToken) {
                    throw new Error('No token available');
                }
                this.authToken.accounts = accounts;
                this.setSession?.(this.clone());
            })
            .catch((err) => {
                console.error('Failed to fetch accounts', err);
                throw err;
            });
    }

    async fetchProjects(accountId: string) {
        return this.client.projects
            .list([accountId])
            .then((projects) => {
                if (!this.authToken) {
                    throw new Error('No token available');
                }
                this.authToken = {
                    ...this.authToken,
                    accounts: this.authToken.accounts?.map((account) => {
                        if (account.id === accountId) {
                            return {
                                ...account,
                                projects: projects.filter((project) => project.account === accountId),
                            };
                        }
                        return account;
                    }),
                };
                this.setSession?.(this.clone());
            })
            .catch((err) => {
                console.error('Failed to fetch projects', err);
                throw err;
            });
    }

    async fetchOnboardingStatus(): Promise<boolean> {
        if (!this.project?.id) {
            return false;
        }
        if (this.onboardingComplete) {
            console.log('Onboarding already completed');
            return false;
        }
        const previousStatus = this.onboardingComplete;
        try {
            const onboarding = await this.client.account.onboardingProgress();
            this.onboardingComplete = Object.values(onboarding).every((value) => value === true);
            if (previousStatus !== this.onboardingComplete) {
                this.setSession?.(this.clone());
            }
            return previousStatus === false && this.onboardingComplete;
        } catch (error) {
            console.error('Error fetching onboarding status:', error);
            this.onboardingComplete = false;
            if (previousStatus !== this.onboardingComplete) {
                this.setSession?.(this.clone());
            }
        }
        return false;
    }

    clone() {
        const session = new UserSession(this.client);
        session.isLoading = this.isLoading;
        session.authError = this.authError;
        session.authToken = this.authToken;
        session.authMethod = this.authMethod;
        session.setSession = this.setSession;
        session.lastSelectedAccount = this.lastSelectedAccount;
        session.switchAccount = this.switchAccount;
        session.onboardingComplete = this.onboardingComplete;
        session.federatedLoginOptions = this.federatedLoginOptions;
        return session;
    }
}

const UserSessionContext = createContext<UserSession | undefined>(undefined);

export function useUserSession() {
    const session = useContext(UserSessionContext);

    if (!session) {
        throw new Error('useUserSession must be used within a UserSessionProvider');
    }
    return session;
}

export { UserSession, UserSessionContext };
