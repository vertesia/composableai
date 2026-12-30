// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const origin = 'https://standalone.vercel.app';
const issuer = 'https://sts.dev1.vertesia.io';
const clientId = `${origin}/.well-known/oauth-client/vertesia-app`;
const storage = new Map<string, string>();
const local = new Map<string, string>();
const replace = vi.fn();
// Transform the real SDK graph in a hook, before the flow's short assertion deadline starts.
// A timed-out first import otherwise continues into the next test and redirects its browser stub.
beforeAll(async () => {
    await import('./oauth');
}, 30_000);
let browser: {
    location: { href: string; origin: string; replace: typeof replace };
    parent?: unknown;
    history: { state: null; replaceState: ReturnType<typeof vi.fn> };
};
let requests: { url: string; init?: RequestInit }[];
let revocationEndpoint: string | undefined;
let tokenEndpoint: string;
let grant: { access_token: string; token_type: string; refresh_token?: string } | undefined;
function jwt(
    tokenIssuer = issuer,
    scope: { account: string; project?: string } = { account: 'a', project: 'p' },
    sub = 'user',
): string {
    return `e30.${btoa(
        JSON.stringify({
            iss: tokenIssuer,
            client_id: clientId,
            exp: Date.now() / 1000 + 3600,
            sub,
            email: `${sub}@example.test`,
            account: { id: scope.account },
            ...(scope.project ? { project: { id: scope.project } } : {}),
        }),
    )}.signature`;
}
async function setup(
    offlineAccess = false,
    overrides: { issuer?: string; resource?: string; accountId?: string; projectId?: string } = {},
    projectPicker = false,
) {
    vi.resetModules();
    const { Env } = await import('../../env');
    Env.init({
        name: 'test',
        version: '1',
        type: 'production',
        isLocalDev: false,
        isDocker: false,
        endpoints: { studio: 'https://api.dev1.vertesia.io', zeno: 'https://api.dev1.vertesia.io', sts: issuer },
        oauth: { clientId, redirectUri: `${origin}/app`, offlineAccess, ...overrides },
        defaultAuthSelection: overrides,
        projectPicker,
    });
    return import('./oauth');
}
beforeEach(() => {
    storage.clear();
    local.clear();
    revocationEndpoint = undefined;
    tokenEndpoint = `${issuer}/oauth/token`;
    grant = undefined;
    requests = [];
    browser = {
        location: { href: `${origin}/app/report?a=a&p=p#chart`, origin, replace },
        history: {
            state: null,
            replaceState: vi.fn((_state, _title, target: URL) => {
                browser.location.href = target.toString();
            }),
        },
    };
    browser.parent = browser;
    vi.stubGlobal('window', browser);
    vi.stubGlobal('document', { cookie: '' });
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => local.get(key) ?? null,
        setItem: (key: string, value: string) => local.set(key, value),
        removeItem: (key: string) => local.delete(key),
        key: (index: number) => [...local.keys()][index] ?? null,
        get length() {
            return local.size;
        },
    });
    vi.stubGlobal('sessionStorage', {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
    });
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL, init?: RequestInit) => {
            const url = String(input);
            requests.push({ url, init });
            if (url.endsWith('/.well-known/oauth-authorization-server'))
                return Response.json({
                    issuer,
                    authorization_endpoint: 'https://preview.cloud.dev1.vertesia.io/oauth/authorize',
                    token_endpoint: tokenEndpoint,
                    revocation_endpoint: revocationEndpoint,
                });
            if (url === clientId)
                return Response.json({
                    redirect_uris: [`${origin}/app`],
                    scope: 'openid profile content:read offline_access',
                });
            if (url === tokenEndpoint)
                return Response.json(
                    grant ?? {
                        access_token: jwt(),
                        token_type: 'Bearer',
                        refresh_token: 'refresh-credential',
                    },
                );
            throw new Error(`Unexpected request: ${url}`);
        }),
    );
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

