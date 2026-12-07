import { VertesiaClient } from '@vertesia/client';
import { Command } from 'commander';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerAppsCommand } from './index.js';

const mocks = vi.hoisted(() => ({ getClient: vi.fn() }));
vi.mock('../client.js', () => ({ getClient: mocks.getClient }));

let requests: Request[];
let bodies: (string | undefined)[];

async function command(...args: string[]) {
    const program = new Command().exitOverride().configureOutput({ writeErr: () => undefined });
    registerAppsCommand(program);
    await program.parseAsync(['apps', 'vanity-names', ...args], { from: 'user' });
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    requests = [];
    bodies = [];
    const client = new VertesiaClient({
        serverUrl: 'https://api.example.test',
        storeUrl: 'https://store.example.test',
        onRequest: (request) => requests.push(request),
        fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = input instanceof Request ? input : new Request(input, init);
            bodies.push((await request.clone().text()) || undefined);
            const method = request.method;
            if (method === 'DELETE') return Response.json({ name: 'invoices', deleted: true });
            if (method === 'PUT') return Response.json({ name: 'invoices', app_name: 'site' });
            return Response.json([{ name: 'invoices', app_name: 'site' }]);
        }),
    });
    mocks.getClient.mockResolvedValue(client);
});

describe('apps vanity-names', () => {
    it('lists the names of one app', async () => {
        await command('list', 'site');
        expect(requests[0].method).toBe('GET');
        expect(new URL(requests[0].url).pathname).toBe('/api/v1/apps/site/vanity-names');
    });

    it('sets a name, with no body', async () => {
        await command('set', 'site', 'invoices');
        expect(requests[0].method).toBe('PUT');
        expect(new URL(requests[0].url).pathname).toBe('/api/v1/apps/site/vanity-names/invoices');
        expect(bodies[0]).toBeUndefined();
    });

    it('refuses the removed --alias option', async () => {
        await expect(command('set', 'site', 'invoices', '--alias', 'staging')).rejects.toThrow();
        expect(requests).toHaveLength(0);
    });

    it('deletes a name', async () => {
        await command('remove', 'site', 'invoices');
        expect(requests[0].method).toBe('DELETE');
        expect(new URL(requests[0].url).pathname).toBe('/api/v1/apps/site/vanity-names/invoices');
    });
});
