import type { VertesiaClient } from '@vertesia/client';
import { type AuthTokenPayload, PrincipalType } from '@vertesia/common';
import { Env } from '@vertesia/ui/env';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LANGUAGE_STORAGE_KEY } from '../i18n/rtl.js';
import * as composable from './auth/composable';
import * as domainRouting from './auth/domainRouting';
import {
    clearFederatedSession,
    FederatedSignInRequiredError,
    FederatedSignOutIncompleteError,
    getFederatedToken,
} from './auth/federated';
import * as oauth from './auth/oauth';
import { UserSession } from './UserSession';

afterEach(() => vi.restoreAllMocks());

const projectToken: AuthTokenPayload = {
    sub: 'test-user',
    name: 'Test User',
    type: PrincipalType.User,
    account: { id: 'test-account', name: 'Test Account' },
    account_roles: [],
    accounts: [],
    project: { id: 'test-project', name: 'Test Project', account: 'test-account' },
    apps: [],
    iss: 'https://auth.example.com',
    aud: 'test-client',
    exp: 4102444800,
};

function encodeToken(payload: AuthTokenPayload): string {
    return `${btoa(JSON.stringify({ alg: 'none' }))}.${btoa(JSON.stringify(payload))}.`;
}

function createSession(onboardingProgress: () => Promise<Record<string, boolean>>) {
    const client = {
        account: { onboardingProgress },
        withAuthCallback: vi.fn(),
    } as unknown as VertesiaClient;
    const setSession = vi.fn<(session: UserSession) => void>();
    const session = new UserSession(client, setSession);
    session.authToken = { ...projectToken };
    return { session, setSession };
}

describe('UserSession.fetchOnboardingStatus', () => {
    it.each(['token', 'oauth'] as const)(
        'does not load Studio onboarding for a default %s login',
        async (authMethod) => {
            const onboardingProgress = vi.fn(async () => ({ project_created: true }));
            const { session } = createSession(onboardingProgress);
            await session.login(encodeToken(projectToken), { authMethod });
            expect(onboardingProgress).not.toHaveBeenCalled();
            expect(session.onboardingComplete).toBeUndefined();
        },
    );
    it('skips onboarding before authentication without publishing a status', async () => {
        const onboardingProgress = vi.fn(async () => ({ project_created: true }));
        const { session, setSession } = createSession(onboardingProgress);
        session.authToken = undefined;

        await expect(session.fetchOnboardingStatus()).resolves.toBe(false);
        expect(onboardingProgress).not.toHaveBeenCalled();
        expect(session.onboardingComplete).toBeUndefined();
        expect(setSession).not.toHaveBeenCalled();
    });

    it('defers onboarding during account-only login and loads it after project selection', async () => {
        const onboardingProgress = vi.fn(async () => ({ project_created: true }));
        const { session, setSession } = createSession(onboardingProgress);

        await session.login(encodeToken({ ...projectToken, project: undefined }), { loadOnboardingStatus: true });
        expect(onboardingProgress).not.toHaveBeenCalled();
        expect(session.onboardingComplete).toBeUndefined();
        expect(setSession).not.toHaveBeenCalled();

        await session.login(encodeToken(projectToken), { loadOnboardingStatus: true });
        expect(onboardingProgress).toHaveBeenCalledOnce();
        await vi.waitFor(() => expect(session.onboardingComplete).toBe(true));
        expect(setSession).toHaveBeenCalledOnce();
    });

    it('does not hold the login back while onboarding loads', async () => {
        let answer: (progress: Record<string, boolean>) => void = () => {};
        const onboardingProgress = vi.fn(
            () =>
                new Promise<Record<string, boolean>>((resolve) => {
                    answer = resolve;
                }),
        );
        const { session, setSession } = createSession(onboardingProgress);

        await session.login(encodeToken(projectToken), { loadOnboardingStatus: true });
        expect(onboardingProgress).toHaveBeenCalledOnce();
        expect(session.onboardingComplete).toBeUndefined();

        answer({ project_created: true });
        await vi.waitFor(() => expect(session.onboardingComplete).toBe(true));
        expect(setSession).toHaveBeenCalledOnce();
    });

    it('does not replace the session when an incomplete status is unchanged', async () => {
        const { session, setSession } = createSession(async () => ({ project_created: false }));
        session.onboardingComplete = false;

        await expect(session.fetchOnboardingStatus()).resolves.toBe(false);
        expect(setSession).not.toHaveBeenCalled();
    });

    it('updates the session and reports when onboarding becomes complete', async () => {
        const { session, setSession } = createSession(async () => ({ project_created: true }));
        session.onboardingComplete = false;

        await expect(session.fetchOnboardingStatus()).resolves.toBe(true);
        expect(setSession).toHaveBeenCalledOnce();
        expect(setSession.mock.calls[0]?.[0]?.onboardingComplete).toBe(true);
    });

    it('publishes the initial incomplete status without reporting completion', async () => {
        const { session, setSession } = createSession(async () => ({ project_created: false }));

        await expect(session.fetchOnboardingStatus()).resolves.toBe(false);
        expect(setSession).toHaveBeenCalledOnce();
        expect(setSession.mock.calls[0]?.[0]?.onboardingComplete).toBe(false);
    });
});

