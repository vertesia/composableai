// The federated sign-in server (src/tool-server/federation.ts), end to end: a fake identity provider that rotates
// refresh tokens and detects their reuse, a fake token service, and a fake Redis REST store shared by two server
// instances. Every request the server sends goes through the fetch below.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Hono } from 'hono';

const entry = new URL('../../src/tool-server/federation.ts', import.meta.url);
const bundled = await build({
    entryPoints: [entry.pathname],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    logLevel: 'silent',
});
const scratch = await mkdtemp(path.join(tmpdir(), 'federation-server-test-'));
const bundlePath = path.join(scratch, 'federation.mjs');
await writeFile(bundlePath, bundled.outputFiles[0].text);
const federationUrl = pathToFileURL(bundlePath).href;
// Two server instances: separate module state (renewal dedupe, store client), one shared session store.
const instanceA = await import(`${federationUrl}?instance=a`);
const instanceB = await import(`${federationUrl}?instance=b`);
const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };

const ORIGIN = 'https://app.example.com';
const ISSUER = 'https://idp.example.com/tenant';
const KV = 'https://kv.example.com';
const SECRET = 'x'.repeat(40);
const project = '0123456789abcdef01234567';
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (claims) => `${b64({ alg: 'RS256' })}.${b64(claims)}.sig`;
const nowSeconds = () => Math.floor(Date.now() / 1000);
const quiet = console.warn;
const quietError = console.error;

// The default sign-out is tested with the setting unset, whatever the caller's environment holds.
delete process.env.APP_OIDC_PROVIDER_SIGN_OUT;
Object.assign(process.env, {
    VITE_OIDC_FEDERATION_CONNECTION_ID: 'conn-1',
    VITE_VERTESIA_STS_URL: 'https://sts.example.com',
    APP_OIDC_ISSUER: ISSUER,
    APP_OIDC_CLIENT_ID: 'idp-client',
    APP_OIDC_CLIENT_SECRET: 'idp-secret',
    APP_SESSION_SECRET: SECRET,
    APP_FEDERATION_CLIENT_ID: 'vts-client',
    APP_FEDERATION_CLIENT_SECRET: 'vts-secret',
    // The names Vercel's Redis integration sets.
    KV_REST_API_URL: KV,
    KV_REST_API_TOKEN: 'kv-token',
});

// The fake provider rotates refresh tokens: each one works once.
const idp = {
    nonce: undefined,
    sub: 'u1',
    idTokenExp: () => nowSeconds() + 3600,
    claims: {},
    refreshCalls: 0,
    refreshIdToken: true,
    refreshDelayMs: 0,
    /** 'refusal': the provider's own 400, issuing nothing; 'gateway' and 'gateway-json': the provider rotates the
     * token, then a gateway's 504, or its JSON 502, is all that reaches the server. */
    refreshFailure: undefined,
    /** The revocation endpoint never answers: only the server's own timeout ends the request. */
    revokeStalls: false,
    /** The token endpoint never answers a refresh: only the server's own timeout ends the request. */
    refreshStalls: false,
    validRefresh: new Set(),
    issued: 0,
    revoked: [],
    // Refresh token reuse detection (RFC 9700, 4.14.2): a spent refresh token used again revokes the whole family.
    spent: new Set(),
    reuseDetected: 0,
};
const stsCalls = [];
/** The fake Redis: key -> { value, expires }. */
const kv = new Map();
const kvCalls = [];
/** Commands the fake Redis fails once, to simulate an outage. */
const kvFailures = new Set();
/** The nth command of a name, from now, that the fake Redis fails. */
const kvFailNth = new Map();
const idToken = () =>
    jwt({
        iss: ISSUER,
        aud: 'idp-client',
        nonce: idp.nonce,
        exp: idp.idTokenExp(),
        iat: nowSeconds(),
        sub: idp.sub,
        ...idp.claims,
    });

function redis(command) {
    const [name, key, ...args] = command;
    kvCalls.push(name);
    if (kvFailures.delete(name)) throw new Error('store unavailable');
    if (kvFailNth.has(name)) {
        const left = kvFailNth.get(name) - 1;
        if (left === 0) {
            kvFailNth.delete(name);
            throw new Error('store unavailable');
        }
        kvFailNth.set(name, left);
    }
    const entry = kv.get(key);
    const live = entry && entry.expires > Date.now() ? entry : undefined;
    switch (name) {
        case 'GET':
            return live?.value ?? null;
        case 'SET': {
            const [value, unit, ttl, nx] = args;
            assert.ok(unit === 'EX' || unit === 'PX', unit);
            if (nx === 'NX' && live) return null;
            kv.set(key, { value, expires: Date.now() + Number(ttl) * (unit === 'EX' ? 1000 : 1) });
            return 'OK';
        }
        case 'DEL':
            return kv.delete(key) ? 1 : 0;
        case 'EVAL': {
            if (command[1].includes("'DEL'")) {
                // EVAL <script> 1 <key> <token>: release a lease only while the token holds it.
                const [, , , leaseKey, token] = command;
                const lease = kv.get(leaseKey);
                if (lease && lease.expires > Date.now() && lease.value === token) return kv.delete(leaseKey) ? 1 : 0;
                return 0;
            }
            // EVAL <script> 1 <key> <version> <value> <ttl>: the compare-and-set the store sends.
            const [script, , evalKey, version, value, ttl] = command.slice(1);
            assert.match(script, /redis\.call\('GET', KEYS\[1\]\)/);
            const current = kv.get(evalKey);
            if (!current || current.expires <= Date.now() || !current.value.startsWith(`${version}:`)) return 0;
            kv.set(evalKey, { value, expires: Date.now() + Number(ttl) * 1000 });
            return 1;
        }
        default:
            throw new Error(`unexpected redis command ${name}`);
    }
}

globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    // Every request the server sends is bounded, so a stalled store or provider cannot hold a sign-in, a renewal
    // or a sign-out.
    assert.ok(init.signal instanceof AbortSignal, `a timeout on ${url}`);
    if (url === KV) {
        assert.equal(init.redirect, 'error', 'no redirect with the store token');
        assert.equal(init.headers.authorization, 'Bearer kv-token');
        try {
            return Response.json({ result: redis(JSON.parse(init.body)) });
        } catch (error) {
            return Response.json({ error: error.message }, { status: 500 });
        }
    }
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
        return Response.json({
            issuer: ISSUER,
            authorization_endpoint: `${ISSUER}/authorize`,
            token_endpoint: `${ISSUER}/token`,
            end_session_endpoint: `${ISSUER}/logout`,
            revocation_endpoint: `${ISSUER}/revoke`,
        });
    }
    if (url === 'https://plain.example.com/.well-known/openid-configuration') {
        return Response.json({
            issuer: 'https://plain.example.com',
            authorization_endpoint: 'https://plain.example.com/authorize',
            token_endpoint: 'http://plain.example.com/token',
        });
    }
    if (url === `${ISSUER}/revoke`) {
        assert.equal(init.redirect, 'error', 'no redirect with credentials');
        if (idp.revokeStalls) {
            return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
        }
        const form = new URLSearchParams(init.body);
        assert.equal(form.get('client_secret'), 'idp-secret');
        idp.revoked.push(form.get('token'));
        idp.validRefresh.delete(form.get('token'));
        return new Response(null, { status: 200 });
    }
    if (url === `${ISSUER}/token`) {
        assert.equal(init.redirect, 'error', 'no redirect with credentials');
        const form = new URLSearchParams(init.body);
        assert.equal(form.get('client_id'), 'idp-client');
        assert.equal(form.get('client_secret'), 'idp-secret');
        const refresh = form.get('grant_type') === 'refresh_token';
        if (refresh) {
            idp.refreshCalls++;
            if (idp.refreshStalls) {
                return new Promise((_, reject) =>
                    init.signal.addEventListener('abort', () => reject(init.signal.reason)),
                );
            }
            if (idp.refreshFailure === 'refusal') {
                return Response.json({ error: 'invalid_request' }, { status: 400 });
            }
            // The provider accepts the refresh token, then takes a while to answer.
            const presented = form.get('refresh_token');
            if (idp.spent.has(presented)) {
                idp.reuseDetected++;
                idp.validRefresh.clear();
            }
            const valid = idp.validRefresh.delete(presented);
            idp.spent.add(presented);
            if (idp.refreshDelayMs) await new Promise((r) => setTimeout(r, idp.refreshDelayMs));
            // Held: the test sees the refresh start, does what must happen meanwhile, then lets it answer.
            const held = idp.heldRefresh;
            if (held) {
                held.started();
                await held.released;
            }
            if (!valid) return Response.json({ error: 'invalid_grant' }, { status: 400 });
            if (idp.refreshFailure?.startsWith('gateway')) {
                idp.validRefresh.add(`refresh-${++idp.issued}`);
                return idp.refreshFailure === 'gateway-json'
                    ? Response.json({ error: 'bad_gateway', message: 'upstream reset' }, { status: 502 })
                    : new Response('upstream timeout', { status: 504 });
            }
        } else {
            assert.ok(form.get('code_verifier'), 'PKCE verifier sent');
        }
        const refreshToken = `refresh-${++idp.issued}`;
        idp.validRefresh.add(refreshToken);
        return Response.json({
            ...(!refresh || idp.refreshIdToken ? { id_token: idToken() } : {}),
            access_token: 'idp-access',
            refresh_token: refreshToken,
            expires_in: 3600,
        });
    }
    if (url === 'https://sts.example.com/oauth/token') {
        assert.equal(init.redirect, 'error', 'no redirect with the provider token');
        stsCalls.push(JSON.parse(init.body));
        return Response.json({ access_token: 'vertesia-token', expires_in: 300, scope: 'content:read' });
    }
    throw new Error(`unexpected fetch ${url}`);
};

const appA = new Hono();
instanceA.registerFederationRoutes(appA);
const appB = new Hono();
instanceB.registerFederationRoutes(appB);

const jar = new Map();
function remember(response, into = jar) {
    for (const header of response.headers.getSetCookie()) {
        const [pair, ...attributes] = header.split(';');
        const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
        assert.match(header, /Secure/);
        assert.match(header, /Path=\//);
        if (attributes.some((a) => /max-age=0/i.test(a)) || value === '') {
            into.delete(name);
        } else {
            into.set(name, value);
            assert.match(header, /HttpOnly/);
        }
    }
}
const cookieHeader = (from) => [...from].map(([k, v]) => `${k}=${v}`).join('; ');
async function call(method, pathAndQuery, { origin = ORIGIN, body, cookies = jar, store = true, app = appA } = {}) {
    const headers = { ...(origin ? { origin } : {}), ...(cookies?.size ? { cookie: cookieHeader(cookies) } : {}) };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await app.fetch(
        new Request(`${ORIGIN}${pathAndQuery}`, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
            redirect: 'manual',
        }),
    );
    if (store) remember(response, cookies);
    return response;
}

async function aesKey() {
    const material = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`vertesia-federated-session:${SECRET}`),
    );
    return crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['decrypt']);
}
/** Opens a sealed value as the server does: bound to its purpose. */
async function unseal(value, purpose) {
    const sealed = Buffer.from(value, 'base64url');
    const plain = await crypto.subtle.decrypt(
        {
            name: 'AES-GCM',
            iv: sealed.subarray(0, 12),
            additionalData: new TextEncoder().encode(`vertesia-federated:${purpose}`),
        },
        await aesKey(),
        sealed.subarray(12),
    );
    return JSON.parse(new TextDecoder().decode(plain));
}
const SESSION_COOKIE = '__Host-vertesia_fed_session';
const sessionId = async (cookies = jar) =>
    cookies.has(SESSION_COOKIE) ? (await unseal(cookies.get(SESSION_COOKIE), 'session-cookie')).id : undefined;
