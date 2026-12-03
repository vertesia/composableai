import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityCollection } from './ActivityCollection.js';
import { createToolServer } from './server.js';
import { ToolCollection } from './ToolCollection.js';

const supported = vi.hoisted(() => ({ version: 0 }));
vi.mock('@vertesia/common', async (original) => {
    const actual = await original<typeof import('@vertesia/common')>();
    return { ...actual, compareJwtVersion: (version: unknown) => actual.compareJwtVersion(version, supported.version) };
});

const issuer = 'https://sts.dev1.vertesia.io';
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
const toolRun = vi.fn(async () => ({ content: 'done', is_error: false }));
const activityRun = vi.fn(async () => ({ done: true }));
const app = createToolServer({
    disableHtml: true,
    tools: [
        new ToolCollection({
            name: 'test',
            tools: [
                { name: 'probe', description: 'Probe', input_schema: { type: 'object', properties: {} }, run: toolRun },
            ],
        }),
    ],
    activities: [new ActivityCollection({ name: 'test', activities: [{ name: 'probe', run: activityRun }] })],
});

beforeAll(async () => {
    keys = await generateKeyPair('ES256');
    const jwks = { keys: [await exportJWK(keys.publicKey)] };
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => Response.json(jwks)),
    );
});
beforeEach(() => {
    supported.version = 0;
    vi.clearAllMocks();
});
afterAll(() => vi.unstubAllGlobals());

async function request(kind: 'tools' | 'activities', version?: unknown, expired = false, wrongKey = false) {
    const key = wrongKey ? (await generateKeyPair('ES256')).privateKey : keys.privateKey;
    const token = await new SignJWT({
        version,
        type: 'user',
        account: { id: 'a' },
        project: { id: 'p' },
        endpoints: {},
        permissions: [],
        account_permissions: [],
    })
        .setProtectedHeader({ alg: 'ES256' })
        .setIssuer(issuer)
        .setExpirationTime(expired ? '0s' : '1h')
        .sign(key);
    return app.request(`/api/${kind}/test`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Origin: 'https://app.example',
        },
        body: JSON.stringify(
            kind === 'tools'
                ? { tool_use: { id: 'call-1', tool_name: 'probe', tool_input: {} } }
                : { activity_name: 'probe', params: {}, metadata: {} },
        ),
    });
}

describe.each(['tools', 'activities'] as const)('%s JWT version boundary', (kind) => {
    it.each([undefined, 0])('accepts existing token version %s', async (version) => {
        expect((await request(kind, version)).status).toBe(200);
        expect(kind === 'tools' ? toolRun : activityRun).toHaveBeenCalledOnce();
    });
    it('returns a typed 503 with retry timing before executing a newer token', async () => {
        const response = await request(kind, 1);
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({ errorCode: 'TOKEN_VERSION_TOO_NEW_FOR_SERVER' });
        expect(response.headers.get('retry-after')).toBe('5');
        expect(response.headers.get('access-control-expose-headers')).toContain('Retry-After');
        expect(response.headers.get('www-authenticate')).toBeNull();
        expect(toolRun).not.toHaveBeenCalled();
        expect(activityRun).not.toHaveBeenCalled();
    });
    it('returns the upgrade refusal before interpreting old permission claims', async () => {
        supported.version = 1;
        const response = await request(kind);
        expect(response.status).toBe(401);
        expect(await response.json()).toMatchObject({ errorCode: 'TOKEN_VERSION_TOO_OLD' });
        expect(response.headers.get('www-authenticate')).toContain('invalid_token');
        expect(toolRun).not.toHaveBeenCalled();
        expect(activityRun).not.toHaveBeenCalled();
    });
    it.each([null, '0', -1, 0.5])('rejects malformed version %s before executing', async (version) => {
        const response = await request(kind, version);
        expect(response.status).toBe(401);
        expect(await response.json()).toMatchObject({ errorCode: 'TOKEN_VERSION_INVALID' });
        expect(toolRun).not.toHaveBeenCalled();
        expect(activityRun).not.toHaveBeenCalled();
    });
    it.each([
        [true, false],
        [false, true],
    ])('checks expiry/signature before claiming a version refusal', async (expired, wrongKey) => {
        const response = await request(kind, 1, expired, wrongKey);
        expect(response.status).toBe(401);
        expect(await response.json()).not.toHaveProperty('errorCode');
        expect(toolRun).not.toHaveBeenCalled();
        expect(activityRun).not.toHaveBeenCalled();
    });
});