it('uses CIMD and PKCE, exchanges the callback once and restores the app deep link', async () => {
    const oauth = await setup();
    // The language that the user chose in the app.
    Object.assign(window, { localStorage: { getItem: () => 'fr' } });
    expect(oauth.usesAppOAuth()).toBe(true);
    void oauth.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const authorize = new URL(replace.mock.calls[0][0]);
    expect(authorize.searchParams.get('client_id')).toBe(clientId);
    expect(authorize.searchParams.get('resource')).toBe(`${issuer}/`);
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${origin}/app`);
    expect(authorize.searchParams.get('scope')).toBe('openid profile content:read');
    expect(authorize.searchParams.get('project_id')).toBe('p');
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('ui_locales')).toBe('fr');
    const txn = JSON.parse(storage.get('vertesia.oauth.transaction') ?? '{}');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txn.verifier));
    expect(authorize.searchParams.get('code_challenge')).toBe(Buffer.from(digest).toString('base64url'));
    browser.location.href = `${origin}/app?code=one-time-code&state=${authorize.searchParams.get('state')}`;
    const callback = await setup();
    const token = await callback.getAppOAuthToken();
    expect(token).toBeTruthy();
    const exchange = requests.find((request) => request.url.endsWith('/oauth/token'));
    if (!exchange) throw new Error('Expected a code exchange');
    const body = exchange.init?.body as URLSearchParams;
    expect(body.get('code_verifier')).toBe(txn.verifier);
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('resource')).toBe(authorize.searchParams.get('resource'));
    expect(body.has('client_secret')).toBe(false);
    expect(storage.has('vertesia.oauth.transaction')).toBe(false);
    expect(browser.location.href).toBe(`${origin}/app/report?a=a&p=p#chart`);
    expect(await callback.getAppOAuthToken()).toBe(token);
    expect(requests.filter((request) => request.url.endsWith('/oauth/token'))).toHaveLength(1);
});
it('requests discovery and the client document together when a login starts', async () => {
    const stubbedFetch = vi.mocked(fetch).getMockImplementation();
    if (!stubbedFetch) throw new Error('Expected a fetch stub');
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
        release = resolve;
    });
    // Hold every response until both requests have been sent: sequential requests would wait forever.
    vi.mocked(fetch).mockImplementation(async (input, init) => {
        const response = stubbedFetch(input, init);
        await released;
        return response;
    });
    const oauth = await setup();
    void oauth.getAppOAuthToken();
    await vi.waitFor(() =>
        expect(requests.map((request) => request.url)).toEqual(
            expect.arrayContaining([`${issuer}/.well-known/oauth-authorization-server`, clientId]),
        ),
    );
    release();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    // Never from the browser cache: a deploy that changes callbacks or scopes must apply at the next sign-in.
    expect(requests.find((request) => request.url === clientId)?.init?.cache).toBe('no-store');
});
it('exchanges the callback code without discovering the issuer again', async () => {
    const oauth = await setup();
    void oauth.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const authorize = new URL(replace.mock.calls[0][0]);
    browser.location.href = `${origin}/app?code=one-time-code&state=${authorize.searchParams.get('state')}`;
    const callback = await setup();
    expect(await callback.getAppOAuthToken()).toBeTruthy();
    const urls = requests.map((request) => request.url);
    expect(urls.filter((url) => url.endsWith('/.well-known/oauth-authorization-server'))).toHaveLength(1);
    expect(urls.filter((url) => url === clientId)).toHaveLength(1);
    expect(urls.at(-1)).toBe(tokenEndpoint);
});
it('discovers again for a callback whose login predates saved endpoints', async () => {
    const oauth = await setup();
    void oauth.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const authorize = new URL(replace.mock.calls[0][0]);
    const { discovered: _discovered, ...older } = JSON.parse(storage.get('vertesia.oauth.transaction') ?? '{}');
    storage.set('vertesia.oauth.transaction', JSON.stringify(older));
    browser.location.href = `${origin}/app?code=one-time-code&state=${authorize.searchParams.get('state')}`;
    const callback = await setup();
    expect(await callback.getAppOAuthToken()).toBeTruthy();
    const discoveries = requests.filter((request) => request.url.endsWith('/.well-known/oauth-authorization-server'));
    expect(discoveries).toHaveLength(2);
});
it.each([
    { query: '', tab: false, defaults: false, account: 'saved-account', project: 'saved-project' },
    { query: '', tab: true, defaults: false, account: 'tab-account', project: 'tab-project' },
    {
        query: '?a=url-account&p=url-project',
        tab: true,
        defaults: true,
        account: 'url-account',
        project: 'url-project',
    },
    { query: '?p=url-project', tab: true, defaults: true, account: undefined, project: 'url-project' },
    { query: '?a=saved-account', tab: true, defaults: false, account: 'saved-account', project: 'saved-project' },
    { query: '', tab: true, defaults: true, account: 'configured-account', project: 'configured-project' },
])('requests the resolved OAuth scope: $account / $project', async ({ query, tab, defaults, account, project }) => {
    local.set('composableai.lastSelectedAccountId', 'saved-account');
    local.set('composableai.lastSelectedProjectId-saved-account', 'saved-project');
    if (tab) {
        storage.set('composableai.tabAccountId', 'tab-account');
        storage.set('composableai.tabProjectId', 'tab-project');
    }
    browser.location.href = `${origin}/app${query}`;
    const oauth = await setup(
        false,
        defaults ? { accountId: 'configured-account', projectId: 'configured-project' } : undefined,
    );
    void oauth.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const authorize = new URL(replace.mock.calls[0][0]);
    expect(authorize.searchParams.get('account_id')).toBe(account ?? null);
    expect(authorize.searchParams.get('project_id')).toBe(project);
});

it('does not reuse a cached OAuth token for a different remembered project', async () => {
    browser.location.href = `${origin}/app`;
    local.set('composableai.lastSelectedAccountId', 'a');
    local.set('composableai.lastSelectedProjectId-a', 'preferred-project');
    storage.set('vertesia.oauth.access', JSON.stringify({ token: jwt(), clientId, issuer }));
    const oauth = await setup();
    void oauth.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const authorize = new URL(replace.mock.calls[0][0]);
    expect(authorize.searchParams.get('project_id')).toBe('preferred-project');
});

it('does not reuse a cached OAuth token issued for a different resource', async () => {
    const token = jwt();
    storage.set('vertesia.oauth.access', JSON.stringify({ token, clientId, issuer }));
    const sameResource = await setup();
    await expect(sameResource.getAppOAuthToken()).resolves.toBe(token);
    expect(replace).not.toHaveBeenCalled();

    const otherResource = await setup(false, { resource: 'https://api.other.vertesia.io/' });
    void otherResource.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const authorize = new URL(replace.mock.calls[0][0]);
    expect(authorize.searchParams.get('resource')).toBe('https://api.other.vertesia.io/');
    expect(JSON.parse(storage.get('vertesia.oauth.transaction') ?? '{}').resource).toBe(
        'https://api.other.vertesia.io/',
    );
});