describe('UserSession.signOut', () => {
    it('keeps the receiver when used as a callback, including cloned sessions', () => {
        const { session } = createSession(async () => ({}));
        const clone = session.clone();
        const logout = vi.spyOn(session, 'logout').mockImplementation(() => undefined);
        const cloneLogout = vi.spyOn(clone, 'logout').mockImplementation(() => undefined);
        const { signOut } = session;
        const { signOut: signOutClone } = clone;

        signOut();
        expect(logout).toHaveBeenCalledOnce();
        expect(cloneLogout).not.toHaveBeenCalled();
        signOutClone();
        expect(cloneLogout).toHaveBeenCalledOnce();
        expect(logout).toHaveBeenCalledOnce();
    });
});

describe('UserSession credential provider', () => {
    it('keeps the accepted token session after the fragment state is consumed', async () => {
        const rawToken = encodeToken(projectToken);
        vi.spyOn(composable, 'getComposableToken').mockResolvedValue({ rawToken, token: projectToken, error: false });
        const acquireOAuth = vi.spyOn(oauth, 'getAppOAuthToken').mockResolvedValue('oauth-token');
        // OAuth is configured again after the one-time fragment nonce is cleared.
        vi.spyOn(oauth, 'usesAppOAuth').mockReturnValue(true);
        const { session } = createSession(async () => ({}));
        await session.login(rawToken, { loadOnboardingStatus: false });

        await expect(session.authCallback).resolves.toBe(`Bearer ${rawToken}`);
        await expect(session.clone().authCallback).resolves.toBe(`Bearer ${rawToken}`);
        await session.refreshAuthToken();
        expect(acquireOAuth).not.toHaveBeenCalled();
    });

    it('retains OAuth acquisition and refresh for OAuth logins and cloned sessions', async () => {
        const rawToken = encodeToken({ ...projectToken, type: PrincipalType.OAuthAccess });
        const acquireOAuth = vi.spyOn(oauth, 'getAppOAuthToken').mockResolvedValue(rawToken);
        const acquireLegacy = vi.spyOn(composable, 'getComposableToken');
        const { session } = createSession(async () => ({}));
        await session.login(rawToken, { loadOnboardingStatus: false, authMethod: 'oauth' });

        await expect(session.authCallback).resolves.toBe(`Bearer ${rawToken}`);
        await expect(session.clone().authCallback).resolves.toBe(`Bearer ${rawToken}`);
        await session.refreshAuthToken();
        expect(acquireOAuth).toHaveBeenCalledWith(true);
        expect(acquireLegacy).not.toHaveBeenCalled();
    });
});

