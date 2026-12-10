import { stripVTControlCharacters } from 'node:util';
import { VertesiaClient } from '@vertesia/client';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerAppsCommand } from './index.js';

const mocks = vi.hoisted(() => ({ getClient: vi.fn() }));
vi.mock('../client.js', () => ({ getClient: mocks.getClient }));

const record = {
    id: 'app-1',
    name: 'my-app',
    title: 'My App',
    description: 'Family recipes',
    publisher: 'family',
    visibility: 'private',
    status: 'beta',
    icon: 'book',
    source: { kind: 'git', git: { provider: 'vertesia', repository: 'my-app' } },
    oauth_scopes: ['openid', 'profile', 'offline_access', 'content:read'],
    oauth_client: { redirect_uris: ['https://my-app.example.com/app'] },
    account: 'account-1',
    created_by: 'user:u1',
    edit_revision: 4,
    created_at: '2026-11-30T09:57:50.000Z',
    updated_at: '2026-11-30T09:57:50.000Z',
};

let requests: Request[];
let sent: Record<string, unknown>[];
let updateError: { status: number; message: string } | undefined;
let registration: { client_id: string; redirect_uris: string[]; status: string };

async function command(...args: string[]) {
    const program = new Command().exitOverride().configureOutput({ writeErr: () => undefined });
    registerAppsCommand(program);
    await program.parseAsync(['apps', 'callbacks', ...args], { from: 'user' });
}

function updates() {
    return requests.filter((request) => request.method === 'PUT');
}

function printed() {
    return vi
        .mocked(console.log)
        .mock.calls.map((call) => stripVTControlCharacters(call.join(' ')))
        .join('\n');
}

beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    requests = [];
    sent = [];
    updateError = undefined;
    registration = { client_id: 'vts_my_app', redirect_uris: ['https://my-app.example.com/app'], status: 'active' };
    const client = new VertesiaClient({
        serverUrl: 'https://api.example.test',
        storeUrl: 'https://store.example.test',
        onRequest: (request) => requests.push(request),
        fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const request = new Request(input, init);
            const path = new URL(request.url).pathname;
            if (path.endsWith('/refs/resolve'))
                return Response.json([{ id: 'u1', name: 'Ada Lovelace', type: 'User' }]);
            if (request.method === 'PUT') {
                const body = (await request.json()) as { add?: string[]; remove?: string[] };
                sent.push(body);
                if (updateError) return Response.json({ message: updateError.message }, { status: updateError.status });
                const current = record.oauth_client.redirect_uris.filter((url) => !body.remove?.includes(url));
                const redirect_uris = [...new Set([...current, ...(body.add ?? [])])];
                return Response.json({ ...record, oauth_client: { redirect_uris }, edit_revision: 5 });
            }
            if (path.endsWith('/oauth-client')) return Response.json(registration);
            if (path.endsWith('/apps')) return Response.json([record]);
            return Response.json({});
        }),
    });
    mocks.getClient.mockResolvedValue(client);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('apps callbacks add', () => {
    it('sends only the URLs to add to the callbacks route', async () => {
        await command('add', 'my-app', 'https://localhost/');

        const [update] = updates();
        expect(new URL(update.url).pathname).toBe('/api/v1/apps/app-1/callbacks');
        expect(sent[0]).toEqual({ add: ['https://localhost/'] });
        expect(printed()).toContain('The app my-app lists https://localhost/.');
        // The registration the mock returns still lacks the new URL, so the declared list is shown beside it.
        expect(printed()).toContain('Its manifest declares:\n  https://my-app.example.com/app\n  https://localhost/');
        expect(printed()).toContain('Client ID (VITE_OAUTH_CLIENT_ID): vts_my_app');
    });

    it('sends the request even when the app already lists the URL, so a missing client is provisioned', async () => {
        await command('add', 'my-app', 'https://my-app.example.com/app');

        expect(sent).toEqual([{ add: ['https://my-app.example.com/app'] }]);
    });

    it('refuses a value that is not an absolute URL before reading the app', async () => {
        await expect(command('add', 'my-app', 'localhost:5173')).rejects.toThrow('Not an absolute http(s) URL');
        expect(requests).toHaveLength(0);
    });

    it('says where to change the callbacks when the server refuses', async () => {
        updateError = { status: 403, message: 'Standalone sign-in configuration requires an interactive session' };

        await expect(command('add', 'my-app', 'https://localhost/')).rejects.toThrow(
            /Could not change the callbacks of the app my-app: .*\nChange them in the app's settings in Vertesia/s,
        );
    });

    it('says the server is too old when it has no callbacks route', async () => {
        updateError = { status: 404, message: 'Not Found' };

        await expect(command('add', 'my-app', 'https://localhost/')).rejects.toThrow(
            'cannot change the callbacks of the app my-app from the CLI yet',
        );
    });

    it('succeeds when the change is saved but the client ID cannot be read', async () => {
        const updateCallbacks = vi.fn(async () => ({
            ...record,
            oauth_client: { redirect_uris: [...record.oauth_client.redirect_uris, 'https://localhost/'] },
        }));
        const getOAuthClient = vi.fn(async () => {
            throw new Error('socket hang up');
        });
        mocks.getClient.mockResolvedValue({
            apps: { list: vi.fn(async () => [record]), updateCallbacks, getOAuthClient },
        });

        await command('add', 'my-app', 'https://localhost/');

        expect(printed()).toContain('The app my-app lists https://localhost/.');
        expect(printed()).not.toContain('Client ID');
    });
});