it('clears a rejected remembered selection and retries once without scope hints', async () => {
    browser.location.href = `${origin}/app/report#chart`;
    local.set('composableai.lastSelectedAccountId', 'stale-account');
    local.set('composableai.lastSelectedProjectId-stale-account', 'deleted-project');
    storage.set('composableai.tabAccountId', 'stale-account');
    storage.set('composableai.tabProjectId', 'deleted-project');
    const initial = await setup();
    void initial.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const first = new URL(replace.mock.calls[0][0]);
    browser.location.href = `${origin}/app?error=requested_scope_unavailable&state=${first.searchParams.get('state')}`;
    const callback = await setup();
    void callback.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(2));
    const retry = new URL(replace.mock.calls[1][0]);
    expect(retry.searchParams.has('account_id')).toBe(false);
    expect(retry.searchParams.has('project_id')).toBe(false);
    expect(local.has('composableai.lastSelectedAccountId')).toBe(false);
    expect(local.has('composableai.lastSelectedProjectId-stale-account')).toBe(false);
    expect(storage.has('composableai.tabAccountId')).toBe(false);
    expect(storage.has('composableai.tabProjectId')).toBe(false);
    expect(browser.location.href).toBe(`${origin}/app/report#chart`);
    browser.location.href = `${origin}/app?error=requested_scope_unavailable&state=${retry.searchParams.get('state')}`;
    const failedRetry = await setup();
    await expect(failedRetry.getAppOAuthToken()).rejects.toMatchObject({ name: 'RequestedScopeUnavailableError' });
    expect(replace).toHaveBeenCalledTimes(2);
});

it.each(['url', 'configured', 'denied', 'forged'])(
    'does not discard stored selection for a %s failure',
    async (kind) => {
        local.set('composableai.lastSelectedAccountId', 'saved-account');
        local.set('composableai.lastSelectedProjectId-saved-account', 'saved-project');
        browser.location.href = `${origin}/app${kind === 'url' ? '?p=explicit-project' : ''}`;
        const defaults = kind === 'configured' ? { projectId: 'configured-project' } : undefined;
        const initial = await setup(false, defaults);
        void initial.getAppOAuthToken();
        await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
        const authorize = new URL(replace.mock.calls[0][0]);
        const state = kind === 'forged' ? 'forged' : authorize.searchParams.get('state');
        const error = kind === 'denied' ? 'access_denied' : 'requested_scope_unavailable';
        browser.location.href = `${origin}/app?error=${error}&state=${state}`;
        const callback = await setup(false, defaults);
        await expect(callback.getAppOAuthToken()).rejects.toThrow();
        expect(replace).toHaveBeenCalledTimes(1);
        expect(local.get('composableai.lastSelectedProjectId-saved-account')).toBe('saved-project');
    },
);

it('reports a refused project named in the address once, on the page the user asked for', async () => {
    browser.location.href = `${origin}/app/report?a=a&p=gone#chart`;
    void (await setup()).getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const state = new URL(replace.mock.calls[0][0]).searchParams.get('state');
    browser.location.href = `${origin}/app?error=requested_scope_unavailable&state=${state}`;
    const oauth = await setup();
    const error = await oauth.getAppOAuthToken().catch((reason: unknown) => reason);
    expect(error).toMatchObject({ name: 'RequestedScopeUnavailableError', accountId: 'a', projectId: 'gone' });
    expect(browser.location.href).toBe(`${origin}/app/report?a=a&p=gone#chart`);
    // The page mounts after the failed login and asks for the token again.
    await expect(oauth.getAppOAuthToken()).rejects.toBe(error);
    expect(replace).toHaveBeenCalledTimes(1);
});

it('rejects a forged callback before contacting the token endpoint', async () => {
    browser.location.href = `${origin}/app?code=forged&state=wrong`;
    const oauth = await setup();
    await expect(oauth.getAppOAuthToken()).rejects.toThrow('Invalid or expired');
    expect(requests).toHaveLength(0);
});
it('rejects discovery for a different issuer', async () => {
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => Response.json({ issuer: 'https://wrong.test' })),
    );
    const oauth = await setup();
    await expect(oauth.getAppOAuthToken()).rejects.toThrow('issuer mismatch');
    expect(replace).not.toHaveBeenCalled();
});
it('does not override Firebase, embedded apps, gateway sessions, or unconfigured local apps', async () => {
    const oauth = await setup();
    const win = window as unknown as Record<string, unknown>;
    win.AUTH_MODE = 'firebase';
    expect(oauth.usesAppOAuth()).toBe(false);
    win.AUTH_MODE = 'central';
    win.parent = {};
    expect(oauth.usesAppOAuth()).toBe(false);
    win.parent = window;
    win.__VERTESIA_RUNTIME_CONFIG__ = { authMode: 'central', gatewaySession: true };
    expect(oauth.usesAppOAuth()).toBe(false);
    win.__VERTESIA_RUNTIME_CONFIG__ = undefined;
    const { Env } = await import('../../env');
    Env.init({
        name: 'local',
        version: '1',
        type: 'development',
        isLocalDev: true,
        isDocker: false,
        endpoints: { studio: issuer, zeno: issuer, sts: issuer },
    });
    expect(oauth.usesAppOAuth()).toBe(false);
});

