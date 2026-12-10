import { describe, expect, it, vi } from 'vitest';
import { VertesiaClient } from './client.js';

describe('external MCP callback requests', () => {
    it('selects the deployment callback and exchanges the response parameters', async () => {
        const requests: Request[] = [];
        const client = new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch: vi.fn(async () => Response.json({ success: true })),
            onRequest: (request) => requests.push(request.clone()),
        });
        await client.remoteMcpConnections.authorize('installation', 'collection', {
            callback: 'external',
            required_scope: 'read',
        });
        const url = new URL(requests[0].url);
        expect(url.searchParams.get('callback')).toBe('external');
        expect(url.searchParams.get('required_scope')).toBe('read');
        expect(url.searchParams.has('redirect_uri')).toBe(false);

        await client.remoteMcpConnections.authorize('installation', 'collection');
        expect(new URL(requests[1].url).search).toBe('');

        const iss = 'https://provider.example';
        await client.remoteMcpConnections.exchange('authorization-code', 'transaction-state', iss);
        expect(await requests[2].json()).toEqual({ code: 'authorization-code', state: 'transaction-state', iss });
    });
});