describe('apps callbacks remove', () => {
    it('sends only the URLs to remove, including one that is not an http(s) URL', async () => {
        await command('remove', 'my-app', 'com.example.app:/callback');

        expect(sent).toEqual([{ remove: ['com.example.app:/callback'] }]);
    });

    it('reports what the saved manifest lists, and the registration as it is', async () => {
        registration.redirect_uris.push('https://old.example.com/app');

        await command('remove', 'my-app', 'https://old.example.com/app');

        expect(printed()).toContain('The app my-app no longer lists https://old.example.com/app.');
        expect(printed()).toContain(
            'registers the callbacks:\n  https://my-app.example.com/app\n  https://old.example.com/app',
        );
    });

    it('compares the URLs as the server trims them', async () => {
        await command('remove', 'my-app', ' https://my-app.example.com/app ');

        expect(sent).toEqual([{ remove: ['https://my-app.example.com/app'] }]);
    });

    it('reports the server refusing to remove the last callback', async () => {
        updateError = { status: 400, message: 'An app with standalone sign-in keeps at least one callback' };

        await expect(command('remove', 'my-app', 'https://my-app.example.com/app')).rejects.toThrow(
            'keeps at least one callback',
        );
    });
});

describe('apps callbacks list', () => {
    it('prints the callbacks and the client ID, or them as JSON', async () => {
        await command('list', 'my-app');
        expect(printed()).toContain('registers the callbacks:\n  https://my-app.example.com/app');
        expect(printed()).toContain('Client ID (VITE_OAUTH_CLIENT_ID): vts_my_app');

        vi.mocked(console.log).mockClear();
        await command('list', 'my-app', '--json');
        expect(JSON.parse(printed())).toEqual({
            app: 'my-app',
            callbacks: ['https://my-app.example.com/app'],
            registered_callbacks: ['https://my-app.example.com/app'],
            client_id: 'vts_my_app',
            client_status: 'active',
        });
    });

    it('keeps an unknown client status unknown', async () => {
        (registration as { status: string | null }).status = null;

        await command('list', 'my-app', '--json');

        expect(JSON.parse(printed()).client_status).toBeNull();
    });

    it('says when the OAuth client is disabled', async () => {
        registration.status = 'disabled';

        await command('list', 'my-app');

        expect(printed()).toContain('This client is disabled');
    });

    it('lists the callbacks to a caller who may not read the OAuth client', async () => {
        const getOAuthClient = vi.fn(async () => {
            throw Object.assign(new Error('Forbidden'), { status: 403 });
        });
        mocks.getClient.mockResolvedValue({ apps: { list: vi.fn(async () => [record]), getOAuthClient } });

        await command('list', 'my-app', '--json');

        expect(JSON.parse(printed())).toEqual({
            app: 'my-app',
            callbacks: ['https://my-app.example.com/app'],
            registered_callbacks: null,
            client_id: null,
            client_status: null,
        });
    });

    it('lists no client ID for an app without callbacks', async () => {
        const { oauth_client: _client, ...noClient } = record;
        const getOAuthClient = vi.fn();
        mocks.getClient.mockResolvedValue({ apps: { list: vi.fn(async () => [noClient]), getOAuthClient } });

        await command('list', 'my-app', '--json');

        expect(JSON.parse(printed())).toEqual({
            app: 'my-app',
            callbacks: [],
            registered_callbacks: null,
            client_id: null,
            client_status: null,
        });
        expect(getOAuthClient).not.toHaveBeenCalled();
    });
});