it('supports a registered client ID without fetching a CIMD', async () => {
    const oauth = await setup();
    const { Env } = await import('../../env');
    Env.init({
        name: 'registered',
        version: '1',
        type: 'production',
        isLocalDev: false,
        isDocker: false,
        endpoints: { studio: issuer, zeno: issuer, sts: issuer },
        oauth: { clientId: 'registered-client-id', redirectUri: `${origin}/app`, scopes: ['openid', 'content:read'] },
    });
    void oauth.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const authorize = new URL(replace.mock.calls[0][0]);
    expect(authorize.searchParams.get('client_id')).toBe('registered-client-id');
    expect(authorize.searchParams.get('scope')).toBe('openid content:read');
    expect(authorize.searchParams.has('consent_required')).toBe(false);
    expect(requests).toHaveLength(1);
});

it.each([
    ['asks for sign-in by default', {}, 'openid profile offline_access'],
    // A client registered with an allow-list and no default scopes still signs people in.
    [
        'keeps asking for sign-in with explicit scopes',
        { useClientDefaultScopes: true, scopes: ['openid'] },
        'openid offline_access',
    ],
    ['names no scope when it relies on its registered defaults', { useClientDefaultScopes: true }, null],
])('a registered client without configured scopes %s', async (_name, options, expected) => {
    const oauth = await setup();
    const { Env } = await import('../../env');
    Env.init({
        name: 'registered',
        version: '1',
        type: 'production',
        isLocalDev: false,
        isDocker: false,
        endpoints: { studio: issuer, zeno: issuer, sts: issuer },
        oauth: { clientId: 'registered-client-id', redirectUri: `${origin}/app`, offlineAccess: true, ...options },
    });
    void oauth.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const authorize = new URL(replace.mock.calls[0][0]);
    expect(authorize.searchParams.get('client_id')).toBe('registered-client-id');
    expect(authorize.searchParams.get('scope')).toBe(expected);
});

it.each(['http://localhost:5173', 'https://localhost:5173'])(
    'completes a registered-client PKCE round trip on %s',
    async (localOrigin) => {
        const localClientId = 'my-app-development';
        const redirectUri = `${localOrigin}/`;
        browser.location.origin = localOrigin;
        browser.location.href = `${localOrigin}/app/report?a=a&p=p#chart`;
        const initialize = async () => {
            vi.resetModules();
            const { Env } = await import('../../env');
            Env.init({
                name: 'local',
                version: '1',
                type: 'development',
                isLocalDev: true,
                isDocker: false,
                endpoints: { studio: issuer, zeno: issuer, sts: issuer },
                oauth: { clientId: localClientId, redirectUri, scopes: ['openid', 'content:read'] },
            });
            return import('./oauth');
        };
        vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
            const url = String(input);
            requests.push({ url, init });
            if (url.endsWith('/.well-known/oauth-authorization-server')) {
                return Response.json({
                    issuer,
                    authorization_endpoint: 'https://auth.dev1.vertesia.io/oauth/authorize',
                    token_endpoint: tokenEndpoint,
                });
            }
            if (url === tokenEndpoint) {
                const claims = {
                    iss: issuer,
                    client_id: localClientId,
                    exp: Date.now() / 1000 + 3600,
                    account: { id: 'a' },
                    project: { id: 'p' },
                };
                return Response.json({
                    access_token: `e30.${btoa(JSON.stringify(claims))}.signature`,
                    token_type: 'Bearer',
                });
            }
            throw new Error(`Unexpected request: ${url}`);
        });
        const oauth = await initialize();
        void oauth.getAppOAuthToken();
        await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
        const authorize = new URL(replace.mock.calls[0][0]);
        const txn = JSON.parse(storage.get('vertesia.oauth.transaction') ?? '{}');
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txn.verifier));
        expect(authorize.searchParams.get('client_id')).toBe(localClientId);
        expect(authorize.searchParams.get('redirect_uri')).toBe(redirectUri);
        expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
        expect(authorize.searchParams.get('code_challenge')).toBe(Buffer.from(digest).toString('base64url'));
        browser.location.href = `${redirectUri}?code=local-code&state=${authorize.searchParams.get('state')}`;
        const callback = await initialize();
        const token = await callback.getAppOAuthToken();
        const exchange = requests.find((request) => request.url === tokenEndpoint);
        const body = exchange?.init?.body as URLSearchParams;
        expect(body.get('client_id')).toBe(localClientId);
        expect(body.get('redirect_uri')).toBe(redirectUri);
        expect(body.get('code_verifier')).toBe(txn.verifier);
        expect(body.has('client_secret')).toBe(false);
        expect(browser.location.href).toBe(`${localOrigin}/app/report?a=a&p=p#chart`);
        expect(await callback.getAppOAuthToken()).toBe(token);
        expect(requests.filter((request) => request.url === tokenEndpoint)).toHaveLength(1);
        expect(requests.every((request) => new URL(request.url).origin === new URL(issuer).origin)).toBe(true);
    },
);

