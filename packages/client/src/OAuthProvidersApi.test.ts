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
    it('removes the grant bound to a resource on its own route', async () => {
        const requests: Request[] = [];
        await clientRecording(requests).oauthProviders.disconnect('p', { resource: 'https://agent.example' });

        expect(requests.map((request) => request.method)).toEqual(['DELETE']);
        const url = new URL(requests[0].url);
        expect(url.pathname).toBe('/api/v1/oauth-providers/p/resource-grant');
        expect(url.searchParams.get('resource')).toBe('https://agent.example');
    });

    it('removes the grant bound to no resource', async () => {
        const requests: Request[] = [];
        await clientRecording(requests).oauthProviders.disconnect('p');

        expect(new URL(requests[0].url).pathname).toBe('/api/v1/oauth-providers/p/disconnect');
        expect(new URL(requests[0].url).search).toBe('');
    });
});

describe('OAuthProvidersApi.getStatus', () => {
    function clientAnswering(body: unknown): VertesiaClient {
        return new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch: vi.fn(async () => Response.json(body)),
        });
    }

    it('reports the grant of the resource asked for', async () => {
        const status = { oauth_provider_id: 'p', authenticated: true, resource: 'https://agent.example' };
        expect(
            await clientAnswering(status).oauthProviders.getStatus('p', { resource: 'https://agent.example' }),
        ).toEqual(status);
    });

    it('does not take another grant for the resource asked for', async () => {
        const status = { oauth_provider_id: 'p', oauth_provider_name: 'P', authenticated: true, scope: 'read' };
        expect(
            await clientAnswering(status).oauthProviders.getStatus('p', { resource: 'https://agent.example' }),
        ).toEqual({ oauth_provider_id: 'p', oauth_provider_name: 'P', authenticated: false });
    });
});

describe('OAuthProvidersApi.authorize', () => {
    function clientAnswering(body: unknown, requests: Request[] = []): VertesiaClient {
        return new VertesiaClient({
            serverUrl: 'https://api.example.com',
            storeUrl: 'https://store.example.com',
            fetch: vi.fn(async () => Response.json(body)),
            onRequest: (request) => requests.push(request),
        });
    }

    it('starts a grant for the resource asked for when the server binds it', async () => {
        const requests: Request[] = [];
        const answer = {
            authorization_url: 'https://idp.example/authorize',
            state: 's',
            resource: 'https://agent.example',
        };

        expect(
            await clientAnswering(answer, requests).oauthProviders.authorize('p', {
                resource: 'https://agent.example',
            }),
        ).toEqual(answer);
        expect(new URL(requests[0].url).searchParams.get('resource')).toBe('https://agent.example');
    });

    it('refuses the flow of a server that ignored the resource asked for', async () => {
        const answer = { authorization_url: 'https://idp.example/authorize', state: 's' };

        await expect(
            clientAnswering(answer).oauthProviders.authorize('p', { resource: 'https://agent.example' }),
        ).rejects.toThrow(/single resource/);
    });

    it('refuses a flow bound to another resource', async () => {
        const answer = {
            authorization_url: 'https://idp.example/authorize',
            state: 's',
            resource: 'https://other.example',
        };

        await expect(
            clientAnswering(answer).oauthProviders.authorize('p', { resource: 'https://agent.example' }),
        ).rejects.toThrow(/single resource/);
    });

    it('starts the grant bound to no resource as before', async () => {
        const answer = { authorization_url: 'https://idp.example/authorize', state: 's' };

        expect(await clientAnswering(answer).oauthProviders.authorize('p')).toEqual(answer);
    });
});
