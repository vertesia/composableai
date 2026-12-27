import { REQUESTED_SCOPE_UNAVAILABLE_ERROR_CODE } from '@vertesia/common';
import { Env } from '@vertesia/ui/env';
import { onAuthStateChanged } from 'firebase/auth';
import { jwtDecode } from 'jwt-decode';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { takeAuthReturnHash } from './auth/authState';
import {
    AuthenticationServiceError,
    CredentialError,
    getComposableToken,
    InviteRequiredError,
    NoAccessibleAccountError,
    ProjectSelectionRequiredError,
    RequestedScopeUnavailableError,
    RestrictedEnvironmentError,
    resolveAuthSelection,
    UserNotFoundError,
} from './auth/composable';
import { buildCentralAuthRedirectUrl, redirectToCentralAuth, shouldRedirectToCentralAuth } from './auth/domainRouting';
import { getFederatedToken, setFederatedProject, usesFederatedAuth } from './auth/federated';
import { getFirebaseAuth } from './auth/firebase';
import { usesGatewaySession } from './auth/gateway';
import { getAppOAuthToken, usesAppOAuth } from './auth/oauth';
import { completeOidcSignIn, getOidcIdToken, usesOidcSignIn } from './auth/oidc';
import { useAuthState } from './auth/useAuthState';
import { claimScopeSelections } from './scopeSelection';
import { UserSession, UserSessionContext } from './UserSession';

/** Removes the `#token=…&state=…` handoff, putting back the hash of the page that started the round-trip. */
function clearAuthHash() {
    const url = new URL(window.location.href);
    const returnHash = takeAuthReturnHash();
    url.hash = returnHash ? `#${returnHash}` : '';
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    // Tabs that already read the (handoff) hash pick their tab up from this.
    if (returnHash) window.dispatchEvent(new HashChangeEvent('hashchange'));
}

// Re-exported from its new home in ./auth/domainRouting, which the token layer can import without
// a cycle -- it renews an expired Central Auth session through the same URL.
export { buildCentralAuthRedirectUrl };

export function sanitizeRejectedScopeUrl(
    currentUrl: URL,
    error: RequestedScopeUnavailableError,
    clearHash = false,
): URL {
    const sanitizedUrl = new URL(currentUrl);
    const urlAccountId = sanitizedUrl.searchParams.get('a') ?? undefined;
    const urlProjectId = sanitizedUrl.searchParams.get('p') ?? undefined;

    if (urlAccountId && urlProjectId && urlAccountId === error.accountId && urlProjectId === error.projectId) {
        sanitizedUrl.searchParams.delete('a');
        sanitizedUrl.searchParams.delete('p');
        error.requestedScope = 'project';
        error.selectorSource = 'url';
    } else if (urlProjectId && urlProjectId === error.projectId) {
        sanitizedUrl.searchParams.delete('p');
        error.requestedScope = 'project';
        error.selectorSource = 'url';
    } else if (urlAccountId && urlAccountId === error.accountId) {
        sanitizedUrl.searchParams.delete('a');
        error.requestedScope = 'account';
        error.selectorSource = 'url';
    } else {
        error.requestedScope = error.projectId ? 'project' : 'account';
        error.selectorSource = 'persisted';
    }

    if (clearHash) sanitizedUrl.hash = '';
    error.recoveryUrl = sanitizedUrl.toString();
    return sanitizedUrl;
}

/** The user an identity token stands for. */
function subjectOf(identityToken: string): string | undefined {
    try {
        return jwtDecode(identityToken).sub;
    } catch {
        return undefined;
    }
}