it('allows a complete OAuth round trip through loopback HTTP services in local development', async () => {
    const localIssuer = 'http://localhost:8093';
    const localOrigin = 'http://localhost:8094';
    const localClientId = `${localOrigin}/.well-known/oauth-client/vertesia-app`;
    const redirectUri = `${localOrigin}/app/`;
    browser.location.origin = localOrigin;
    browser.location.href = `${redirectUri}?a=a&p=p`;
    const initialize = async () => {
        vi.resetModules();
        const { Env } = await import('../../env');
        Env.init({
            name: 'local',
            version: '1',
            type: 'development',
            isLocalDev: true,
            isDocker: false,
            endpoints: { studio: 'http://localhost:8091', zeno: 'http://localhost:8092', sts: localIssuer },
            oauth: {
                clientId: localClientId,
                redirectUri,
                scopes: ['openid', 'content:read'],
                resource: `${localIssuer}/`,
            },
        });
        return import('./oauth');
    };
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        requests.push({ url, init });
        if (url === `${localIssuer}/.well-known/oauth-authorization-server`) {
            return Response.json({
                issuer: localIssuer,
                authorization_endpoint: `https://localhost:8098/oauth/authorize?issuer=${encodeURIComponent(localIssuer)}`,
                token_endpoint: `${localIssuer}/oauth/token`,
                revocation_endpoint: `${localIssuer}/oauth/revoke`,
            });
        }
        if (url === `${localIssuer}/oauth/token`) {
            return Response.json({
                access_token: `e30.${btoa(
                    JSON.stringify({
                        iss: localIssuer,
                        client_id: localClientId,
                        exp: Date.now() / 1000 + 3600,
                        account: { id: 'a' },
                        project: { id: 'p' },
                    }),
                )}.signature`,
                token_type: 'Bearer',
            });
        }
        throw new Error(`Unexpected request: ${url}`);
    });

    const oauth = await initialize();
    void oauth.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
    const authorize = new URL(replace.mock.calls[0][0]);
    expect(authorize.origin).toBe('https://localhost:8098');
    expect(authorize.searchParams.get('resource')).toBe(`${localIssuer}/`);
    browser.location.href = `${redirectUri}?code=local-code&state=${authorize.searchParams.get('state')}`;

    const callback = await initialize();
    await expect(callback.getAppOAuthToken()).resolves.toBeTruthy();
    expect(requests.some(({ url }) => url === `${localIssuer}/oauth/token`)).toBe(true);
});

it.each([
    [false, 'http://localhost:8093'],
    [true, 'http://token.internal:8093'],
])('rejects HTTP OAuth services outside local loopback development: local=%s issuer=%s', async (isLocalDev, sts) => {
    vi.resetModules();
    const { Env } = await import('../../env');
    Env.init({
        name: 'unsafe',
        version: '1',
        type: 'development',
        isLocalDev,
        isDocker: false,
        endpoints: { studio: sts, zeno: sts, sts },
        oauth: { clientId: 'local-client', redirectUri: `${origin}/app` },
    });
    const oauth = await import('./oauth');
    await expect(oauth.getAppOAuthToken()).rejects.toThrow('loopback HTTP');
    expect(requests).toHaveLength(0);
});

it('prefers an STS fragment token over OAuth', async () => {
    const oauth = await setup();
    storage.set('auth_state', 'state');
    storage.set('auth_state_expiry', String(Date.now() + 60000));
    Object.assign(browser.location, { hash: `#token=${jwt()}&state=state` });
    expect(oauth.usesAppOAuth()).toBe(false);
});
async function loginOffline() {
    const initial = await setup(true);
    void initial.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
    const authorize = new URL(replace.mock.calls[0][0]);
    browser.location.href = `${origin}/app?code=code&state=${authorize.searchParams.get('state')}`;
    const oauth = await setup(true);
    await oauth.getAppOAuthToken();
    requests = [];
    replace.mockClear();
    return oauth;
}
it('keeps refresh credentials only in memory and revokes the latest one on logout', async () => {
    const oauth = await loginOffline();
    expect(storage.get('vertesia.oauth.access')).not.toContain('refresh-credential');
    expect(await oauth.getAppOAuthToken(true)).toBeTruthy();
    const exchange = requests.find((request) => request.url.endsWith('/oauth/token'));
    if (!(exchange?.init?.body instanceof URLSearchParams)) throw new Error('Missing refresh grant');
    expect(exchange.init.body.get('grant_type')).toBe('refresh_token');
    expect(exchange.init.body.get('refresh_token')).toBe('refresh-credential');
    // A refresh does not redirect, so it must not fetch the client document a new login prefetches.
    expect(requests.some((request) => request.url === clientId)).toBe(false);
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(null, { status: 200 })),
    );
    await oauth.revokeAppOAuthSession();
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toBe(`${issuer}/oauth/revoke`);
    const body = vi.mocked(fetch).mock.calls[0][1]?.body as URLSearchParams;
    expect(body.get('token')).toBe('refresh-credential');
    expect(storage.has('vertesia.oauth.access')).toBe(false);
});
it.each([
    { stored: true, kept: true },
    { stored: undefined, kept: false },
    { stored: 'unexpected', kept: false },
])('keeps only a boolean default-project flag across a refresh: $stored', async ({ stored, kept }) => {
    const oauth = await loginOffline();
    const session = JSON.parse(storage.get('vertesia.oauth.access') ?? '');
    storage.set('vertesia.oauth.access', JSON.stringify({ ...session, defaultProject: stored }));
    await oauth.getAppOAuthToken(true);
    expect(requests.some(({ url }) => url === tokenEndpoint)).toBe(true);
    expect(JSON.parse(storage.get('vertesia.oauth.access') ?? '').defaultProject).toBe(kept);
});
it('starts a fresh authorization when the refresh endpoint is unreachable', async () => {
    const oauth = await loginOffline();
    const original = fetch;
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
            if (String(input).endsWith('/oauth/token')) throw new TypeError('Network unavailable');
            return original(input, init);
        }),
    );
    void oauth.getAppOAuthToken(true);
    await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
    expect(storage.has('vertesia.oauth.access')).toBe(false);
});
it('does not recover refresh credentials from browser storage after reload', async () => {
    await loginOffline();
    const reloaded = await setup(true);
    void reloaded.getAppOAuthToken(true);
    await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
    expect(requests.some(({ url }) => url.endsWith('/oauth/token'))).toBe(false);
});
it('does not let a forged fragment suppress OAuth without a matching state', async () => {
    const oauth = await setup();
    Object.assign(browser.location, { hash: `#token=${jwt()}&state=forged` });
    expect(oauth.usesAppOAuth()).toBe(true);
});

