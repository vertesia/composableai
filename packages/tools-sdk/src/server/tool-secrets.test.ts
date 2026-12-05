import { type AuthTokenPayload, TOOL_SECRETS_DISCOVERY_HEADER } from '@vertesia/common';
import { Hono } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthSession } from '../auth.js';
import { createToolServer } from '../server.js';
import { ToolCollection } from '../ToolCollection.js';
import type { Tool } from '../types.js';

function server(run: Tool['run']) {
    const app = new Hono<{ Variables: { toolAuthSession: AuthSession } }>();
    app.use('*', async (c, next) => {
        const claims = { account: { id: 'a' }, project: { id: 'p' }, endpoints: {} } as AuthTokenPayload;
        c.set('toolAuthSession', new AuthSession('test-token', claims));
        await next();
    });
    app.route(
        '/',
        createToolServer({
            tools: [
                new ToolCollection({
                    name: 'crm',
                    tools: [
                        {
                            name: 'lookup',
                            description: 'Looks up a record',
                            input_schema: { type: 'object' },
                            required_secrets: ['crm_api_key'],
                            run,
                        },
                    ],
                }),
            ],
        }),
    );
    return app;
}

afterEach(() => vi.restoreAllMocks());

it.each(['/api/package', '/api/tools', '/api/tools/crm'])(
    'publishes declared secrets to clients that opt in at %s',
    async (path) => {
        const app = server(vi.fn());
        const legacy = await app.request(path);
        expect((await legacy.json()).tools[0]).not.toHaveProperty('required_secrets');

        const current = await app.request(path, { headers: { [TOOL_SECRETS_DISCOVERY_HEADER]: 'true' } });
        expect((await current.json()).tools[0]).toMatchObject({ required_secrets: ['crm_api_key'] });
        expect(current.headers.get('Vary')).toContain(TOOL_SECRETS_DISCOVERY_HEADER);
    },
);

it('keeps an injected secret out of the SDK response and error log', async () => {
    const secret = 'sdk-test-credential';
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = server(async () => {
        throw new Error(`The provider rejected ${secret}`);
    });
    const response = await app.request('/api/tools', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            tool_use: { id: 'call', tool_name: 'lookup', tool_input: {} },
            metadata: { secrets: { crm_api_key: secret } },
        }),
    });

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: 'Tool execution failed' });
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
});
