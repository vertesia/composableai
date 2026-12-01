import { JWT_VERSION_ERROR } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { VertesiaClient } from './client.js';
import { ZenoClient } from './store/client.js';

const STS = 'https://sts.example';
const API = 'https://api.example';
const STORE = 'https://store.example';
const EXP = Math.floor(Date.now() / 1000) + 3600;
const jwt = (version?: number, exp = EXP) =>
    `e30.${Buffer.from(JSON.stringify({ version, exp })).toString('base64url')}.signature`;
const old = jwt();
const fresh = jwt(1);
const refusal = (code: string = JWT_VERSION_ERROR.older, status = 401, retryAfter = '0') =>
    Response.json({ errorCode: code }, { status, headers: { 'retry-after': retryAfter } });
const upgraded = (token = fresh) => Response.json({ token, token_type: 'Bearer', jwt_version: 1, expires_in: 3600 });

function fixture(handler: (req: Request) => Promise<Response> | Response, authCallback?: () => Promise<string>) {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => handler(new Request(input, init)));
    const client = new VertesiaClient({
        serverUrl: API,
        storeUrl: STORE,
        tokenServerUrl: STS,
        apikey: old,
        authCallback,
        fetch,
    });
    return { client, fetch };
}

describe('JWT version recovery', () => {
    it('recovers a remote JSON call through its supplied transport, retaining its request identity and body', async () => {
        const { client, fetch } = fixture((req) => {
            expect(req.url).toBe(`${STS}/token/upgrade`);
            return upgraded();
        });
        const seen: RequestInit[] = [];
        const send = vi.fn(async (url: string, init: RequestInit) => {
            expect(url).toBe('https://tools.example/execute');
            seen.push(init);
            return new Headers(init.headers).get('authorization') === `Bearer ${fresh}`
                ? Response.json({ done: true })
                : refusal();
        });
        const init = {
            method: 'POST',
            body: '{"input":1}',
            redirect: 'manual',
            headers: { Authorization: `Bearer ${old}`, 'Idempotency-Key': 'stable-key' },
        } satisfies RequestInit;
        const response = await client.fetchWithTokenVersionRecovery('https://tools.example/execute', init, send);
        expect(await response.json()).toEqual({ done: true });
        await client.fetchWithTokenVersionRecovery('https://tools.example/execute', init, send);
        expect(fetch).toHaveBeenCalledOnce();
        expect(seen).toHaveLength(3);
        for (const request of seen) {
            expect(request.body).toBe(init.body);
            expect(request.redirect).toBe('manual');
            expect(new Headers(request.headers).get('idempotency-key')).toBe('stable-key');
        }
        expect(new Headers(seen[2].headers).get('authorization')).toBe(`Bearer ${fresh}`);
    });

    it('surfaces exhausted remote version refusals with timing but leaves ordinary HTTP errors untouched', async () => {
        const { client, fetch } = fixture(() => {
            throw new Error('Unexpected STS exchange');
        });
        const send = vi.fn(async () => refusal(JWT_VERSION_ERROR.newer, 503, '0'));
        await expect(
            client.fetchWithTokenVersionRecovery('https://tools.example/run', { method: 'POST', body: '{}' }, send),
        ).rejects.toMatchObject({ status: 503, payload: { errorCode: JWT_VERSION_ERROR.newer }, retryAfterMs: 0 });
        expect(send).toHaveBeenCalledTimes(4);
        expect(fetch).not.toHaveBeenCalled();
        for (const status of [401, 503]) {
            const response = Response.json({ error: 'ordinary error' }, { status });
            const ordinary = vi.fn(async () => response);
            expect(await client.fetchWithTokenVersionRecovery('https://tools.example/run', {}, ordinary)).toBe(
                response,
            );
            expect(ordinary).toHaveBeenCalledOnce();
        }
    });

    it('preserves redirect/SSRF refusals from the supplied remote transport', async () => {
        const { client } = fixture(() => {
            throw new Error('Unexpected STS exchange');
        });
        const blocked = new Error('SSRF validation blocked this destination');
        const send = vi.fn(async () => {
            throw blocked;
        });
        await expect(client.fetchWithTokenVersionRecovery('https://tools.example/run', {}, send)).rejects.toBe(blocked);
        expect(send).toHaveBeenCalledOnce();
    });

    it('does not replay remote multipart or streaming bodies', async () => {
        const { client, fetch } = fixture(() => {
            throw new Error('Unexpected STS exchange');
        });
        for (const body of [new FormData(), new ReadableStream()]) {
            const response = refusal();
            const send = vi.fn(async () => response);
            expect(
                await client.fetchWithTokenVersionRecovery('https://tools.example/run', { method: 'POST', body }, send),
            ).toBe(response);
            expect(send).toHaveBeenCalledOnce();
        }
        expect(fetch).not.toHaveBeenCalled();
    });

    it('upgrades and replays a rejected POST with the same body and request ID, then retains the token', async () => {
        const seen: Array<{ auth: string | null; body: unknown; id: string | null }> = [];
        const { client, fetch } = fixture(async (req) => {
            if (req.url === `${STS}/token/upgrade`) {
                expect(req.headers.get('authorization')).toBe(`Bearer ${old}`);
                return upgraded();
            }
            seen.push({
                auth: req.headers.get('authorization'),
                body: await req.json(),
                id: req.headers.get('x-request-id'),
            });
            return seen.at(-1)?.auth === `Bearer ${fresh}` ? Response.json({ ok: true }) : refusal();
        });
        const params = { payload: { value: 123 }, headers: { 'x-request-id': 'stable-request' } };
        await expect(client.post('/write', params)).resolves.toEqual({ ok: true });
        await client.post('/write', params);
        expect(seen).toEqual([
            { auth: `Bearer ${old}`, body: { value: 123 }, id: 'stable-request' },
            { auth: `Bearer ${fresh}`, body: { value: 123 }, id: 'stable-request' },
            { auth: `Bearer ${fresh}`, body: { value: 123 }, id: 'stable-request' },
        ]);
        expect(await client.getRawJWT()).toBe(fresh);
        expect(fetch).toHaveBeenCalledTimes(4);
    });

    it('shares one exchange across concurrent Studio and store topic requests', async () => {
        let exchanges = 0;
        const { client } = fixture(async (req) => {
            if (req.url === `${STS}/token/upgrade`) {
                exchanges++;
                await new Promise((resolve) => setTimeout(resolve, 10));
                return upgraded();
            }
            return req.headers.get('authorization') === `Bearer ${fresh}`
                ? Response.json({ id: 'document' })
                : refusal();
        });
        await Promise.all([client.get('/probe'), client.store.objects.retrieve('document'), client.get('/other')]);
        expect(exchanges).toBe(1);
    });

    it('keeps an auth callback authoritative after switching users', async () => {
        let credential = old;
        const other = jwt(0, EXP - 10);
        const { client } = fixture(
            (req) => {
                if (req.url === `${STS}/token/upgrade`) return upgraded();
                return req.headers.get('authorization') === `Bearer ${old}`
                    ? refusal()
                    : Response.json({ auth: req.headers.get('authorization') });
            },
            async () => `Bearer ${credential}`,
        );
        await client.get('/probe');
        credential = other;
        await expect(client.get('/probe')).resolves.toEqual({ auth: `Bearer ${other}` });
    });

    it('supports a standalone store client with its configured STS', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
            const req = new Request(input, init);
            if (req.url === `${STS}/token/upgrade`) return upgraded();
            return req.headers.get('authorization') === `Bearer ${fresh}`
                ? Response.json({ id: 'document' })
                : refusal();
        });
        const client = new ZenoClient({ serverUrl: STORE, tokenServerUrl: STS, apikey: old, fetch });
        await expect(client.objects.retrieve('document')).resolves.toEqual({ id: 'document' });
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('retains a newer token and retries a pre-handler 503, including POST', async () => {
        let attempts = 0;
        const { client, fetch } = fixture(
            (req) => {
                expect(req.url).toBe(`${API}/write`);
                expect(req.headers.get('authorization')).toBe(`Bearer ${fresh}`);
                return ++attempts < 3 ? refusal(JWT_VERSION_ERROR.newer, 503) : Response.json({ ok: true });
            },
            async () => `Bearer ${fresh}`,
        );
        await expect(client.post('/write', { payload: { x: 1 } })).resolves.toEqual({ ok: true });
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('bounds version retries even when ordinary retry policy would also retry 503', async () => {
        const { client, fetch } = fixture(() => refusal(JWT_VERSION_ERROR.newer, 503));
        client.withRetryPolicy({ attempts: 10, statuses: [503] });
        await expect(client.get('/probe')).rejects.toMatchObject({
            status: 503,
            payload: { errorCode: JWT_VERSION_ERROR.newer },
        });
        expect(fetch).toHaveBeenCalledTimes(4);
    });

    it.each([
        ['ordinary_401', 401],
        ['ordinary_503', 503],
        [JWT_VERSION_ERROR.newer, 401],
    ])('does not recover unrelated or mismatched errors: %s', async (code, status) => {
        const { client, fetch } = fixture(() => Response.json({ errorCode: code }, { status }));
        await expect(client.post('/write', { payload: {} })).rejects.toMatchObject({ status });
        expect(fetch).toHaveBeenCalledOnce();
    });

    it.each([old, jwt(1, EXP + 100)])('refuses a non-upgrade or extended lifetime', async (token) => {
        const { client, fetch } = fixture((req) => (req.url === `${STS}/token/upgrade` ? upgraded(token) : refusal()));
        await expect(client.get('/probe')).rejects.toMatchObject({
            status: 409,
            payload: { errorCode: 'TOKEN_UPGRADE_UNSUPPORTED' },
        });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('surfaces definitive STS refusal and does not loop', async () => {
        const { client, fetch } = fixture((req) =>
            req.url === `${STS}/token/upgrade`
                ? Response.json({ errorCode: 'TOKEN_UPGRADE_UNSUPPORTED' }, { status: 409 })
                : refusal(),
        );
        await expect(client.get('/probe')).rejects.toMatchObject({
            status: 409,
            payload: { errorCode: 'TOKEN_UPGRADE_UNSUPPORTED' },
        });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('does not upgrade in response to an external server', async () => {
        const { client, fetch } = fixture(() => refusal());
        await expect(client.get('https://unrelated.example/probe')).rejects.toMatchObject({ status: 401 });
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('keeps explicit upgrade calls tied to the supplied token after automatic recovery', async () => {
        const seen: string[] = [];
        const { client } = fixture((req) => {
            if (req.url === `${STS}/token/upgrade`) {
                seen.push(req.headers.get('authorization') ?? '');
                return upgraded();
            }
            return req.headers.get('authorization') === `Bearer ${fresh}` ? Response.json({ ok: true }) : refusal();
        });
        await client.get('/probe');
        await client.upgradeToken(old);
        expect(seen).toEqual([`Bearer ${old}`, `Bearer ${old}`]);
    });

    it('surfaces a version refusal to SSE readers after bounded recovery', async () => {
        const { client, fetch } = fixture(() => refusal(JWT_VERSION_ERROR.newer, 503));
        await expect(client.get('/events', { reader: 'sse' })).rejects.toMatchObject({ status: 503 });
        expect(fetch).toHaveBeenCalledTimes(4);
    });

    it('does not consume and replay a streaming upload', async () => {
        const { client, fetch } = fixture(() => refusal());
        const original = client.createRequest.bind(client);
        vi.spyOn(client, 'createRequest').mockImplementation((url, init) =>
            original(url, { ...init, duplex: 'half' } as RequestInit),
        );
        const stream = new ReadableStream({
            start(controller) {
                controller.enqueue(new Uint8Array([1]));
                controller.close();
            },
        });
        await expect(client.post('/upload', { payload: stream, jsonPayload: false })).rejects.toMatchObject({
            status: 401,
        });
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('can opt out of automatic recovery per request', async () => {
        const { client, fetch } = fixture(() => refusal());
        await expect(client.get('/probe', { recoverResponse: false })).rejects.toMatchObject({ status: 401 });
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('does not replay after an unsuccessful upgrade/replay', async () => {
        const { client, fetch } = fixture((req) => (req.url === `${STS}/token/upgrade` ? upgraded() : refusal()));
        await expect(client.get('/probe')).rejects.toMatchObject({ status: 401 });
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('cancels a waiting caller without cancelling another caller sharing the exchange', async () => {
        let release: () => void = () => {};
        const pending = new Promise<void>((resolve) => {
            release = resolve;
        });
        const controller = new AbortController();
        const { client } = fixture(async (req) => {
            if (req.url === `${STS}/token/upgrade`) {
                await pending;
                return upgraded();
            }
            return req.headers.get('authorization') === `Bearer ${fresh}` ? Response.json({ ok: true }) : refusal();
        });
        const cancelled = client.get('/probe', { signal: controller.signal });
        const rejection = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
        const surviving = client.store.get('/probe');
        await new Promise((resolve) => setTimeout(resolve, 10));
        controller.abort();
        await rejection;
        release();
        await expect(surviving).resolves.toEqual({ ok: true });
    });
});