it('routes a state-bound regional legacy token through branch STS without starting OAuth', async () => {
    const oauth = await setup();
    const { Env } = await import('../../env');
    Env.endpoints.sts = 'https://token-server-dev-example.api.dev1.vertesia.io';
    storage.set('auth_state', 'state');
    storage.set('auth_state_expiry', String(Date.now() + 60000));
    Object.assign(browser.location, { hash: `#token=${jwt()}&state=state` });
    expect(oauth.usesAppOAuth()).toBe(false);
    storage.delete('auth_state');
    expect(oauth.usesAppOAuth()).toBe(true);
});

it.each([false, true])('uses the discovered revocation endpoint after refresh=%s', async (refresh) => {
    tokenEndpoint = `${issuer}/custom/exchange`;
    revocationEndpoint = `${issuer}/sessions/invalidate`;
    const oauth = await loginOffline();
    if (refresh) {
        revocationEndpoint = `${issuer}/sessions/invalidate-v2`;
        await oauth.getAppOAuthToken(true);
    }
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(null, { status: 200 })),
    );
    await oauth.revokeAppOAuthSession();
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toBe(revocationEndpoint);
    const body = vi.mocked(fetch).mock.calls[0][1]?.body as URLSearchParams;
    expect(body.get('token')).toBe('refresh-credential');
    expect(body.get('client_id')).toBe(clientId);
    expect(storage.has('vertesia.oauth.access')).toBe(false);
});

it('rejects an insecure discovered revocation endpoint', async () => {
    revocationEndpoint = 'http://insecure.example/revoke';
    const oauth = await setup(true);
    await expect(oauth.getAppOAuthToken()).rejects.toThrow();
    expect(replace).not.toHaveBeenCalled();
    expect(requests.some(({ url }) => url === tokenEndpoint)).toBe(false);
});

it('discovers a path issuer while preserving the physical platform resource and branch consent', async () => {
    const tenantIssuer = `${issuer}/env/dev1/dev-feature`;
    const oauth = await setup(false, { issuer: tenantIssuer, resource: `${issuer}/` });
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL, init?: RequestInit) => {
            const url = String(input);
            requests.push({ url, init });
            if (url === clientId)
                return Response.json({ scope: 'openid profile content:read', redirect_uris: [`${origin}/app`] });
            if (url === `${tenantIssuer}/token`) {
                if (!(init?.body instanceof URLSearchParams)) throw new Error('Expected a token request body');
                expect(init.body.get('resource')).toBe(`${issuer}/`);
                return Response.json({ access_token: jwt(tenantIssuer), token_type: 'Bearer' });
            }
            expect(url).toBe(`${issuer}/.well-known/oauth-authorization-server/env/dev1/dev-feature`);
            return Response.json({
                issuer: tenantIssuer,
                authorization_endpoint: `https://auth.dev1.vertesia.io/oauth/authorize?issuer=${encodeURIComponent(tenantIssuer)}`,
                token_endpoint: `${tenantIssuer}/token`,
            });
        }),
    );
    void oauth.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const authorize = new URL(replace.mock.calls[0][0]);
    expect(authorize.searchParams.get('issuer')).toBe(tenantIssuer);
    expect(authorize.searchParams.get('resource')).toBe(`${issuer}/`);
    expect(JSON.parse(storage.get('vertesia.oauth.transaction') ?? '{}').issuer).toBe(tenantIssuer);
    browser.location.href = `${origin}/app?code=tenant-code&state=${authorize.searchParams.get('state')}`;
    const callback = await setup(false, { issuer: tenantIssuer, resource: `${issuer}/` });
    const token = await callback.getAppOAuthToken();
    expect(JSON.parse(atob(token.split('.')[1])).iss).toBe(tenantIssuer);
    expect(requests.some((request) => request.url === `${tenantIssuer}/token`)).toBe(true);
});

it.each(['url', 'configured'])('preserves a %s account when its remembered project is rejected', async (kind) => {
    local.set('composableai.lastSelectedAccountId', 'saved-account');
    local.set('composableai.lastSelectedProjectId-saved-account', 'deleted-project');
    browser.location.href = `${origin}/app${kind === 'url' ? '?a=saved-account' : ''}`;
    const defaults = kind === 'configured' ? { accountId: 'saved-account' } : undefined;
    const initial = await setup(false, defaults);
    void initial.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const first = new URL(replace.mock.calls[0][0]);
    expect(first.searchParams.get('project_id')).toBe('deleted-project');
    browser.location.href = `${origin}/app?error=requested_scope_unavailable&state=${first.searchParams.get('state')}`;
    const callback = await setup(false, defaults);
    void callback.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(2));
    const retry = new URL(replace.mock.calls[1][0]);
    expect(retry.searchParams.get('account_id')).toBe('saved-account');
    expect(retry.searchParams.has('project_id')).toBe(false);
    expect(local.has('composableai.lastSelectedProjectId-saved-account')).toBe(false);
    browser.location.href = `${origin}/app?error=requested_scope_unavailable&state=${retry.searchParams.get('state')}`;
    const failedRetry = await setup(false, defaults);
    await expect(failedRetry.getAppOAuthToken()).rejects.toMatchObject({ name: 'RequestedScopeUnavailableError' });
    expect(replace).toHaveBeenCalledTimes(2);
});