const storeKey = async (id) =>
    `vertesia-fed-session:${Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id))).toString('base64url')}`;
/** The stored session a cookie jar names, decrypted as the server does, with its version. */
async function storedSession(cookies = jar) {
    const id = await sessionId(cookies);
    const key = id && (await storeKey(id));
    const entry = key && kv.get(key);
    if (!entry) return undefined;
    const separator = entry.value.indexOf(':');
    return {
        version: Number(entry.value.slice(0, separator)),
        ...(await unseal(entry.value.slice(separator + 1), `session-record:${key}`)),
    };
}
const exchange = (options) => call('POST', '/api/auth/federation/token', { body: { project_id: project }, ...options });
const setsNoSessionCookie = (response) =>
    assert.ok(
        !response.headers.getSetCookie().some((h) => h.includes(SESSION_COOKIE)),
        'the session cookie is never written by a renewal',
    );

async function signIn(returnTo = '/app/', cookies = jar) {
    const response = await call('GET', `/api/auth/federation/login?return_to=${encodeURIComponent(returnTo)}`, {
        cookies,
    });
    assert.equal(response.status, 302);
    const authorize = new URL(response.headers.get('location'));
    idp.nonce = authorize.searchParams.get('nonce');
    return { authorize, state: authorize.searchParams.get('state') };
}
/** Holds the provider's next refresh answer: `started` resolves once the refresh reached it, `release()` lets it
 * answer. Ordering by these events, not by delays, keeps a slow runner from finishing the refresh first. */
function holdRefresh() {
    let started;
    let release;
    const hold = {
        started: new Promise((resolve) => {
            started = resolve;
        }),
        release: () => {
            idp.heldRefresh = undefined;
            release();
        },
    };
    idp.heldRefresh = {
        started,
        released: new Promise((resolve) => {
            release = resolve;
        }),
    };
    return hold;
}
const finish = (state, code = 'c', cookies = jar) =>
    call('GET', `/api/auth/federation/callback?code=${code}&state=${state}`, { cookies });