describe('UserSession token scope', () => {
    function sessionWithRefreshedToken(next: AuthTokenPayload) {
        const rawToken = encodeToken(next);
        vi.spyOn(composable, 'getComposableToken').mockResolvedValue({ rawToken, token: next, error: false });
        const reload = vi.fn();
        vi.stubGlobal('location', { reload });
        const { session } = createSession(async () => ({}));
        return { session, rawToken, reload };
    }

    afterEach(() => vi.unstubAllGlobals());

    it('adopts a refreshed token in the same scope', async () => {
        const { session, rawToken, reload } = sessionWithRefreshedToken({ ...projectToken, exp: 4102444900 });

        await expect(session.rawAuthToken).resolves.toBe(rawToken);
        expect(session.authToken?.exp).toBe(4102444900);
        expect(reload).not.toHaveBeenCalled();
    });

    it.each([
        ['project', { ...projectToken, project: { id: 'other-project', name: 'Other', account: 'test-account' } }],
        ['account', { ...projectToken, account: { id: 'other-account', name: 'Other' } }],
        ['user', { ...projectToken, sub: 'other-user', name: 'Other User' }],
    ])('reloads instead of sending a token for another %s', async (_scope, next) => {
        const { session, reload } = sessionWithRefreshedToken(next);

        await expect(session.rawAuthToken).rejects.toThrow(/changed/);
        expect(reload).toHaveBeenCalledOnce();
        expect(session.authToken?.project?.id).toBe('test-project');
    });

    it('reloads instead of publishing a forced refresh for another project', async () => {
        const next = { ...projectToken, project: { id: 'other-project', name: 'Other', account: 'test-account' } };
        const { session, reload } = sessionWithRefreshedToken(next);

        await expect(session.refreshAuthToken()).rejects.toThrow(/changed/);
        expect(reload).toHaveBeenCalledOnce();
        expect(session.setSession).not.toHaveBeenCalled();
    });

    it('lets an account-only session gain a project without reloading', async () => {
        const { session, reload } = sessionWithRefreshedToken(projectToken);
        session.authToken = { ...projectToken, project: undefined };

        await session.rawAuthToken;
        expect(session.authToken?.project?.id).toBe('test-project');
        expect(reload).not.toHaveBeenCalled();
    });
});

describe('UserSession with the project picker', () => {
    const page = `${window.location.origin}/store/objects?tab=all`;

    function pickerSession() {
        vi.spyOn(Env, 'projectPicker', 'get').mockReturnValue(true);
        const reload = vi.fn();
        vi.stubGlobal('location', { href: page, reload });
        const replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => undefined);
        return { ...createSession(async () => ({})), reload, replaceState };
    }

    afterEach(() => vi.unstubAllGlobals());

    it.each([
        ['a request', (session: UserSession) => session.rawAuthToken],
        ['a forced refresh', (session: UserSession) => session.refreshAuthToken()],
    ])('reloads as a request for the lost project when %s is refused', async (_name, renew) => {
        const lost = new composable.RequestedScopeUnavailableError('https://sts.test', 'project');
        vi.spyOn(composable, 'getComposableToken').mockRejectedValue(lost);
        const { session, reload, replaceState } = pickerSession();

        await expect(renew(session)).rejects.toBe(lost);
        expect(String(replaceState.mock.lastCall?.[2])).toBe(`${page}&a=test-account&p=test-project`);
        expect(reload).toHaveBeenCalledOnce();
    });

    it('does not reload when a renewal fails for another reason', async () => {
        vi.spyOn(composable, 'getComposableToken').mockRejectedValue(new Error('HTTP 503'));
        const { session, reload } = pickerSession();

        await expect(session.rawAuthToken).rejects.toThrow('HTTP 503');
        expect(reload).not.toHaveBeenCalled();
    });

    it('does not adopt a project nobody chose in an account-only session', async () => {
        const rawToken = encodeToken(projectToken);
        vi.spyOn(composable, 'getComposableToken').mockResolvedValue({ rawToken, token: projectToken, error: false });
        const { session, reload } = pickerSession();
        session.authToken = { ...projectToken, project: undefined };

        await expect(session.rawAuthToken).rejects.toThrow(/changed/);
        expect(reload).toHaveBeenCalledOnce();
        expect(session.authToken?.project).toBeUndefined();
    });
});

