import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function makeJwt(payload: Record<string, unknown>) {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${encode({ alg: 'ES256', typ: 'JWT' })}.${encode(payload)}.signature`;
}

async function importComposableAuth(
    authTokenProvider?: () => Promise<string | undefined>,
    defaultAuthSelection?: { accountId?: string; projectId?: string },
) {
    vi.resetModules();
    const [{ Env }, composableAuth] = await Promise.all([import('@vertesia/ui/env'), import('./composable')]);
    Env.init({
        name: 'test',
        version: '0.0.0',
        isLocalDev: false,
        isDocker: false,
        type: 'test',
        endpoints: {
            studio: 'https://studio-server-dev-feat-appgen.api.dev1.vertesia.io',
            zeno: 'https://zeno-server-dev-feat-appgen.api.dev1.vertesia.io',
            sts: 'https://sts.dev1.vertesia.io',
        },
        authTokenProvider,
        defaultAuthSelection,
    });
    return composableAuth;
}

describe('getComposableToken', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.clearAllMocks();
    });

    it.each([false, true])('uses an authorization-bearing STS token directly (branch=%s)', async (branch) => {
        const token = makeJwt({
            iss: 'https://sts.dev1.vertesia.io',
            exp: Math.floor(Date.now() / 1000) + 3600,
            account: { id: 'account-id', name: 'Account' },
            account_roles: [],
            project: { id: 'project-id', name: 'Project', account: 'account-id' },
            project_roles: ['developer'],
        });
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const { getComposableToken } = await importComposableAuth();
        if (branch) {
            const { Env } = await import('@vertesia/ui/env');
            Env.endpoints.sts = 'https://token-server-dev-example.api.dev1.vertesia.io';
        }
        const result = await getComposableToken('account-id', 'project-id', token, false, true);

        expect(result.rawToken).toBe(token);
        expect(result.token.iss).toBe('https://sts.dev1.vertesia.io');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('reacquires a fresh injected token instead of reusing an expired cached credential', async () => {
        const expiredToken = makeJwt({
            iss: 'https://sts.dev1.vertesia.io',
            exp: Math.floor(Date.now() / 1000) - 60,
            account: { id: 'account-id', name: 'Account' },
            project: { id: 'project-id', name: 'Project', account: 'account-id' },
            project_roles: ['developer'],
        });
        const freshToken = makeJwt({
            iss: 'https://sts.dev1.vertesia.io',
            exp: Math.floor(Date.now() / 1000) + 3600,
            account: { id: 'account-id', name: 'Account' },
            project: { id: 'project-id', name: 'Project', account: 'account-id' },
            project_roles: ['developer'],
        });
        const authTokenProvider = vi.fn(() => Promise.resolve(freshToken));
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const { getComposableToken } = await importComposableAuth(authTokenProvider);
        const result = await getComposableToken('account-id', 'project-id', expiredToken, false, true);

        expect(result.rawToken).toBe(freshToken);
        expect(authTokenProvider).toHaveBeenCalledOnce();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('uses a short-lived scoped iframe token directly, including a forced host refresh', async () => {
        const token = makeJwt({
            iss: 'https://sts.dev1.vertesia.io',
            exp: Math.floor(Date.now() / 1000) + 120,
            client_id: 'vertesia-app:analytics',
            account: { id: 'account-id' },
            project: { id: 'project-id' },
            apps: ['analytics'],
        });
        const provider = vi.fn(async () => token);
        const fetcher = vi.fn();
        vi.stubGlobal('fetch', fetcher);
        const { getComposableToken } = await importComposableAuth(provider);
        expect((await getComposableToken('account-id', 'project-id', undefined, true, true)).rawToken).toBe(token);
        expect(provider).toHaveBeenCalledOnce();
        expect(fetcher).not.toHaveBeenCalled();
    });

    it('falls back to the cached credential when the injected provider is unavailable', async () => {
        const expiringToken = makeJwt({
            iss: 'https://sts.dev1.vertesia.io',
            exp: Math.floor(Date.now() / 1000) + 60,
            account: { id: 'account-id', name: 'Account' },
            project: { id: 'project-id', name: 'Project', account: 'account-id' },
            project_roles: ['developer'],
        });
        const refreshedToken = makeJwt({
            iss: 'https://sts.dev1.vertesia.io',
            exp: Math.floor(Date.now() / 1000) + 3600,
            account: { id: 'account-id', name: 'Account' },
            project: { id: 'project-id', name: 'Project', account: 'account-id' },
            project_roles: ['developer'],
        });
        const authTokenProvider = vi.fn(() => Promise.resolve(undefined));
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ token: refreshedToken }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const { getComposableToken } = await importComposableAuth(authTokenProvider);
        const result = await getComposableToken('account-id', 'project-id', expiringToken, false, true);

        expect(result.rawToken).toBe(refreshedToken);
        expect(authTokenProvider).toHaveBeenCalledOnce();
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: `Bearer ${expiringToken}` });
    });

    it('exchanges a bare STS-issued Vertesia token so roles can be hydrated', async () => {
        const sourceToken = makeJwt({
            iss: 'https://sts.dev1.vertesia.io',
            exp: Math.floor(Date.now() / 1000) + 3600,
            account: { id: 'account-id', name: 'Account' },
            project: { id: 'project-id', name: 'Project', account: 'account-id' },
        });
        const exchangedToken = makeJwt({
            iss: 'https://sts.dev1.vertesia.io',
            exp: Math.floor(Date.now() / 1000) + 3600,
            account: { id: 'account-id', name: 'Account' },
            account_roles: [],
            project: { id: 'project-id', name: 'Project', account: 'account-id' },
            project_roles: ['admin'],
        });
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ token: exchangedToken }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const { getComposableToken } = await importComposableAuth();
        const result = await getComposableToken('account-id', 'project-id', sourceToken, false, true);

        expect(result.rawToken).toBe(exchangedToken);
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(fetchMock.mock.calls[0]?.[0]?.toString()).toBe('https://sts.dev1.vertesia.io/token/issue');
    });

    it('still exchanges a non-STS source token', async () => {
        const sourceToken = makeJwt({
            iss: 'https://securetoken.google.com/example',
            exp: Math.floor(Date.now() / 1000) + 3600,
            email: 'user@example.com',
        });
        const exchangedToken = makeJwt({
            iss: 'https://sts.dev1.vertesia.io',
            exp: Math.floor(Date.now() / 1000) + 3600,
            account: { id: 'account-id', name: 'Account' },
            project: { id: 'project-id', name: 'Project', account: 'account-id' },
        });
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ token: exchangedToken }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const { getComposableToken } = await importComposableAuth();
        const result = await getComposableToken('account-id', 'project-id', sourceToken, false, true);

        expect(result.rawToken).toBe(exchangedToken);
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(fetchMock.mock.calls[0]?.[0]?.toString()).toBe('https://sts.dev1.vertesia.io/token/issue');
    });

    it('does not relax a rejected account and project scope', async () => {
        localStorage.setItem('composableai.lastSelectedAccountId', 'account-a');
        localStorage.setItem('composableai.lastSelectedProjectId-account-a', 'project-a');
        const fetchMock = vi.fn().mockResolvedValue(
            new Response('Project does not belong to account', {
                status: 403,
            }),
        );
        vi.stubGlobal('fetch', fetchMock);

        const { fetchComposableToken } = await importComposableAuth();
        const getIdToken = vi.fn(async () => 'identity-token');
        await expect(fetchComposableToken(getIdToken, 'account-a', 'project-a')).rejects.toMatchObject({
            name: 'RequestedScopeUnavailableError',
            accountId: 'account-a',
            projectId: 'project-a',
        });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem('composableai.lastSelectedAccountId')).toBe('account-a');
        expect(localStorage.getItem('composableai.lastSelectedProjectId-account-a')).toBe('project-a');
    });

    it('clears a rejected persisted account/project pair without retrying', async () => {
        localStorage.setItem('composableai.lastSelectedAccountId', 'account-a');
        localStorage.setItem('composableai.lastSelectedProjectId-account-a', 'project-a');
        const fetchMock = vi
            .fn()
            .mockResolvedValue(new Response('Project does not belong to account', { status: 403 }));
        vi.stubGlobal('fetch', fetchMock);

        const { getComposableToken } = await importComposableAuth();
        await expect(getComposableToken('account-a', 'project-a', 'identity-token', true, true)).rejects.toBeInstanceOf(
            Error,
        );

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem('composableai.lastSelectedAccountId')).toBeNull();
        expect(localStorage.getItem('composableai.lastSelectedProjectId-account-a')).toBeNull();
    });

    it('clears a rejected persisted account-only scope without retrying', async () => {
        localStorage.setItem('composableai.lastSelectedAccountId', 'account-a');
        const fetchMock = vi.fn().mockResolvedValue(new Response('Account access denied', { status: 403 }));
        vi.stubGlobal('fetch', fetchMock);

        const { getComposableToken } = await importComposableAuth();
        await expect(getComposableToken('account-a', undefined, 'identity-token', true, true)).rejects.toBeInstanceOf(
            Error,
        );

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem('composableai.lastSelectedAccountId')).toBeNull();
    });

    it('does not clear an unrelated persisted selection', async () => {
        localStorage.setItem('composableai.lastSelectedAccountId', 'account-b');
        localStorage.setItem('composableai.lastSelectedProjectId-account-b', 'project-b');
        const fetchMock = vi.fn().mockResolvedValue(new Response('Project access denied', { status: 403 }));
        vi.stubGlobal('fetch', fetchMock);

        const { getComposableToken } = await importComposableAuth();
        await expect(getComposableToken('account-a', 'project-a', 'identity-token', true, true)).rejects.toBeInstanceOf(
            Error,
        );

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem('composableai.lastSelectedAccountId')).toBe('account-b');
        expect(localStorage.getItem('composableai.lastSelectedProjectId-account-b')).toBe('project-b');
    });

    it('preserves an unrelated persisted project within the rejected URL account', async () => {
        localStorage.setItem('composableai.lastSelectedAccountId', 'account-a');
        localStorage.setItem('composableai.lastSelectedProjectId-account-a', 'project-b');
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Project access denied', { status: 403 })));

        const { getComposableToken } = await importComposableAuth();
        await expect(getComposableToken('account-a', 'project-a', 'identity-token', true, true)).rejects.toBeInstanceOf(
            Error,
        );

        expect(localStorage.getItem('composableai.lastSelectedAccountId')).toBe('account-a');
        expect(localStorage.getItem('composableai.lastSelectedProjectId-account-a')).toBe('project-b');
    });

    it('classifies coded scope failures and keeps the deprecated type alias compatible', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(
                Response.json(
                    {
                        error: 'Forbidden',
                        message: 'safe message',
                        errorCode: 'requested_scope_unavailable',
                    },
                    { status: 403 },
                ),
            ),
        );

        const { fetchComposableToken, RequestedScopeUnavailableError, TokenAuthorizationError } =
            await importComposableAuth();
        const identityToken = makeJwt({ email: 'leon@example.com', name: 'Leon Ruggiero' });
        const error = await fetchComposableToken(async () => identityToken, 'account-a', 'project-a').catch(
            (caught) => caught,
        );

        expect(error).toBeInstanceOf(RequestedScopeUnavailableError);
        expect(error).toBeInstanceOf(TokenAuthorizationError);
        expect(error).toMatchObject({
            accountId: 'account-a',
            errorCode: 'requested_scope_unavailable',
            identity: { email: 'leon@example.com', name: 'Leon Ruggiero' },
            message: 'safe message',
            projectId: 'project-a',
            status: 403,
        });
    });

    it('classifies users with no accessible account separately', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValue(
                    Response.json(
                        { error: 'Forbidden', message: 'safe message', errorCode: 'no_accessible_account' },
                        { status: 403 },
                    ),
                ),
        );

        const { fetchComposableToken, NoAccessibleAccountError, isNoAccessibleAccountError } =
            await importComposableAuth();
        const identityToken = makeJwt({ email: 'leon@example.com' });
        const error = await fetchComposableToken(async () => identityToken).catch((caught) => caught);

        expect(error).toBeInstanceOf(NoAccessibleAccountError);
        expect(isNoAccessibleAccountError(error)).toBe(true);
        expect(error).toMatchObject({
            errorCode: 'no_accessible_account',
            identity: { email: 'leon@example.com' },
            message: 'safe message',
            status: 403,
        });
    });

    it('signs up with the address Studio resolved, which may not be in the email claim', async () => {
        // Entra ID without the optional `email` claim: the environment reads `preferred_username`.
        const identityToken = makeJwt({ preferred_username: 'jane@agency.gov', name: 'Jane' });
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(new Response('User not found', { status: 404 }))
            .mockResolvedValueOnce(
                Response.json(
                    { action: 'signup_required', email: 'jane@agency.gov', name: 'Jane Doe' },
                    { status: 412 },
                ),
            );
        vi.stubGlobal('fetch', fetchMock);

        const { fetchComposableToken, UserNotFoundError } = await importComposableAuth();
        const error = await fetchComposableToken(async () => identityToken).catch((caught) => caught);

        expect(fetchMock.mock.calls[1]?.[0]).toBe(
            'https://studio-server-dev-feat-appgen.api.dev1.vertesia.io/auth/ensure-user',
        );
        expect(error).toBeInstanceOf(UserNotFoundError);
        expect(error).toMatchObject({ email: 'jane@agency.gov', idToken: identityToken, displayName: 'Jane Doe' });
    });

    it('reports an invite-required refusal with the address from the token', async () => {
        const identityToken = makeJwt({ email: 'sam@example.gov', name: 'Sam' });
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(new Response('User not found', { status: 404 }))
                .mockResolvedValueOnce(new Response('Self-service signup is disabled', { status: 403 })),
        );

        const { fetchComposableToken, InviteRequiredError } = await importComposableAuth();
        const error = await fetchComposableToken(async () => identityToken).catch((caught) => caught);

        expect(error).toBeInstanceOf(InviteRequiredError);
        // SigninScreen and the Firebase sign-in path still recognise it by this message.
        expect(error).toMatchObject({
            message: 'Customer-domain user requires an invite to join',
            email: 'sam@example.gov',
            inviteLinkRequired: false,
        });
    });

    it.each([
        ['an invitation this sign-in cannot claim', { errorCode: 'invite_link_required' }, true],
        ['no invitation', { errorCode: undefined }, false],
    ])('tells %s apart by the error code of the 403', async (_label, body, inviteLinkRequired) => {
        const identityToken = makeJwt({ email: 'jb@example.com' });
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(new Response('User not found', { status: 404 }))
                .mockResolvedValueOnce(Response.json({ status: 403, ...body }, { status: 403 })),
        );

        const { fetchComposableToken, InviteRequiredError } = await importComposableAuth();
        const error = await fetchComposableToken(async () => identityToken).catch((caught) => caught);

        expect(error).toBeInstanceOf(InviteRequiredError);
        expect(error).toMatchObject({
            message: 'Customer-domain user requires an invite to join',
            email: 'jb@example.com',
            inviteLinkRequired,
        });
    });

    it.each([
        ['/?a=account-id#invite=link-secret', JSON.stringify({ invite_secret: 'link-secret' })],
        ['/?a=account-id', undefined],
    ])('sends the invitation link secret of %s to ensure-user', async (path, expectedBody) => {
        history.replaceState({}, '', path);
        const identityToken = makeJwt({ email: 'jb@example.com' });
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(new Response('User not found', { status: 404 }))
            .mockResolvedValueOnce(new Response('Self-service signup is disabled', { status: 403 }));
        vi.stubGlobal('fetch', fetchMock);

        try {
            const { fetchComposableToken } = await importComposableAuth();
            await fetchComposableToken(async () => identityToken).catch(() => undefined);
        } finally {
            history.replaceState({}, '', '/');
        }

        const [url, init] = fetchMock.mock.calls[1] ?? [];
        expect(url).toBe('https://studio-server-dev-feat-appgen.api.dev1.vertesia.io/auth/ensure-user');
        expect((init as RequestInit | undefined)?.body).toBe(expectedBody);
    });

    it.each([
        ['keeps', { action: 'created' }, 'link-secret'],
        ['forgets', { action: 'created', invite_link_claimed: true }, undefined],
    ])('%s the stashed link secret after ensure-user answers %j', async (_verb, answer, remaining) => {
        const identityToken = makeJwt({ email: 'jb@example.com' });
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(new Response('User not found', { status: 404 }))
            .mockResolvedValueOnce(new Response(JSON.stringify(answer), { status: 201 }))
            .mockResolvedValue(new Response('unavailable', { status: 503 }));
        vi.stubGlobal('fetch', fetchMock);

        try {
            const { fetchComposableToken } = await importComposableAuth();
            const { readInviteLinkSecret, stashInviteLinkSecret } = await import('./inviteLink');
            stashInviteLinkSecret(new URL('https://cloud.test/?a=account-id#invite=link-secret'));
            await fetchComposableToken(async () => identityToken).catch(() => undefined);

            expect(readInviteLinkSecret('https://cloud.test/')).toBe(remaining);
        } finally {
            sessionStorage.clear();
        }
    });

    it.each(['activated', 'concurrent activation', 'older Studio', 'missing link'])(
        'handles an IAM sign-in with %s',
        async (outcome) => {
            const identityToken = makeJwt({ email: 'jb@example.com' });
            if (outcome !== 'missing link') history.replaceState({}, '', '/#invite=link-secret');
            const confirmed = outcome === 'activated';
            const needsInvitation = () =>
                Response.json({ errorCode: 'token_issuance_forbidden', invite_link_required: true }, { status: 403 });
            const fetchMock = vi
                .fn()
                .mockResolvedValueOnce(needsInvitation())
                .mockResolvedValueOnce(
                    Response.json({ action: 'user_exists', ...(confirmed ? { invite_link_claimed: true } : {}) }),
                )
                .mockResolvedValueOnce(
                    outcome === 'older Studio' ? needsInvitation() : Response.json({ token: 'signed-session' }),
                );
            vi.stubGlobal('fetch', fetchMock);
            try {
                const { fetchComposableToken, InviteRequiredError } = await importComposableAuth();
                const result = fetchComposableToken(async () => identityToken);
                if (confirmed || outcome === 'concurrent activation') {
                    await expect(result).resolves.toBe('signed-session');
                    expect(fetchMock).toHaveBeenCalledTimes(3);
                    expect(fetchMock.mock.calls[1][1].body).toBe(JSON.stringify({ invite_secret: 'link-secret' }));
                } else {
                    const error = await result.catch((caught) => caught);
                    expect(error).toBeInstanceOf(InviteRequiredError);
                    expect(error).toMatchObject({ inviteLinkRequired: true, email: 'jb@example.com' });
                    expect(fetchMock).toHaveBeenCalledTimes(outcome === 'older Studio' ? 3 : 1);
                }
            } finally {
                history.replaceState({}, '', '/');
                sessionStorage.clear();
            }
        },
    );

    it("falls back to the token's email claim when Studio sends no address", async () => {
        const identityToken = makeJwt({ email: 'leon@example.com', name: 'Leon' });
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(new Response('User not found', { status: 404 }))
                .mockResolvedValueOnce(Response.json({ message: 'User not found - signup required' }, { status: 412 })),
        );

        const { fetchComposableToken, UserNotFoundError } = await importComposableAuth();
        const error = await fetchComposableToken(async () => identityToken).catch((caught) => caught);

        expect(error).toBeInstanceOf(UserNotFoundError);
        expect(error).toMatchObject({ email: 'leon@example.com', displayName: 'Leon' });
    });

    it.each([
        { status: 401, errorName: 'CredentialError' },
        { status: 500, errorName: 'AuthenticationServiceError' },
    ])(
        'classifies STS status $status as $errorName without exposing its response body',
        async ({ status, errorName }) => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('sensitive internal detail', { status })));

            const { fetchComposableToken } = await importComposableAuth();
            const error = await fetchComposableToken(async () => 'identity-token').catch((caught) => caught);

            expect(error).toMatchObject({ name: errorName });
            expect(error.message).not.toContain('sensitive internal detail');
        },
    );
});

describe('resolveAuthSelection', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem('composableai.lastSelectedAccountId', 'stored-account');
        localStorage.setItem('composableai.lastSelectedProjectId-stored-account', 'stored-project');
        localStorage.setItem('composableai.lastSelectedProjectId-url-account', 'account-project');
    });

    it('does not combine a URL project with a stored account', async () => {
        const { resolveAuthSelection } = await importComposableAuth();
        expect(resolveAuthSelection(new URL('https://app.example.test/?p=url-project'))).toEqual({
            accountId: undefined,
            projectId: 'url-project',
        });
    });

    it('uses an account and project supplied together by the URL', async () => {
        const { resolveAuthSelection } = await importComposableAuth();
        expect(resolveAuthSelection(new URL('https://app.example.test/?a=url-account&p=url-project'))).toEqual({
            accountId: 'url-account',
            projectId: 'url-project',
        });
    });

    it('preserves cached project restoration for an account-only URL', async () => {
        const { resolveAuthSelection } = await importComposableAuth();
        expect(resolveAuthSelection(new URL('https://app.example.test/?a=url-account'))).toEqual({
            accountId: 'url-account',
            projectId: 'account-project',
        });
    });

    it('restores the complete persisted selection when the URL has no scope', async () => {
        const { resolveAuthSelection } = await importComposableAuth();
        expect(resolveAuthSelection(new URL('https://app.example.test/'))).toEqual({
            accountId: 'stored-account',
            projectId: 'stored-project',
        });
    });

    it("reloads into this tab's selection rather than the last one made in another tab", async () => {
        sessionStorage.setItem('composableai.tabAccountId', 'tab-account');
        sessionStorage.setItem('composableai.tabProjectId', 'tab-project');
        const { resolveAuthSelection } = await importComposableAuth();
        expect(resolveAuthSelection(new URL('https://app.example.test/'))).toEqual({
            accountId: 'tab-account',
            projectId: 'tab-project',
        });
    });
});

describe('configured workspace selection', () => {
    afterEach(() => localStorage.clear());
    it.each([
        [{ accountId: 'env-a', projectId: 'env-p' }, '', { accountId: 'env-a', projectId: 'env-p' }],
        [{ projectId: 'env-p' }, '', { accountId: undefined, projectId: 'env-p' }],
        [{ accountId: 'env-a' }, '', { accountId: 'env-a', projectId: 'env-a-cached-p' }],
        [{ accountId: 'env-a', projectId: 'env-p' }, '?p=url-p', { accountId: undefined, projectId: 'url-p' }],
        [{ accountId: 'env-a', projectId: 'env-p' }, '?a=url-a', { accountId: 'url-a', projectId: undefined }],
        [{ accountId: 'env-a', projectId: 'env-p' }, '?a=url-a&p=url-p', { accountId: 'url-a', projectId: 'url-p' }],
    ] as const)('selects %j with URL %s', async (selection, query, expected) => {
        localStorage.setItem('composableai.lastSelectedAccountId', 'old-a');
        localStorage.setItem('composableai.lastSelectedProjectId-old-a', 'old-p');
        localStorage.setItem('composableai.lastSelectedProjectId-env-a', 'env-a-cached-p');
        const { resolveAuthSelection } = await importComposableAuth(undefined, selection);
        expect(resolveAuthSelection(new URL(`https://app.example.test/${query}`))).toEqual(expected);
    });
});
