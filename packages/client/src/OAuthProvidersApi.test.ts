import { describe, expect, it, vi } from 'vitest';
import { VertesiaClient } from './client.js';

function clientRecording(requests: Request[]): VertesiaClient {
    return new VertesiaClient({
        serverUrl: 'https://api.example.com',
        storeUrl: 'https://store.example.com',
        fetch: vi.fn(async () => Response.json({ access_token: 'token' })),
        onRequest: (request) => requests.push(request),
    });
}

describe('OAuthProvidersApi.getToken', () => {
    it('asks for the default scopes with an empty body', async () => {
        const requests: Request[] = [];
        expect(await clientRecording(requests).oauthProviders.getToken('provider-1')).toEqual({
            access_token: 'token',
        });
        expect(requests[0].method).toBe('POST');
        expect(new URL(requests[0].url).pathname).toBe('/api/v1/oauth-providers/provider-1/token');
        expect(await requests[0].json()).toEqual({});
    });

    it('sends the requested scope', async () => {
        const requests: Request[] = [];
        await clientRecording(requests).oauthProviders.getToken('provider-1', {
            scope: 'https://contoso.sharepoint.com/.default',
        });
        expect(await requests[0].json()).toEqual({ scope: 'https://contoso.sharepoint.com/.default' });
    });
});

describe('OAuthProvidersApi.disconnect', () => {
    function clientAnswering(status: object, requests: Request[]): VertesiaClient {
        return new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const method = input instanceof Request ? input.method : (init?.method ?? 'GET');
                return Response.json(method === 'GET' ? status : { success: true });
            }),
            onRequest: (request) => requests.push(request),
        });
    }

    it('removes the grant bound to the resource once the server has it', async () => {
        const requests: Request[] = [];
        const client = clientAnswering(
            {
                oauth_provider_id: 'p',
                oauth_provider_name: 'P',
                authenticated: true,
                resource: 'https://agent.example',
            },
            requests,
        );

        await client.oauthProviders.disconnect('p', { resource: 'https://agent.example' });

        expect(requests.map((request) => request.method)).toEqual(['GET', 'DELETE']);
        expect(new URL(requests[1].url).searchParams.get('resource')).toBe('https://agent.example');
    });

    it('removes nothing when the server answers a grant that is not bound to the resource', async () => {
        const requests: Request[] = [];
        // A server that does not keep grants per resource answers the provider's other grant.
        const client = clientAnswering(
            { oauth_provider_id: 'p', oauth_provider_name: 'P', authenticated: true },
            requests,
        );

        await expect(client.oauthProviders.disconnect('p', { resource: 'https://agent.example' })).rejects.toThrow(
            /resource-bound grants/,
        );
        expect(requests.map((request) => request.method)).toEqual(['GET']);
    });

    it('removes the shared grant without looking it up', async () => {
        const requests: Request[] = [];
        await clientAnswering({}, requests).oauthProviders.disconnect('p');
        expect(requests.map((request) => request.method)).toEqual(['DELETE']);
    });
});