it('keeps a session on an account without a project instead of authorizing again', async () => {
    // The server approves a first-party session on an account that offers no project yet, without a refresh token.
    browser.location.href = `${origin}/app?a=empty`;
    local.set('composableai.lastSelectedAccountId', 'empty');
    grant = { access_token: jwt(issuer, { account: 'empty' }), token_type: 'Bearer' };
    const oauth = await setup(true);
    void oauth.getAppOAuthToken();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    const authorize = new URL(replace.mock.calls[0][0]);
    expect(authorize.searchParams.get('account_id')).toBe('empty');
    expect(authorize.searchParams.has('project_id')).toBe(false);

    browser.location.href = `${origin}/app?code=one-time-code&state=${authorize.searchParams.get('state')}`;
    const callback = await setup(true);
    const token = await callback.getAppOAuthToken();
    expect(browser.location.href).toBe(`${origin}/app?a=empty`);
    expect(await callback.getAppOAuthToken()).toBe(token);

    // A reload of the landing page reuses the token: it names no project, and the selection names none either.
    const reloaded = await setup(true);
    expect(await reloaded.getAppOAuthToken()).toBe(token);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(requests.filter((request) => request.url.endsWith('/oauth/token'))).toHaveLength(1);
});

describe('with the project picker', () => {
    const accounts = [
        {
            id: 'a',
            name: 'Alpha',
            projects: [
                { id: 'p', name: 'First' },
                { id: 'p2', name: 'Second' },
            ],
        },
        { id: 'b', name: 'Beta', projects: [{ id: 'q', name: 'Other' }] },
    ];
    const refusals = {
        several: {
            status: 409,
            body: {
                error: 'project_selection_required',
                project_selection: { reason: 'several_available', accounts },
            },
        },
        unavailable: {
            status: 403,
            body: {
                error: 'requested_scope_unavailable',
                project_selection: { reason: 'requested_unavailable', accounts },
            },
        },
    };

    interface SignInOptions {
        granted?: string;
        refused?: { status: number; body: object };
        offerProjectChoice?: boolean;
        picker?: boolean;
        supported?: boolean;
    }

    /** Sign in from `path` until the code is redeemed, for a token or a refusal. */
    async function signIn(path: string, options: SignInOptions = {}) {
        const { granted = jwt(), refused, offerProjectChoice, picker = true, supported = true } = options;
        const others = vi.mocked(fetch).getMockImplementation();
        vi.mocked(fetch).mockImplementation(async (input, init) => {
            if (!others) throw new Error('Expected a fetch stub');
            const response = await others(input, init);
            if (refused && String(input) === tokenEndpoint)
                return Response.json(refused.body, { status: refused.status });
            if (!String(input).includes('/.well-known/oauth-authorization-server')) return response;
            return Response.json({ ...(await response.json()), project_selection_supported: supported });
        });
        browser.location.href = `${origin}${path}`;
        const started = await setup(false, {}, picker);
        void started.getAppOAuthToken(false, { offerProjectChoice });
        await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
        const authorize = new URL(replace.mock.calls[0][0]);
        grant = { access_token: granted, token_type: 'Bearer' };
        browser.location.href = `${origin}/app?code=one-time-code&state=${authorize.searchParams.get('state')}`;
        const oauth = await setup(false, {}, picker);
        return { oauth, authorize, result: oauth.getAppOAuthToken() };
    }

    it.each([
        { opened: 'the requested project', token: jwt(), path: '/app/report?a=a&p=p#chart' },
        { opened: 'the only project', token: jwt(), path: '/app/report' },
        { opened: 'an account without a project', token: jwt(issuer, { account: 'a' }), path: '/app/report?a=a' },
    ])('opens $opened that the server granted', async ({ token, path }) => {
        const { authorize, result } = await signIn(path, { granted: token });
        expect(await result).toBe(token);
        expect(authorize.searchParams.get('project_selection')).toBe('true');
        expect(new URL(browser.location.href).pathname).toBe('/app/report');
    });

    it('asks which project to open when the server refuses to pick one, without signing in again', async () => {
        const { result, oauth } = await signIn('/app/report?view=x#chart', { refused: refusals.several });
        const error = await result.catch((reason: unknown) => reason);
        expect(error).toMatchObject({
            name: 'ProjectSelectionRequiredError',
            projectSelection: { reason: 'several_available', accounts },
        });
        expect(browser.location.href).toBe(`${origin}/app/report?view=x#chart`);
        expect(storage.has('vertesia.oauth.access')).toBe(false);
        // The page mounts after the failed login and asks for the token again.
        await expect(oauth.getAppOAuthToken()).rejects.toBe(error);
        expect(replace).toHaveBeenCalledTimes(1);
    });

    it.each([
        { named: 'in the address', path: '/app/report?a=a&p=gone' },
        { named: 'by this browser', path: '/app/report', remembered: true },
    ])('offers the choices when the project named $named is refused', async ({ path, remembered }) => {
        if (remembered) {
            local.set('composableai.lastSelectedAccountId', 'a');
            local.set('composableai.lastSelectedProjectId-a', 'gone');
        }
        const { result, authorize } = await signIn(path, { refused: refusals.unavailable });
        await expect(result).rejects.toMatchObject({
            name: 'RequestedScopeUnavailableError',
            accountId: 'a',
            projectId: 'gone',
            projectSelection: { reason: 'requested_unavailable', accounts },
        });
        expect(authorize.searchParams.get('project_id')).toBe('gone');
        expect(browser.location.href).toBe(`${origin}${path}`);
        expect(local.has('composableai.lastSelectedProjectId-a')).toBe(false);
    });

    it('reports any other refusal of the code as a failed sign-in', async () => {
        const { result } = await signIn('/app', { refused: { status: 400, body: { error: 'invalid_grant' } } });
        await expect(result).rejects.toThrow('OAuth code exchange failed (400)');
    });

    it('asks again without the project another user of this browser left', async () => {
        local.set('composableai.lastSelectedUser', 'someone-else');
        local.set('composableai.lastSelectedAccountId', 'a');
        local.set('composableai.lastSelectedProjectId-a', 'p');
        const { authorize } = await signIn('/app/report');
        expect(authorize.searchParams.get('project_id')).toBe('p');
        await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(2));
        const again = new URL(replace.mock.calls[1][0]);
        expect(again.searchParams.has('account_id')).toBe(false);
        expect(again.searchParams.has('project_id')).toBe(false);
        expect(storage.has('vertesia.oauth.access')).toBe(false);
        expect(local.get('composableai.lastSelectedUser')).toBe('user');
    });

    it.each([
        { next: '/app/store', asks: true, because: 'nobody chose its project' },
        { next: '/app/store?a=a&p=p', asks: false, because: 'the address names its project' },
    ])('after a page with its own choice, opening $next asks: $asks, because $because', async ({ next, asks }) => {
        const token = jwt();
        const { result } = await signIn('/app/consent', { granted: token, offerProjectChoice: false });
        await result;

        replace.mockClear();
        browser.location.href = `${origin}${next}`;
        const opened = (await setup(false, {}, true)).getAppOAuthToken(false, { offerProjectChoice: true });
        if (!asks) {
            expect(await opened).toBe(token);
            return;
        }
        await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
        expect(new URL(replace.mock.calls[0][0]).searchParams.get('project_selection')).toBe('true');
    });

    it('asks for the choices when the server opens no default project for a page with its own choice', async () => {
        const { authorize, result } = await signIn('/app/consent', { offerProjectChoice: false });
        await result;
        expect(authorize.searchParams.has('project_selection')).toBe(false);
        // A later sign-in of the same page, with nothing stored.
        replace.mockClear();
        browser.location.href = `${origin}/app/consent`;
        storage.clear();
        void (await setup(false, {}, true)).getAppOAuthToken(false, { offerProjectChoice: false });
        await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
        const refused = new URL(replace.mock.calls[0][0]).searchParams.get('state');
        browser.location.href = `${origin}/app?error=project_selection_required&state=${refused}`;
        void (await setup(false, {}, true)).getAppOAuthToken(false, { offerProjectChoice: false });
        await vi.waitFor(() => expect(replace).toHaveBeenCalledTimes(2));
        expect(new URL(replace.mock.calls[1][0]).searchParams.get('project_selection')).toBe('true');
        expect(browser.location.href).toBe(`${origin}/app/consent`);
    });

    it('stops when the server requires a choice that it cannot offer', async () => {
        const { result } = await signIn('/app/consent', { offerProjectChoice: false, supported: false });
        await result;
        replace.mockClear();
        browser.location.href = `${origin}/app/consent`;
        storage.clear();
        void (await setup(false, {}, true)).getAppOAuthToken(false, { offerProjectChoice: false });
        await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
        const refused = new URL(replace.mock.calls[0][0]).searchParams.get('state');
        browser.location.href = `${origin}/app?error=project_selection_required&state=${refused}`;
        const { getAppOAuthToken } = await setup(false, {}, true);
        await expect(getAppOAuthToken(false, { offerProjectChoice: false })).rejects.toThrow(
            'project_selection_required',
        );
        // The application asks again once it has rendered.
        await expect(getAppOAuthToken()).rejects.toThrow('project_selection_required');
        expect(replace).toHaveBeenCalledOnce();
    });

    it('asks after a page with its own choice opened the project another user of this browser left', async () => {
        local.set('composableai.lastSelectedUser', 'someone-else');
        local.set('composableai.lastSelectedAccountId', 'a');
        local.set('composableai.lastSelectedProjectId-a', 'p');
        const { result } = await signIn('/app/consent', { granted: jwt(), offerProjectChoice: false });
        await result;

        replace.mockClear();
        browser.location.href = `${origin}/app/store`;
        void (await setup(false, {}, true)).getAppOAuthToken(false, { offerProjectChoice: true });
        await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());
        const authorize = new URL(replace.mock.calls[0][0]);
        expect(authorize.searchParams.get('project_selection')).toBe('true');
        expect(authorize.searchParams.has('project_id')).toBe(false);
    });

    it.each([
        { reason: 'the page has its own choice', offerProjectChoice: false },
        { reason: 'the picker is off', picker: false },
        { reason: 'the server does not say it supports it', supported: false },
    ])('does not ask for the refusal when $reason', async (options) => {
        const { authorize, result } = await signIn('/app?a=a&p=p', options);
        expect(await result).toBeTruthy();
        expect(authorize.searchParams.has('project_selection')).toBe(false);
    });
});