interface UserSessionProviderProps {
    children: ReactNode | ReactNode[];
    loadOnboardingStatus?: boolean;
    /**
     * Whether the sign-in may ask the user to choose a project when `Env.projectPicker` is on. Turn it off on a page
     * that has its own project choice: its session then opens in the default project, which is not remembered.
     */
    offerProjectChoice?: boolean;
}
export function UserSessionProvider({
    children,
    loadOnboardingStatus = false,
    offerProjectChoice = true,
}: UserSessionProviderProps) {
    const hashParams = new URLSearchParams(location.hash.substring(1));
    const token = hashParams.get('token');
    const state = hashParams.get('state');
    const [session, setSession] = useState<UserSession>(new UserSession());
    const { verifyState, clearState } = useAuthState();
    const hasInitiatedAuthRef = useRef(false);
    const authFlowRef = useRef<(() => undefined | (() => void)) | undefined>(undefined);

    const clearRejectedUrlScope = (error: RequestedScopeUnavailableError, clearHash = false) => {
        const sanitizedUrl = sanitizeRejectedScopeUrl(new URL(window.location.href), error, clearHash);
        window.history.replaceState(window.history.state, '', sanitizedUrl);
        Env.logger.warn('Sanitized an unavailable authentication scope', {
            vertesia: {
                account_id: error.accountId,
                project_id: error.projectId,
                error_code: REQUESTED_SCOPE_UNAVAILABLE_ERROR_CODE,
                selector_source: error.selectorSource,
                requested_scope: error.requestedScope,
                recovery_action: 'url_sanitized',
            },
        });
    };

    const surfaceAuthError = (error: unknown, clearHash = false): boolean => {
        if (
            !(
                error instanceof RequestedScopeUnavailableError ||
                error instanceof ProjectSelectionRequiredError ||
                error instanceof NoAccessibleAccountError ||
                error instanceof CredentialError ||
                error instanceof AuthenticationServiceError ||
                error instanceof UserNotFoundError ||
                error instanceof RestrictedEnvironmentError
            )
        ) {
            return false;
        }

        if (error instanceof RequestedScopeUnavailableError) {
            clearRejectedUrlScope(error, clearHash);
        } else if (clearHash) {
            clearAuthHash();
        }
        session.isLoading = false;
        session.authError = error;
        setSession(session.clone());
        return true;
    };

    authFlowRef.current = () => {
        // Make this effect idempotent - only run auth flow once
        if (hasInitiatedAuthRef.current) {
            Env.logger.debug('Skipping duplicate auth flow initiation');
            return;
        }
        hasInitiatedAuthRef.current = true;

        Env.logger.debug('Starting auth flow');
        const currentUrl = new URL(window.location.href);
        let { accountId: selectedAccount, projectId: selectedProject } = resolveAuthSelection(currentUrl);
        const tokenOptions = { offerProjectSelection: Env.projectPicker && offerProjectChoice };
        // The remembered project belongs to a user, so it is read again once the sign-in says who this is.
        const identifyUser = (userSub: string | undefined) => {
            if (!Env.projectPicker || !userSub) return;
            claimScopeSelections(userSub);
            ({ accountId: selectedAccount, projectId: selectedProject } = resolveAuthSelection(currentUrl));
        };
        const loginOptions = () => ({
            loadOnboardingStatus,
            rememberScope: !Env.projectPicker || offerProjectChoice || !!selectedProject,
        });
        Env.logger.debug('Selected account and project', {
            vertesia: {
                account_id: selectedAccount,
                project_id: selectedProject,
            },
        });

        if (Env.isLocalDev && Env.devAuthToken) {
            session.setSession = setSession;
            getComposableToken(selectedAccount, selectedProject, Env.devAuthToken)
                .then((res) => {
                    return session.login(res.rawToken).then(() => setSession(session.clone()));
                })
                .catch((err) => {
                    if (surfaceAuthError(err)) return;
                    console.error('Failed to initialize dev auth token', err);
                    Env.logger.error('Failed to initialize dev auth token', {
                        vertesia: {
                            account_id: selectedAccount,
                            project_id: selectedProject,
                            error: err,
                        },
                    });
                    session.isLoading = false;
                    session.authError = err instanceof Error ? err : new Error(String(err));
                    setSession(session.clone());
                });
            return;
        }

        if (usesFederatedAuth()) {
            // The app signed the user in with its own identity provider; its token provider exchanges that
            // provider's token. Vertesia's own sign-in is never started, even when the exchange fails.
            let cancelled = false;
            session.setSession = setSession;
            session.federatedLoginOptions = { loadOnboardingStatus, authMethod: 'federated' };
            setFederatedProject(selectedProject);
            void getFederatedToken()
                .then((token) => session.login(token, session.federatedLoginOptions))
                .then(() => {
                    if (!cancelled) setSession(session.clone());
                })
                .catch((error: unknown) => {
                    if (cancelled) return;
                    session.isLoading = false;
                    session.authError = error instanceof Error ? error : new Error(String(error));
                    setSession(session.clone());
                });
            return () => {
                cancelled = true;
                hasInitiatedAuthRef.current = false;
            };
        }

        if (usesGatewaySession() || usesAppOAuth()) {
            let cancelled = false;
            session.setSession = setSession;
            const initialize = usesGatewaySession()
                ? session.loginGatewaySession()
                : getAppOAuthToken(false, { offerProjectChoice }).then((token) =>
                      session.login(token, {
                          loadOnboardingStatus,
                          rememberScope: !Env.projectPicker || offerProjectChoice,
                          authMethod: 'oauth',
                      }),
                  );
            void initialize
                .then(() => {
                    if (!cancelled) setSession(session.clone());
                })
                .catch((error: unknown) => {
                    if (cancelled || surfaceAuthError(error)) return;
                    session.isLoading = false;
                    session.authError = error instanceof Error ? error : new Error(String(error));
                    setSession(session.clone());
                });
            return () => {
                cancelled = true;
                hasInitiatedAuthRef.current = false;
            };
        }

        if (token && state) {
            session.setSession = setSession;
            const validationError = verifyState(state);
            if (validationError) {
                console.error(`Auth: invalid state: ${validationError}`);
                Env.logger.error(`Invalid state: ${validationError}`, {
                    vertesia: {
                        state: state,
                    },
                });
                clearState();
                clearAuthHash();
                redirectToCentralAuth({ accountId: selectedAccount, projectId: selectedProject });
                return;
            } else {
                clearState();
            }
            identifyUser(subjectOf(token));
            getComposableToken(
                selectedAccount,
                selectedProject,
                token,
                false,
                shouldRedirectToCentralAuth(),
                tokenOptions,
            )
                .then((res) => {
                    return session.login(res.rawToken, loginOptions()).then(() => {
                        setSession(session.clone());
                        clearAuthHash();
                    });
                })
                .catch((err) => {
                    if (surfaceAuthError(err, true)) return;
                    // Studio declined to create this user. Central auth would hand back the same identity, so a
                    // redirect would loop: show the invite-required screen instead.
                    if (err instanceof InviteRequiredError) {
                        clearAuthHash();
                        session.isLoading = false;
                        session.authError = err;
                        setSession(session.clone());
                        return;
                    }

                    console.error('Failed to fetch user token from studio, redirecting to central auth', err);
                    Env.logger.error('Failed to fetch user token from studio, redirecting to central auth', {
                        vertesia: {
                            error: err,
                        },
                    });
                    redirectToCentralAuth({ accountId: selectedAccount, projectId: selectedProject });
                });
            return;
        }

        let cancelled = false;
        let unsubscribe: (() => void) | undefined;

        // The page signs in through the environment's OIDC provider (Env.oidc), served by App Gateway on
        // an application's own host: the shared sign-in screen sends the user there, and the provider
        // returns to OIDC_CALLBACK_PATH on this origin.
        const startOidcAuth = () => {
            session.setSession = setSession;
            void completeOidcSignIn()
                .then(async (completed) => {
                    if (cancelled) return;
                    if (completed) {
                        // The router has already read the callback URL; load the page the sign-in
                        // started from, which finds the ID token this tab now holds.
                        location.replace(window.location.href);
                        return;
                    }
                    const idToken = getOidcIdToken();
                    if (!idToken) {
                        session.client.withAuthCallback(undefined);
                        session.logout();
                        setSession(session.clone());
                        return;
                    }
                    identifyUser(subjectOf(idToken));
                    const res = await getComposableToken(
                        selectedAccount,
                        selectedProject,
                        idToken,
                        false,
                        false,
                        tokenOptions,
                    );
                    await session.login(res.rawToken, loginOptions());
                    if (!cancelled) setSession(session.clone());
                })
                .catch((err: unknown) => {
                    if (cancelled || surfaceAuthError(err)) return;
                    Env.logger.warn('OIDC sign-in failed', {
                        vertesia: { account_id: selectedAccount, project_id: selectedProject, error: err },
                    });
                    session.isLoading = false;
                    session.authError = err instanceof Error ? err : new Error(String(err));
                    setSession(session.clone());
                });
        };

        const startFirebaseOrCentralAuth = () => {
            if (cancelled) return;
            // A missing/expired host token must not upgrade an embedded app to a full user session.
            if (window.parent !== window && !Env.allowLegacyIframeAuth) {
                session.isLoading = false;
                session.authError = new Error('Embedded authentication requires a valid token from the host.');
                setSession(session.clone());
                return;
            }

            // If the current host is not in the Firebase allowlist, central auth owns sign-in.
            if (!session.isLoggedIn()) {
                Env.logger.debug('Not logged in & no token/state', {
                    vertesia: {
                        account_id: selectedAccount,
                        project_id: selectedProject,
                    },
                });
                if (shouldRedirectToCentralAuth()) {
                    Env.logger.debug('Redirecting to central auth with selection', {
                        vertesia: {
                            account_id: selectedAccount,
                            project_id: selectedProject,
                        },
                    });
                    redirectToCentralAuth({ accountId: selectedAccount, projectId: selectedProject });
                    return; // Don't register onAuthStateChanged listener when redirecting
                }

                Env.logger.debug('Host is in Firebase auth allowlist', {
                    vertesia: {
                        account_id: selectedAccount,
                        project_id: selectedProject,
                    },
                });
            }

            if (usesOidcSignIn()) {
                startOidcAuth();
                return;
            }

            unsubscribe = onAuthStateChanged(getFirebaseAuth(), async (firebaseUser) => {
                if (firebaseUser) {
                    identifyUser(firebaseUser.uid);
                    Env.logger.debug('Successful login with firebase', {
                        vertesia: {
                            account_id: selectedAccount,
                            project_id: selectedProject,
                        },
                    });
                    session.setSession = setSession;
                    await getComposableToken(
                        selectedAccount,
                        selectedProject,
                        undefined,
                        false,
                        shouldRedirectToCentralAuth(),
                        tokenOptions,
                    )
                        .then((res) => {
                            return session.login(res.rawToken, loginOptions()).then(() => setSession(session.clone()));
                        })
                        .catch((err) => {
                            if (surfaceAuthError(err)) return;
                            // A customer-domain user without an invite is an expected sign-in outcome, already
                            // logged at warn where the 403 is received.
                            const inviteRequired =
                                err instanceof Error &&
                                err.message === 'Customer-domain user requires an invite to join';
                            if (!inviteRequired) {
                                console.error('Unexpected failure while fetching a user token', err);
                                Env.logger.error('Unexpected failure while fetching a user token', {
                                    vertesia: { account_id: selectedAccount, project_id: selectedProject, error: err },
                                });
                            }
                            session.logout();
                            session.isLoading = false;
                            session.authError = err;
                            setSession(session.clone());
                        });
                } else {
                    // anonymous user
                    Env.logger.debug('Using anonymous user', {
                        vertesia: {
                            account_id: selectedAccount,
                            project_id: selectedProject,
                        },
                    });
                    session.client.withAuthCallback(undefined);
                    session.logout();
                    setSession(session.clone());
                }
            });
        };

        if (Env.authTokenProvider) {
            session.setSession = setSession;
            void Env.authTokenProvider()
                .then(async (injectedToken) => {
                    if (cancelled) return;
                    if (!injectedToken) {
                        startFirebaseOrCentralAuth();
                        return;
                    }
                    const res = await getComposableToken(
                        selectedAccount,
                        selectedProject,
                        injectedToken,
                        false,
                        shouldRedirectToCentralAuth(),
                    );
                    await session.login(res.rawToken, { loadOnboardingStatus });
                    if (!cancelled) setSession(session.clone());
                })
                .catch((err: unknown) => {
                    if (cancelled) return;
                    if (surfaceAuthError(err)) return;
                    console.warn('Auth: failed to initialize injected auth token', err);
                    Env.logger.warn('Failed to initialize injected auth token', {
                        vertesia: {
                            account_id: selectedAccount,
                            project_id: selectedProject,
                            error: err,
                        },
                    });
                    session.isLoading = false;
                    session.authError = err instanceof Error ? err : new Error(String(err));
                    setSession(session.clone());
                });
            return () => {
                cancelled = true;
                hasInitiatedAuthRef.current = false;
                unsubscribe?.();
            };
        }

        startFirebaseOrCentralAuth();
        return () => {
            cancelled = true;
            hasInitiatedAuthRef.current = false;
            unsubscribe?.();
        };
    };

    useEffect(() => {
        return authFlowRef.current?.();
    }, []);

    return <UserSessionContext.Provider value={session}>{children}</UserSessionContext.Provider>;
}
