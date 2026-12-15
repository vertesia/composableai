import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exchangeFederatedToken, FederatedTokenExchangeError, FederatedTokenSource } from './federation.js';

const project = 'abcdef012345abcdef012345';

function tokenResponse(expiresIn = 300, token = 'vertesia-token') {
    return new Response(
        JSON.stringify({
            access_token: token,
            token_type: 'Bearer',
            issued_token_type: 'urn:ietf:params:oauth:token-type:access_token',
            expires_in: expiresIn,
            scope: 'content:read',
        }),
        { status: 200 },
    );
}

function options(fetch: ReturnType<typeof vi.fn>) {
    return {
        stsUrl: 'https://sts.example.com/',
        connectionId: '0123456789abcdef01234567',
        resource: 'https://api.example.com/',
        getSubjectToken: vi.fn().mockResolvedValue('idp-token'),
        fetch: fetch as unknown as (input: string, init?: RequestInit) => Promise<Response>,
    };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T10:00:00Z'));
});
afterEach(() => {
    vi.useRealTimers();
});

describe('exchangeFederatedToken', () => {
    it('posts an RFC 8693 exchange and dates the expiry from when the response arrived', async () => {
        const fetch = vi.fn().mockResolvedValue(tokenResponse(300));
        const token = await exchangeFederatedToken({ ...options(fetch), scope: 'content:read' }, project);
        expect(fetch).toHaveBeenCalledOnce();
        const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('https://sts.example.com/oauth/token');
        // The body carries the provider token and may carry the client secret: never sent on to a redirect.
        expect(init.redirect).toBe('error');
        expect(JSON.parse(init.body as string)).toEqual({
            grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
            subject_token: 'idp-token',
            subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
            federation_connection_id: '0123456789abcdef01234567',
            project_id: project,
            resource: 'https://api.example.com/',
            scope: 'content:read',
        });
        expect(token).toEqual({
            access_token: 'vertesia-token',
            scope: 'content:read',
            project_id: project,
            expires_at: Date.now() + 300_000,
        });
    });

    it('adds client credentials when the connection requires them and lets STS default the resource', async () => {
        const fetch = vi.fn().mockResolvedValue(tokenResponse());
        const { resource: _resource, ...defaultOptions } = options(fetch);
        await exchangeFederatedToken(
            {
                ...defaultOptions,
                getClientCredentials: async () => ({ client_id: 'vts_app', client_secret: 'secret' }),
            },
            project,
        );
        const body = JSON.parse((fetch.mock.calls[0] as [string, RequestInit])[1].body as string);
        expect(body).toMatchObject({ client_id: 'vts_app', client_secret: 'secret' });
        expect(body).not.toHaveProperty('resource');
    });

    it.each([
        [new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }), 'invalid_grant', true],
        [new Response(JSON.stringify({ error: 'login_required' }), { status: 401 }), 'login_required', true],
        [new Response(JSON.stringify({ error: 'invalid_client' }), { status: 401 }), 'invalid_client', false],
        [new Response('<html>', { status: 503 }), 'server_error', false],
        [new Response(JSON.stringify({ access_token: 'x' }), { status: 200 }), 'invalid_response', false],
    ])('reports a refused exchange with its OAuth error code', async (response, error, requiresSignIn) => {
        const fetch = vi.fn().mockResolvedValue(response);
        const failure = await exchangeFederatedToken(options(fetch), project).catch((err: unknown) => err);
        expect(failure).toBeInstanceOf(FederatedTokenExchangeError);
        expect(failure).toMatchObject({ error, requiresSignIn });
    });
});

describe('FederatedTokenSource', () => {
    it('reuses a token until it is within the renewal margin of its expiry', async () => {
        const fetch = vi.fn().mockImplementation(async () => tokenResponse(300));
        const source = new FederatedTokenSource(options(fetch));
        await source.getToken(project);
        vi.advanceTimersByTime(269_000);
        await source.getToken(project);
        expect(fetch).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(2_000);
        await source.getToken(project);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('shares one exchange between callers that ask at the same time', async () => {
        const fetch = vi.fn().mockImplementation(async () => tokenResponse());
        const source = new FederatedTokenSource(options(fetch));
        const tokens = await Promise.all([
            source.getToken(project),
            source.getToken(project),
            source.getToken(project),
        ]);
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(new Set(tokens.map((t) => t.access_token)).size).toBe(1);
    });

    it('caches per project and renews on demand', async () => {
        const fetch = vi.fn().mockImplementation(async () => tokenResponse());
        const source = new FederatedTokenSource(options(fetch));
        await source.getToken(project);
        await source.getToken('fedcba987654fedcba987654');
        await source.getToken(project, { forceRefresh: true });
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('does not keep a token from an exchange that finished after a sign-out', async () => {
        let resolve!: (response: Response) => void;
        const fetch = vi
            .fn()
            .mockImplementationOnce(() => new Promise<Response>((r) => (resolve = r)))
            .mockImplementation(async () => tokenResponse(300, 'second'));
        const source = new FederatedTokenSource(options(fetch));
        const first = source.getToken(project);
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
        source.clear();
        resolve(tokenResponse(300, 'first'));
        await first;
        expect((await source.getToken(project)).access_token).toBe('second');
    });

    it('does not cache a failed exchange', async () => {
        const fetch = vi
            .fn()
            .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'temporarily_unavailable' }), { status: 503 }))
            .mockImplementation(async () => tokenResponse());
        const source = new FederatedTokenSource(options(fetch));
        await expect(source.getToken(project)).rejects.toBeInstanceOf(FederatedTokenExchangeError);
        await expect(source.getToken(project)).resolves.toHaveProperty('access_token', 'vertesia-token');
    });
});