test('federated sign-in server', async (t) => {
    t.after(async () => {
        globalThis.fetch = originalFetch;
        process.env = originalEnv;
        await rm(scratch, { recursive: true, force: true });
    });
    // 1. Sign-in redirects to the provider with PKCE.
    let { authorize, state } = await signIn('/app/page?x=1#top');
    assert.equal(authorize.origin + authorize.pathname, `${ISSUER}/authorize`);
    assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authorize.searchParams.get('redirect_uri'), `${ORIGIN}/api/auth/federation/callback`);

    // 2. A forged state is refused; the pending sign-in is then used once. The cookie names a stored session.
    const pendingCookies = new Map(jar);
    assert.equal((await finish('forged')).status, 400);
    jar.clear();
    for (const [k, v] of pendingCookies) jar.set(k, v);
    let response = await finish(state);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), `${ORIGIN}/app/page?x=1#top`);
    assert.ok(jar.has(SESSION_COOKIE), 'session cookie set');
    let stored = await storedSession();
    assert.equal(stored.version, 1);
    assert.equal(stored.subject, 'u1');
    assert.ok(!jar.get(SESSION_COOKIE).includes(stored.refresh_token), 'the cookie holds no provider token');
    assert.ok(![...kv.values()].some((e) => e.value.includes('refresh-')), 'the store holds only ciphertext');

    // 3. The exchange uses only the session's provider token, of the configured type, on either instance.
    response = await exchange({ body: { project_id: project, subject_token: 'stolen' } });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).access_token, 'vertesia-token');
    assert.equal((await exchange({ app: appB })).status, 200, 'the other instance reads the same session');
    assert.equal(stsCalls.length, 2);
    assert.equal(JSON.parse(Buffer.from(stsCalls[0].subject_token.split('.')[1], 'base64url')).sub, 'u1');
    assert.equal(stsCalls[0].subject_token_type, 'urn:ietf:params:oauth:token-type:id_token');
    assert.equal(stsCalls[0].client_id, 'vts-client');

    // 4. Without the session, from another origin, or with an altered cookie: refused before the token service.
    const before = stsCalls.length;
    assert.equal((await exchange({ cookies: new Map() })).status, 401);
    assert.equal((await exchange({ origin: 'https://other.example.com' })).status, 403);
    assert.equal((await exchange({ origin: null })).status, 403);
    const altered = new Map(jar);
    altered.set(SESSION_COOKIE, `${jar.get(SESSION_COOKIE).slice(0, -4)}AAAA`);
    response = await exchange({ cookies: altered });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'login_required' });
    setsNoSessionCookie(response);
    assert.equal(stsCalls.length, before, 'refused requests never reach the token service');

    // 5. Return URLs: only this origin, as the browser resolves them, and redirected to as parsed.
    for (const [returnTo, expected] of [
        ['//evil.example/x', `${ORIGIN}/app/`],
        ['/\\evil.example/x', `${ORIGIN}/app/`],
        ['https://evil.example/x', `${ORIGIN}/app/`],
        ['javascript:alert(1)', `${ORIGIN}/app/`],
        ['/.//evil.example/x', `${ORIGIN}//evil.example/x`],
        ['/app/../other', `${ORIGIN}/other`],
    ]) {
        ({ state } = await signIn(returnTo));
        response = await finish(state);
        assert.equal(response.headers.get('location'), expected, returnTo);
        assert.equal(new URL(response.headers.get('location')).origin, ORIGIN, returnTo);
    }
    // Each sign-in replaced the browser's previous session: only the last one is stored.
    assert.equal([...kv.keys()].length, 1, 'previous sessions are deleted at sign-in');

    // 6. ID tokens that are expired, for another audience, from another issuer, or from the future are refused.
    for (const [label, claims] of [
        ['expired', { exp: nowSeconds() - 120 }],
        ['another audience', { aud: 'someone-else' }],
        ['an untrusted extra audience', { aud: ['idp-client', 'someone-else'], azp: 'idp-client' }],
        ['several audiences without azp', { aud: ['idp-client', 'idp-client'] }],
        ['another authorized party', { azp: 'someone-else' }],
        ['another issuer', { iss: `${ISSUER}/` }],
        ['issued in the future', { iat: nowSeconds() + 600 }],
        ['no subject', { sub: '' }],
    ]) {
        ({ state } = await signIn());
        idp.claims = claims;
        response = await finish(state);
        assert.equal(response.status, 400, label);
        idp.claims = {};
    }
    ({ state } = await signIn());
    idp.nonce = 'another-nonce';
    assert.equal((await finish(state)).status, 400, 'nonce');

    // 7. Two tabs renewing at once on one instance spend the refresh token once; neither writes the cookie.
    idp.idTokenExp = () => nowSeconds() + 30;
    ({ state } = await signIn());
    await finish(state);
    idp.idTokenExp = () => nowSeconds() + 3600;
    idp.refreshDelayMs = 50;
    let refreshesBefore = idp.refreshCalls;
    const [a, b] = await Promise.all([exchange({ store: false }), exchange({ store: false })]);
    idp.refreshDelayMs = 0;
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    setsNoSessionCookie(a);
    setsNoSessionCookie(b);
    assert.equal(idp.refreshCalls - refreshesBefore, 1, 'one refresh for both');
    stored = await storedSession();
    assert.equal(stored.version, 3, 'the attempt, then the renewal');
    assert.equal(stored.refresh_attempted_at, undefined, 'the renewal clears the attempt');
    assert.ok(idp.validRefresh.has(stored.refresh_token), 'the stored refresh token is the current one');
    assert.equal((await exchange()).status, 200);
    assert.equal(idp.refreshCalls - refreshesBefore, 1, 'a later request uses the stored renewal');

    // 8. Two instances renewing at once (no Web Locks): only the holder of the refresh lease calls the provider, so a
    // provider with reuse detection never sees the refresh token twice. The other uses the current token while it lasts.
    for (const [label, lifetime] of [
        ['the current token still serves', 30],
        ['the other waits for the renewal', 5],
    ]) {
        idp.idTokenExp = () => nowSeconds() + lifetime;
        ({ state } = await signIn());
        await finish(state);
        idp.idTokenExp = () => nowSeconds() + 3600;
        idp.refreshDelayMs = 300;
        refreshesBefore = idp.refreshCalls;
        const [onA, onB] = await Promise.all([exchange({ store: false }), exchange({ store: false, app: appB })]);
        idp.refreshDelayMs = 0;
        assert.equal(idp.refreshCalls - refreshesBefore, 1, `${label}: one refresh`);
        assert.equal(onA.status, 200, label);
        assert.equal(onB.status, 200, label);
        stored = await storedSession();
        assert.equal(stored.version, 3, `${label}: one attempt and one renewal stored`);
        assert.ok(idp.validRefresh.has(stored.refresh_token), label);
        assert.ok(![...kv.keys()].some((k) => k.endsWith(':refresh')), `${label}: the lease is released`);
    }
    assert.equal(idp.reuseDetected, 0, 'no refresh token is ever spent twice');

    // 8b. A refresh whose outcome is lost is never sent again: the provider may have rotated the token, and reuse
    // detection would revoke the user's tokens. The stored token serves while it lasts, then the user signs in again.
    console.warn = () => undefined;
    console.error = () => undefined;
    for (const [label, lose] of [
        ['the store fails to save the renewal', () => kvFailNth.set('EVAL', 2)],
        ['the provider answer is lost', () => (idp.refreshFailure = 'gateway')],
        ['a gateway answers with a JSON error', () => (idp.refreshFailure = 'gateway-json')],
    ]) {
        idp.idTokenExp = () => nowSeconds() + 5;
        ({ state } = await signIn());
        await finish(state);
        idp.idTokenExp = () => nowSeconds() + 3600;
        refreshesBefore = idp.refreshCalls;
        lose();
        response = await exchange({ store: false });
        idp.refreshFailure = undefined;
        assert.equal(kvFailNth.size, 0, label);
        // The request that renewed uses its new token; one that got no answer has nothing usable.
        assert.equal(response.status, label.startsWith('the store') ? 200 : 503, label);
        stored = await storedSession();
        assert.ok(stored.refresh_attempted_at, `${label}: the attempt stays recorded`);
        for (const app of [appA, appB]) {
            response = await exchange({ store: false, app });
            assert.equal(response.status, 401, `${label}: sign-in required`);
            assert.deepEqual(await response.json(), { error: 'login_required' });
        }
        assert.equal(idp.refreshCalls - refreshesBefore, 1, `${label}: the refresh token is sent once`);
        assert.ok(await storedSession(), `${label}: the session stays until the new sign-in replaces it`);
    }
    assert.equal(idp.reuseDetected, 0, 'no refresh token is ever spent twice');

    // 8c. The provider's own refusal (a 400 with an OAuth error) issued nothing: the attempt is cleared and a later
    // request renews.
    idp.idTokenExp = () => nowSeconds() + 5;
    ({ state } = await signIn());
    await finish(state);
    idp.idTokenExp = () => nowSeconds() + 3600;
    refreshesBefore = idp.refreshCalls;
    idp.refreshFailure = 'refusal';
    response = await exchange({ store: false });
    idp.refreshFailure = undefined;
    assert.equal(response.status, 401);
    stored = await storedSession();
    assert.equal(stored.refresh_attempted_at, undefined, 'the attempt is cleared');
    response = await exchange({ store: false, app: appB });
    assert.equal(response.status, 200, 'renewed by the next request');
    assert.equal(idp.refreshCalls - refreshesBefore, 2);
    console.warn = quiet;
    console.error = quietError;

    // 8d. A renewal that fails slowly is judged by the token's lifetime once it failed: a token that was usable when it
    // started but ran out meanwhile is not sent to the token service; the page gets a transient error, not a sign-out.
    idp.idTokenExp = () => nowSeconds() + 15;
    ({ state } = await signIn());
    await finish(state);
    idp.idTokenExp = () => nowSeconds() + 3600;
    idp.refreshStalls = true;
    console.warn = () => undefined;
    console.error = () => undefined;
    const stsBeforeStall = stsCalls.length;
    const stallKeepAlive = setInterval(() => undefined, 1_000);
    response = await exchange({ store: false });
    clearInterval(stallKeepAlive);
    idp.refreshStalls = false;
    console.warn = quiet;
    console.error = quietError;
    assert.equal(response.status, 503, 'a transient failure');
    assert.deepEqual(await response.json(), { error: 'temporarily_unavailable' });
    assert.equal(stsCalls.length, stsBeforeStall, 'the expired token never reaches the token service');

    // 9. A refresh refused while the current token still works keeps it; once it is about to expire, sign-in is
    // required. The cookie is never touched.
    console.warn = () => undefined;
    idp.idTokenExp = () => nowSeconds() + 30;
    ({ state } = await signIn());
    await finish(state);
    idp.validRefresh.clear();
    refreshesBefore = idp.refreshCalls;
    response = await exchange();
    assert.equal(response.status, 200);
    setsNoSessionCookie(response);
    // invalid_grant: the refresh token is dead. It is dropped, so later requests use the current token without sending
    // it again, and sign-in is required once that token expires.
    stored = await storedSession();
    assert.equal(stored.refresh_token, undefined, 'the refused refresh token is dropped');
    assert.equal(stored.refresh_attempted_at, undefined);
    assert.equal((await exchange({ app: appB })).status, 200);
    assert.equal(idp.refreshCalls - refreshesBefore, 1, 'a dead refresh token is sent once');
    idp.idTokenExp = () => nowSeconds() + 5;
    ({ state } = await signIn());
    await finish(state);
    idp.validRefresh.clear();
    response = await exchange();
    console.warn = quiet;
    assert.equal(response.status, 401);
    setsNoSessionCookie(response);

    // 10. A refresh with no new ID token keeps the current one while it lasts, without refreshing again.
    idp.idTokenExp = () => nowSeconds() + 30;
    ({ state } = await signIn());
    await finish(state);
    idp.refreshIdToken = false;
    const subjectBefore = stsCalls.length;
    const callsBefore = idp.refreshCalls;
    assert.equal((await exchange()).status, 200);
    assert.equal((await exchange({ app: appB })).status, 200);
    idp.refreshIdToken = true;
    assert.equal(idp.refreshCalls - callsBefore, 1, 'not refreshed again');
    assert.equal(stsCalls.length - subjectBefore, 2);
    assert.equal(stsCalls.at(-1).subject_token, stsCalls.at(-2).subject_token, 'the current ID token is kept');

    // 11. A refreshed ID token for another user ends the session.
    idp.idTokenExp = () => nowSeconds() + 30;
    ({ state } = await signIn());
    await finish(state);
    idp.sub = 'u2';
    idp.idTokenExp = () => nowSeconds() + 3600;
    response = await exchange();
    idp.sub = 'u1';
    assert.equal(response.status, 401);
    assert.equal(await storedSession(), undefined, 'session deleted');
    assert.equal((await exchange()).status, 401);

    // 12. The access token type sends the provider's access token, declared as such.
    process.env.VITE_FEDERATION_SUBJECT_TOKEN_TYPE = 'access_token';
    ({ state } = await signIn());
    await finish(state);
    await exchange();
    assert.equal(stsCalls.at(-1).subject_token, 'idp-access');
    assert.equal(stsCalls.at(-1).subject_token_type, 'urn:ietf:params:oauth:token-type:access_token');
    delete process.env.VITE_FEDERATION_SUBJECT_TOKEN_TYPE;

    // 13. A sign-out on one instance while a renewal runs on the other wins: the renewal stores nothing, and the
    // refresh token it was given is revoked with the session's.
    idp.idTokenExp = () => nowSeconds() + 5;
    ({ state } = await signIn());
    await finish(state);
    idp.idTokenExp = () => nowSeconds() + 3600;
    const signedOutCookies = new Map(jar);
    const revokedBefore = idp.revoked.length;
    let hold = holdRefresh();
    let renewal = exchange({ cookies: new Map(signedOutCookies), store: false, app: appB });
    await hold.started;
    response = await call('POST', '/api/auth/federation/logout');
    assert.equal(response.status, 200);
    hold.release();
    let late = await renewal;
    assert.equal(late.status, 401, 'the late renewal is refused');
    setsNoSessionCookie(late);
    assert.equal(await storedSession(signedOutCookies), undefined, 'nothing stored back');
    assert.equal(idp.revoked.length - revokedBefore, 2, 'the session refresh token and the late rotated one');
    // The old cookie, replayed on either instance, names nothing.
    assert.equal((await exchange({ cookies: signedOutCookies, store: false })).status, 401);
    assert.equal((await exchange({ cookies: signedOutCookies, store: false, app: appB })).status, 401);

    // 14. A new sign-in while a renewal of the previous session runs: the renewal cannot replace the new session, and
    // the browser keeps the new cookie.
    idp.idTokenExp = () => nowSeconds() + 5;
    ({ state } = await signIn());
    await finish(state);
    const previousCookies = new Map(jar);
    idp.idTokenExp = () => nowSeconds() + 3600;
    hold = holdRefresh();
    renewal = exchange({ cookies: new Map(previousCookies), store: false, app: appB });
    await hold.started;
    ({ state } = await signIn());
    idp.sub = 'u3';
    await finish(state);
    idp.sub = 'u1';
    hold.release();
    late = await renewal;
    assert.equal(late.status, 401);
    setsNoSessionCookie(late);
    assert.equal(await storedSession(previousCookies), undefined, 'the previous session is gone');
    stored = await storedSession();
    assert.equal(stored.subject, 'u3', 'the new session is intact');
    assert.equal(stored.version, 1);

    // 15a. A sign-out the store cannot record is reported, keeps the cookie so the page can try again, and still
    // revokes the refresh token so the session cannot be renewed.
    console.error = () => undefined;
    ({ state } = await signIn());
    await finish(state);
    const revokedBeforeFailure = idp.revoked.length;
    kvFailures.add('DEL');
    response = await call('POST', '/api/auth/federation/logout');
    console.error = quietError;
    assert.equal(response.status, 503);
    let failed = await response.json();
    assert.equal(failed.error, 'temporarily_unavailable');
    assert.equal(typeof failed.logout_ticket, 'string', 'a ticket for the next try');
    assert.ok(jar.has(SESSION_COOKIE), 'the cookie is kept for another try');
    assert.ok(await storedSession(), 'the session is still stored');
    assert.equal(idp.revoked.length - revokedBeforeFailure, 1, 'its refresh token is revoked anyway');
    response = await call('POST', '/api/auth/federation/logout', { body: { logout_ticket: failed.logout_ticket } });
    assert.equal(response.status, 200, 'the retry signs out');
    assert.equal((await response.json()).end_session_url, '/api/auth/federation/end-session');
    assert.equal(await storedSession(), undefined, 'the cookie names nothing now');
    assert.equal((await exchange()).status, 401);
    jar.delete('__Host-vertesia_fed_logout');

    // 15b. A retry after another tab signed in ends the session the user chose to end, and leaves the new one, its
    // cookie, and the provider's session alone.
    console.error = () => undefined;
    ({ state } = await signIn());
    await finish(state);
    const chosenCookies = new Map(jar);
    kvFailures.add('DEL');
    response = await call('POST', '/api/auth/federation/logout');
    console.error = quietError;
    assert.equal(response.status, 503);
    failed = await response.json();
    // Another tab signs in; its callback does not delete the chosen session, as the store fails once more.
    kvFailures.add('DEL');
    console.warn = () => undefined;
    ({ state } = await signIn());
    idp.sub = 'u4';
    await finish(state);
    idp.sub = 'u1';
    console.warn = quiet;
    assert.ok(await storedSession(chosenCookies), 'the chosen session is still stored');
    const newerId = await sessionId();
    assert.notEqual(newerId, await sessionId(chosenCookies));
    response = await call('POST', '/api/auth/federation/logout', { body: { logout_ticket: failed.logout_ticket } });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).end_session_url, undefined, 'the provider session stays: the new one uses it');
    assert.equal(await storedSession(chosenCookies), undefined, 'the chosen session is ended');
    assert.equal(await sessionId(), newerId, 'the new cookie stays');
    assert.equal((await storedSession()).subject, 'u4', 'the new session is intact');
    assert.ok(!jar.has('__Host-vertesia_fed_logout'));
    assert.equal((await exchange()).status, 200);
    // A ticket this server did not seal, or a session cookie in its place, is refused.
    for (const logout_ticket of ['forged', jar.get(SESSION_COOKIE), 42]) {
        response = await call('POST', '/api/auth/federation/logout', { body: { logout_ticket } });
        assert.equal(response.status, 400);
    }
    assert.ok(await storedSession(), 'still signed in');

    // 15c. A sign-out answer that arrives after another tab's sign-in leaves the new cookie: the browser keeps access to
    // the newer session.
    ({ state } = await signIn());
    await finish(state);
    const outgoing = new Map(jar);
    ({ state } = await signIn());
    idp.sub = 'u5';
    await finish(state);
    idp.sub = 'u1';
    const newest = await sessionId();
    // The request left with the old cookie; its answer lands in the browser's jar, which holds the new one by now.
    response = await call('POST', '/api/auth/federation/logout', { cookies: new Map(outgoing), store: false });
    assert.equal(response.status, 200);
    setsNoSessionCookie(response);
    remember(response);
    assert.equal(await sessionId(), newest, 'the new cookie stays');
    assert.equal((await storedSession()).subject, 'u5');
    assert.equal((await exchange()).status, 200);
    jar.delete('__Host-vertesia_fed_logout');

    // 15. Sign-out: the page gets a route of this app, never the ID token; that route redirects to the provider's
    // sign-out once, with the hint.
    ({ state } = await signIn());
    await finish(state);
    response = await call('POST', '/api/auth/federation/logout');
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.deepEqual(JSON.parse(text), { end_session_url: '/api/auth/federation/end-session' });
    setsNoSessionCookie(response);
    assert.equal(await storedSession(), undefined, 'the session cookie names nothing now');
    assert.ok(jar.has('__Host-vertesia_fed_logout'), 'the hint is in an httpOnly cookie');
    assert.equal((await exchange()).status, 401);
    response = await call('GET', '/api/auth/federation/end-session', { origin: null });
    assert.equal(response.status, 302);
    const endSession = new URL(response.headers.get('location'));
    assert.equal(endSession.origin + endSession.pathname, `${ISSUER}/logout`);
    assert.equal(
        JSON.parse(Buffer.from(endSession.searchParams.get('id_token_hint').split('.')[1], 'base64url')).sub,
        'u1',
    );
    assert.equal(endSession.searchParams.get('post_logout_redirect_uri'), `${ORIGIN}/app/`);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    // Used once, and without a sign-out (another site linking here) it signs nobody out of the provider.
    response = await call('GET', '/api/auth/federation/end-session', { origin: null });
    assert.equal(response.headers.get('location'), `${ORIGIN}/app/`);
    response = await call('GET', '/api/auth/federation/end-session', { origin: null, cookies: new Map() });
    assert.equal(response.headers.get('location'), `${ORIGIN}/app/`);

    // 15e. A revocation endpoint that stalls does not hold the sign-out past the provider timeout: the session is
    // deleted, and the page still gets the provider's sign-out.
    ({ state } = await signIn());
    await finish(state);
    idp.revokeStalls = true;
    console.warn = () => undefined;
    // AbortSignal.timeout does not keep Node running on its own; a server's open socket does.
    const keepAlive = setInterval(() => undefined, 1_000);
    const started = Date.now();
    response = await call('POST', '/api/auth/federation/logout');
    const stalledFor = Date.now() - started;
    clearInterval(keepAlive);
    console.warn = quiet;
    idp.revokeStalls = false;
    assert.equal(response.status, 200);
    assert.equal((await response.json()).end_session_url, '/api/auth/federation/end-session');
    assert.ok(stalledFor >= 9_000 && stalledFor < 12_000, `bounded by the provider timeout (${stalledFor} ms)`);
    assert.equal(await storedSession(), undefined, 'the session is deleted');
    jar.delete('__Host-vertesia_fed_logout');

    // 15d. A sign-in between the sign-out and its navigation to end-session keeps the provider's session, which the new
    // app session uses; so does a store that cannot tell.
    console.warn = () => undefined;
    for (const [label, before] of [
        ['signed in again', () => undefined],
        ['store unavailable', () => kvFailures.add('GET')],
    ]) {
        ({ state } = await signIn());
        await finish(state);
        response = await call('POST', '/api/auth/federation/logout');
        assert.equal((await response.json()).end_session_url, '/api/auth/federation/end-session', label);
        ({ state } = await signIn());
        await finish(state);
        before();
        response = await call('GET', '/api/auth/federation/end-session', { origin: null });
        assert.equal(response.status, 302, label);
        assert.equal(response.headers.get('location'), `${ORIGIN}/app/`, `${label}: not to the provider`);
        assert.ok(!jar.has('__Host-vertesia_fed_logout'), `${label}: the hint is used up`);
        assert.equal(kvFailures.size, 0, label);
        assert.equal((await exchange()).status, 200, `${label}: the new session works`);
    }
    console.warn = quiet;

    // 15h. APP_OIDC_PROVIDER_SIGN_OUT=false: the sign-out ends this app's session and revokes its refresh token, but
    // leaves the provider's session alone, so the page stays in the app. A value other than true or false is refused.
    process.env.APP_OIDC_PROVIDER_SIGN_OUT = 'false';
    ({ state } = await signIn());
    await finish(state);
    const revokedBeforeAppSignOut = idp.revoked.length;
    response = await call('POST', '/api/auth/federation/logout');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {}, 'no provider sign-out to navigate to');
    assert.ok(!jar.has('__Host-vertesia_fed_logout'), 'no hint for a provider sign-out');
    assert.equal(await storedSession(), undefined, 'the session is deleted');
    assert.equal(idp.revoked.length - revokedBeforeAppSignOut, 1, 'its refresh token is revoked');
    assert.equal((await exchange()).status, 401);
    response = await call('GET', '/api/auth/federation/end-session', { origin: null });
    assert.equal(response.headers.get('location'), `${ORIGIN}/app/`, 'not to the provider');
    // A sign-out hint issued before the setting changed is used up without going to the provider.
    delete process.env.APP_OIDC_PROVIDER_SIGN_OUT;
    ({ state } = await signIn());
    await finish(state);
    response = await call('POST', '/api/auth/federation/logout');
    assert.equal((await response.json()).end_session_url, '/api/auth/federation/end-session');
    assert.ok(jar.has('__Host-vertesia_fed_logout'), 'a hint for the provider sign-out');
    process.env.APP_OIDC_PROVIDER_SIGN_OUT = 'false';
    response = await call('GET', '/api/auth/federation/end-session', { origin: null });
    assert.equal(response.headers.get('location'), `${ORIGIN}/app/`, 'an earlier hint does not reach the provider');
    assert.ok(!jar.has('__Host-vertesia_fed_logout'), 'the earlier hint is used up');
    process.env.APP_OIDC_PROVIDER_SIGN_OUT = 'no';
    console.error = () => undefined;
    response = await call('POST', '/api/auth/federation/logout');
    console.error = quietError;
    assert.equal(response.status, 500, 'a misconfigured setting fails closed');
    delete process.env.APP_OIDC_PROVIDER_SIGN_OUT;

    assert.equal(idp.reuseDetected, 0, 'no refresh token is ever spent twice');

    // 15f. Each sealed value opens only as what it was sealed for: a sign-out ticket the page holds, a stored session, or a
    // pending sign-in is never a session cookie, and a stored session moved under another session's key is no session.
    console.error = () => undefined;
    ({ state } = await signIn());
    const pendingLogin = jar.get('__Host-vertesia_fed_login');
    await finish(state);
    kvFailures.add('DEL');
    response = await call('POST', '/api/auth/federation/logout');
    console.error = quietError;
    assert.equal(response.status, 503);
    const ticket = (await response.json()).logout_ticket;
    const victimKey = await storeKey(await sessionId());
    const record = kv.get(victimKey).value;
    const sealedRecord = record.slice(record.indexOf(':') + 1);
    const stsBeforeForgery = stsCalls.length;
    for (const [label, value] of [
        ['a sign-out ticket', ticket],
        ['a stored session', sealedRecord],
        ['a pending sign-in', pendingLogin],
    ]) {
        response = await exchange({ cookies: new Map([[SESSION_COOKIE, value]]), store: false });
        assert.equal(response.status, 401, `${label} is not a session cookie`);
    }
    const other = new Map();
    ({ state } = await signIn('/app/', other));
    await finish(state, 'c', other);
    const otherKey = await storeKey(await sessionId(other));
    const otherVersion = kv.get(otherKey).value.split(':')[0];
    kv.set(otherKey, { ...kv.get(otherKey), value: `${otherVersion}:${sealedRecord}` });
    assert.equal((await exchange({ cookies: other, store: false })).status, 401, 'a record under another key');
    assert.equal(stsCalls.length, stsBeforeForgery, 'none reaches the token service');
    // The genuine values still work as what they are.
    assert.equal((await exchange({ store: false })).status, 200, 'the cookie still names its session');
    response = await call('POST', '/api/auth/federation/logout', { body: { logout_ticket: ticket } });
    assert.equal(response.status, 200, 'the ticket still ends its session');
    jar.delete('__Host-vertesia_fed_logout');

    // 15g. Behind a proxy that ends TLS, the server receives plain HTTP: APP_PUBLIC_ORIGIN is the origin the browser
    // uses. Without it the request's own origin is used, so the page's requests are refused and the redirect URI is http.
    const PROXIED = 'http://10.0.0.7:8080';
    const proxied = (method, pathAndQuery, cookies, body) =>
        appA.fetch(
            new Request(`${PROXIED}${pathAndQuery}`, {
                method,
                headers: {
                    origin: ORIGIN,
                    ...(cookies.size ? { cookie: cookieHeader(cookies) } : {}),
                    ...(body ? { 'content-type': 'application/json' } : {}),
                },
                body: body ? JSON.stringify(body) : undefined,
                redirect: 'manual',
            }),
        );
    const viaProxy = new Map();
    response = await proxied('GET', '/api/auth/federation/login', viaProxy);
    assert.equal(
        new URL(response.headers.get('location')).searchParams.get('redirect_uri'),
        `${PROXIED}/api/auth/federation/callback`,
        'without APP_PUBLIC_ORIGIN, the request origin',
    );
    remember(response, viaProxy);
    assert.equal((await proxied('POST', '/api/auth/federation/token', viaProxy, { project_id: project })).status, 403);
    process.env.APP_PUBLIC_ORIGIN = ORIGIN;
    response = await proxied('GET', '/api/auth/federation/login?return_to=%2Fapp%2Fx', viaProxy);
    const authorizeUrl = new URL(response.headers.get('location'));
    assert.equal(authorizeUrl.searchParams.get('redirect_uri'), `${ORIGIN}/api/auth/federation/callback`);
    remember(response, viaProxy);
    idp.nonce = authorizeUrl.searchParams.get('nonce');
    response = await proxied(
        'GET',
        `/api/auth/federation/callback?code=c&state=${authorizeUrl.searchParams.get('state')}`,
        viaProxy,
    );
    assert.equal(response.headers.get('location'), `${ORIGIN}/app/x`, 'the return URL is of the public origin');
    remember(response, viaProxy);
    assert.equal((await proxied('POST', '/api/auth/federation/token', viaProxy, { project_id: project })).status, 200);
    response = await proxied('POST', '/api/auth/federation/logout', viaProxy);
    assert.equal(response.status, 200);
    remember(response, viaProxy);
    response = await proxied('GET', '/api/auth/federation/end-session', viaProxy);
    assert.equal(
        new URL(response.headers.get('location')).searchParams.get('post_logout_redirect_uri'),
        `${ORIGIN}/app/`,
        'the provider returns the user to the public origin',
    );
    console.error = () => undefined;
    for (const invalid of ['http://app.example.com', 'https://app.example.com/app', 'app.example.com']) {
        process.env.APP_PUBLIC_ORIGIN = invalid;
        assert.equal((await call('GET', '/api/auth/federation/login')).status, 500, invalid);
    }
    console.error = quietError;
    delete process.env.APP_PUBLIC_ORIGIN;

    // 16. Credentials only over TLS: an http issuer, an http endpoint in discovery, or an http store, is refused.
    console.error = () => undefined;
    process.env.APP_OIDC_ISSUER = 'http://idp.example.com/tenant';
    assert.equal((await call('GET', '/api/auth/federation/login')).status, 500);
    process.env.APP_OIDC_ISSUER = 'https://plain.example.com';
    assert.equal((await call('GET', '/api/auth/federation/login')).status, 500);
    process.env.APP_OIDC_ISSUER = ISSUER;
    process.env.KV_REST_API_URL = 'http://kv.example.com';
    assert.equal((await call('GET', '/api/auth/federation/login')).status, 500);

    // 17. Production needs a shared store, or an explicit single-instance memory store.
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    process.env.NODE_ENV = 'production';
    assert.equal((await call('GET', '/api/auth/federation/login')).status, 500);
    console.error = quietError;
    process.env.APP_SESSION_STORE = 'memory';
    ({ state } = await signIn());
    const kvBefore = kvCalls.length;
    await finish(state);
    assert.equal(kvCalls.length, kvBefore, 'the memory store is used');
    assert.equal((await exchange()).status, 200);

    // 18. Without a connection, the routes do not exist.
    delete process.env.VITE_OIDC_FEDERATION_CONNECTION_ID;
    assert.equal((await call('GET', '/api/auth/federation/login')).status, 404);
});
