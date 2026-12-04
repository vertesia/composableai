import { cleanup, render, waitFor } from '@testing-library/react';
import { type AuthTokenPayload, PrincipalType } from '@vertesia/common';
import { Env } from '@vertesia/ui/env';
import { useEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { generateAuthState } from './auth/authState';
import { getComposableToken } from './auth/composable';
import { markOAuthInvitationHandoff, readInviteLinkSecret, stashInviteLinkSecret } from './auth/inviteLink';
import { getAppOAuthToken, usesAppOAuth } from './auth/oauth';
import { useUserSession } from './UserSession';
import { UserSessionProvider } from './UserSessionProvider';

// Only the credential exchange boundary is stubbed. Provider selection, nonce consumption,
// session cloning, and the SDK authorization callback run together.
vi.mock('./auth/composable', async (original) => ({
    ...(await original<typeof import('./auth/composable')>()),
    getComposableToken: vi.fn(),
}));
vi.mock('./auth/oauth', async (original) => {
    const oauth = await original<typeof import('./auth/oauth')>();
    return { ...oauth, getAppOAuthToken: vi.fn(oauth.getAppOAuthToken) };
});
afterEach(() => {
    cleanup();
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
    sessionStorage.clear();
    localStorage.clear();
});

it.each(
    ['/oauth/device?user_code=ABCD-EFGH', '/oauth/authorize/request-id', '/cli'].flatMap((path) =>
        ['token', 'oauth', 'invite'].map((method) => ({ path, method })),
    ),
)('keeps the $method session API callback on $path', async ({ path, method }) => {
    const issuer = 'https://sts.dev1.vertesia.io';
    const clientId = 'https://api.dev1.vertesia.io/.well-known/oauth-client/vertesia-studio';
    const claims: AuthTokenPayload = {
        sub: 'user',
        user_id: 'user',
        name: 'Test User',
        type: method === 'token' ? PrincipalType.User : PrincipalType.OAuthAccess,
        iss: issuer,
        apps: [],
        accounts: [],
        account_roles: [],
        aud: issuer,
        account: { id: 'a', name: 'Account' },
        project: { id: 'p', name: 'Project', account: 'a' },
        exp: Math.floor(Date.now() / 1000) + 3600,
    };
    const token = `e30.${btoa(JSON.stringify(claims))}.signature`;
    Env.init({
        name: 'test',
        version: '1',
        type: 'production',
        isLocalDev: false,
        isDocker: false,
        endpoints: { studio: 'https://api.dev1.vertesia.io', zeno: 'https://api.dev1.vertesia.io', sts: issuer },
        oauth: {
            clientId,
            redirectUri: `${window.location.origin}/oauth/callback`,
            activateInvitations: method === 'invite',
        },
    });
    const url = new URL(path, window.location.origin);
    url.searchParams.set('a', 'a');
    url.searchParams.set('p', 'p');
    if (method === 'token') {
        const state = generateAuthState();
        url.hash = `token=${token}&state=${state}`;
        vi.mocked(getComposableToken).mockResolvedValue({ rawToken: token, token: claims, error: false });
    } else {
        // Seed only synthetic credentials and public fixture metadata, never runtime auth configuration.
        sessionStorage.setItem(
            'vertesia.oauth.access',
            JSON.stringify({
                token,
                issuer,
                clientId,
            }),
        );
        vi.mocked(getComposableToken).mockRejectedValue(new Error('OAuth must not use the legacy exchange'));
    }
    const ensureUser = vi.fn().mockResolvedValue(Response.json({ action: 'user_exists', invite_link_claimed: true }));
    const firebaseToken = `e30.${btoa(JSON.stringify({ iss: 'https://securetoken.google.com/test', email: 'user@example.com' }))}.signature`;
    if (method === 'invite') {
        stashInviteLinkSecret(new URL('/#invite=emailed-link', window.location.origin));
        const state = generateAuthState();
        markOAuthInvitationHandoff(state);
        url.hash = `token=${firebaseToken}&state=${state}`;
        vi.stubGlobal('fetch', ensureUser);
        vi.mocked(getAppOAuthToken).mockImplementationOnce(async () => {
            expect(sessionStorage.getItem('vertesia.oauth.access')).toBeNull();
            sessionStorage.setItem('vertesia.oauth.access', JSON.stringify({ token, issuer, clientId }));
            return token;
        });
    }
    window.history.replaceState(null, '', url.toString());
    const received = vi.fn();
    const failed = vi.fn();
    function Probe() {
        const session = useUserSession();
        useEffect(() => {
            if (session.user) void session.clone().authCallback.then(received).catch(failed);
        }, [session]);
        return <span>{session.user?.name}</span>;
    }
    const view = render(
        <UserSessionProvider>
            <Probe />
        </UserSessionProvider>,
    );
    await view.findByText('Test User');
    await waitFor(() => expect(window.location.hash).toBe(''));
    expect(sessionStorage.getItem('auth_state')).toBeNull();
    expect(usesAppOAuth()).toBe(true);
    await waitFor(() => expect(received).toHaveBeenCalledWith(`Bearer ${token}`));
    expect(failed).not.toHaveBeenCalled();
    if (method !== 'token') expect(getComposableToken).not.toHaveBeenCalled();
    if (method === 'invite') {
        expect(ensureUser).toHaveBeenCalledWith('https://api.dev1.vertesia.io/auth/ensure-user', {
            method: 'POST',
            headers: { Authorization: `Bearer ${firebaseToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ invite_secret: 'emailed-link', require_invite_link: true }),
        });
        expect(readInviteLinkSecret()).toBeUndefined();
    }
    expect(sessionStorage.getItem('vertesia.oauth.transaction')).toBeNull();
});

it('puts back the hash of the page that started the round-trip after the handoff', async () => {
    const issuer = 'https://sts.dev1.vertesia.io';
    const claims: AuthTokenPayload = {
        sub: 'user',
        user_id: 'user',
        name: 'Test User',
        type: PrincipalType.User,
        iss: issuer,
        apps: [],
        accounts: [],
        account_roles: [],
        aud: issuer,
        account: { id: 'a', name: 'Account' },
        project: { id: 'p', name: 'Project', account: 'a' },
        exp: Math.floor(Date.now() / 1000) + 3600,
    };
    const token = `e30.${btoa(JSON.stringify(claims))}.signature`;
    Env.init({
        name: 'test',
        version: '1',
        type: 'production',
        isLocalDev: false,
        isDocker: false,
        endpoints: { studio: 'https://api.dev1.vertesia.io', zeno: 'https://api.dev1.vertesia.io', sts: issuer },
    });
    // The page the user opened, before the redirect to Central Auth.
    window.history.replaceState(null, '', '/settings/projects/applications?a=a&p=p#mcp');
    const state = generateAuthState();
    // Central Auth sends the user back with the handoff in place of the hash.
    window.history.replaceState(null, '', `/settings/projects/applications?a=a&p=p#token=${token}&state=${state}`);
    vi.mocked(getComposableToken).mockResolvedValue({ rawToken: token, token: claims, error: false });
    const hashChanges = vi.fn();
    window.addEventListener('hashchange', hashChanges);
    function Probe() {
        const session = useUserSession();
        return <span>{session.user?.name}</span>;
    }
    const view = render(
        <UserSessionProvider>
            <Probe />
        </UserSessionProvider>,
    );

    await view.findByText('Test User');
    await waitFor(() => expect(window.location.hash).toBe('#mcp'));
    expect(window.location.pathname + window.location.search).toBe('/settings/projects/applications?a=a&p=p');
    expect(hashChanges).toHaveBeenCalled();
    window.removeEventListener('hashchange', hashChanges);
});