describe('UserSession when the user of the page changes', () => {
    const { origin } = window.location;
    const page = `${origin}/store/objects?a=test-account&p=test-project&tab=all`;

    function sessionAt(projectPicker: boolean) {
        vi.spyOn(Env, 'projectPicker', 'get').mockReturnValue(projectPicker);
        const location = { href: page, reload: vi.fn(), replace: vi.fn() };
        vi.stubGlobal('location', location);
        const replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => undefined);
        return { ...createSession(async () => ({})), location, replaceState };
    }

    afterEach(() => vi.unstubAllGlobals());

    it.each([
        ['leaves the project out of the return address', true, `${origin}/store/objects?tab=all`],
        ['returns to the same address without the project picker', false, page],
    ])('at a central sign-out, %s', (_name, projectPicker, expected) => {
        vi.spyOn(domainRouting, 'shouldRedirectToCentralAuth').mockReturnValue(true);
        vi.spyOn(domainRouting, 'centralAuthUrl').mockReturnValue('https://auth.example.com');
        const { session, location } = sessionAt(projectPicker);
        vi.stubGlobal('localStorage', { getItem: (key: string) => (key === LANGUAGE_STORAGE_KEY ? 'fr' : null) });

        session.logout();
        const target = new URL(location.replace.mock.lastCall?.[0]);
        expect(target.pathname).toBe('/logout');
        expect(target.searchParams.get('ui_locales')).toBe('fr');
        expect(target.searchParams.get('redirect_uri')).toBe(expected);
    });

    it('asks the central sign-out page for the chosen language after an app sign-in', async () => {
        vi.spyOn(domainRouting, 'centralAuthUrl').mockReturnValue('https://auth.example.com');
        vi.spyOn(oauth, 'revokeAppOAuthSession').mockResolvedValue(undefined);
        const { session, location } = sessionAt(false);
        await session.login(encodeToken(projectToken), { loadOnboardingStatus: false, authMethod: 'oauth' });
        vi.stubGlobal('localStorage', { getItem: (key: string) => (key === LANGUAGE_STORAGE_KEY ? 'fr' : null) });

        session.logout();
        await vi.waitFor(() => expect(location.replace).toHaveBeenCalledOnce());
        const target = new URL(location.replace.mock.lastCall?.[0]);
        expect(target.pathname).toBe('/logout');
        expect(target.searchParams.get('ui_locales')).toBe('fr');
    });

    it("reloads for another user without the previous user's project", async () => {
        const token = { ...projectToken, sub: 'other-user' };
        vi.spyOn(composable, 'getComposableToken').mockResolvedValue({
            rawToken: encodeToken(token),
            token,
            error: false,
        });
        const { session, location, replaceState } = sessionAt(true);

        await expect(session.rawAuthToken).rejects.toThrow(/changed/);
        expect(String(replaceState.mock.lastCall?.[2])).toBe(`${origin}/store/objects?tab=all`);
        expect(location.reload).toHaveBeenCalledOnce();
    });
});

describe('UserSession federated sign-in', () => {
    it('ends the signed-in session when a renewal is refused, without signing out of the provider', async () => {
        const refusal = Object.assign(new Error('invalid_grant'), { requiresSignIn: true, error: 'invalid_grant' });
        const onSignOut = vi.fn();
        const signIn = vi.fn();
        vi.spyOn(Env, 'federation', 'get').mockReturnValue({
            getToken: vi.fn().mockRejectedValue(refusal),
            signIn,
            onSignOut,
        });
        const withAuthCallback = vi.fn();
        const withUnauthorizedHandler = vi.fn();
        const client = { withAuthCallback, withUnauthorizedHandler } as unknown as VertesiaClient;
        const setSession = vi.fn<(session: UserSession) => void>();
        const session = new UserSession(client, setSession);
        await session.login(encodeToken(projectToken), { authMethod: 'federated' });
        expect(withUnauthorizedHandler).toHaveBeenLastCalledWith(expect.any(Function));

        await expect(getFederatedToken(true)).rejects.toBeInstanceOf(FederatedSignInRequiredError);
        expect(session.isLoggedIn()).toBe(false);
        expect(session.authError).toBeInstanceOf(FederatedSignInRequiredError);
        expect(withAuthCallback).toHaveBeenLastCalledWith(undefined);
        expect(withUnauthorizedHandler).toHaveBeenLastCalledWith(undefined);
        expect(setSession.mock.lastCall?.[0].isLoggedIn()).toBe(false);
        expect(signIn).toHaveBeenCalledOnce();
        expect(onSignOut).not.toHaveBeenCalled();
    });
});

describe('UserSession federated identity', () => {
    function federatedClient() {
        const withAuthCallback = vi.fn();
        const withUnauthorizedHandler = vi.fn();
        const client = { withAuthCallback, withUnauthorizedHandler } as unknown as VertesiaClient;
        return { client, withUnauthorizedHandler };
    }

    function federation(...tokens: AuthTokenPayload[]) {
        const getToken = vi.fn();
        for (const token of tokens) {
            getToken.mockResolvedValueOnce({ access_token: encodeToken(token), expires_at: Date.now() + 300_000 });
        }
        return getToken;
    }

    afterEach(() => {
        clearFederatedSession();
        sessionStorage.clear();
        vi.unstubAllGlobals();
    });

    it('never sends or replays a renewed token for another user, and reloads', async () => {
        const reload = vi.fn();
        vi.stubGlobal('location', { reload });
        const otherUser = { ...projectToken, sub: 'other-user', name: 'Other User' };
        // Another tab signed in as someone else: the shared provider session now answers for that user.
        vi.spyOn(Env, 'federation', 'get').mockReturnValue({ getToken: federation(otherUser, otherUser) });
        const { client, withUnauthorizedHandler } = federatedClient();
        const session = new UserSession(client, vi.fn());
        await session.login(encodeToken(projectToken), { authMethod: 'federated' });

        await expect(session.authCallback).rejects.toThrow(/changed/);
        const onUnauthorized = withUnauthorizedHandler.mock.lastCall?.[0] as () => Promise<boolean>;
        await expect(onUnauthorized()).rejects.toThrow(/changed/);
        expect(reload).toHaveBeenCalledTimes(2);
        expect(session.authToken?.sub).toBe('test-user');
    });

    it('signs in from the signed-out page when the app sign-in completes in the page', async () => {
        const getToken = federation(projectToken);
        const signIn = vi.fn().mockResolvedValue(undefined);
        vi.spyOn(Env, 'federation', 'get').mockReturnValue({ getToken, signIn });
        const { client } = federatedClient();
        const setSession = vi.fn<(session: UserSession) => void>();
        const session = new UserSession(client, setSession);
        session.federatedLoginOptions = { authMethod: 'federated' };
        session.authError = new FederatedSignInRequiredError();

        await session.signInFederated();
        expect(signIn).toHaveBeenCalledOnce();
        expect(getToken).toHaveBeenCalledWith(undefined, { forceRefresh: true });
        const published = setSession.mock.lastCall?.[0];
        expect(published?.isLoggedIn()).toBe(true);
        expect(published?.authError).toBeUndefined();
        expect(published?.authToken?.sub).toBe('test-user');
    });

    it('does not exchange when the app sign-in fails', async () => {
        const getToken = federation(projectToken);
        const signIn = vi.fn().mockRejectedValue(new Error('popup blocked'));
        vi.spyOn(Env, 'federation', 'get').mockReturnValue({ getToken, signIn });
        vi.spyOn(Env.logger, 'error').mockImplementation(() => undefined);
        const setSession = vi.fn<(session: UserSession) => void>();
        const session = new UserSession(federatedClient().client, setSession);

        await session.signInFederated();
        expect(getToken).not.toHaveBeenCalled();
        expect(setSession).not.toHaveBeenCalled();
    });

    it('says so when the app could not end its session at sign-out, so the user can sign out again', async () => {
        const onSignOut = vi.fn().mockRejectedValueOnce(new Error('HTTP 503')).mockResolvedValueOnce(undefined);
        vi.spyOn(Env, 'federation', 'get').mockReturnValue({ getToken: federation(projectToken), onSignOut });
        vi.spyOn(Env.logger, 'warn').mockImplementation(() => undefined);
        const setSession = vi.fn<(session: UserSession) => void>();
        const session = new UserSession(federatedClient().client, setSession);
        await session.login(encodeToken(projectToken), { authMethod: 'federated' });

        session.logout();
        expect(session.isLoggedIn()).toBe(false);
        await vi.waitFor(() => expect(session.authError).toBeInstanceOf(FederatedSignOutIncompleteError));
        expect(setSession.mock.lastCall?.[0].authError).toBeInstanceOf(FederatedSignOutIncompleteError);

        // Signing out again from the signed-out page clears the error once the app's sign-out completes.
        session.logout();
        await vi.waitFor(() => expect(onSignOut).toHaveBeenCalledTimes(2));
        await Promise.resolve();
        expect(session.authError).toBeUndefined();
    });
});
