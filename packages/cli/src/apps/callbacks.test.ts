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
                const body = (await request.json()) as Record<string, unknown>;
                sent.push(body);
                if (updateError) return Response.json({ message: updateError.message }, { status: updateError.status });
                return Response.json({ ...record, ...body, edit_revision: record.edit_revision + 1 });
            }
            if (path.endsWith('/oauth-client')) return Response.json({ client_id: 'vts_my_app' });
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
    it('adds the callback through the app update, resending the record as read at its revision', async () => {
        await command('add', 'my-app', 'https://localhost/');

        const [update] = updates();
        expect(new URL(update.url).pathname).toBe('/api/v1/apps/app-1');
        expect(sent[0]).toEqual({
            name: 'my-app',
            title: 'My App',
            description: 'Family recipes',
            publisher: 'family',
            visibility: 'private',
            status: 'beta',
            icon: 'book',
            source: record.source,
            oauth_scopes: record.oauth_scopes,
            oauth_client: { redirect_uris: ['https://my-app.example.com/app', 'https://localhost/'] },
            expected_edit_revision: 4,
        });
        expect(printed()).toContain('Added https://localhost/ to the app my-app');
        expect(printed()).toContain('Client ID (VITE_OAUTH_CLIENT_ID): vts_my_app');
    });

    it('keeps the other sign-in settings of the client', async () => {
        const withConsent = { ...record, oauth_client: { ...record.oauth_client, require_consent: true } };
        const update = vi.fn(async (_id: string, payload: object) => ({ ...withConsent, ...payload }));
        mocks.getClient.mockResolvedValue({
            apps: {
                list: vi.fn(async () => [withConsent]),
                update,
                getOAuthClient: vi.fn(async () => ({ client_id: 'c' })),
            },
        });

        await command('add', 'my-app', 'https://localhost/');

        expect(update).toHaveBeenCalledWith(
            'app-1',
            expect.objectContaining({
                oauth_client: {
                    redirect_uris: ['https://my-app.example.com/app', 'https://localhost/'],
                    require_consent: true,
                },
            }),
        );
    });

    it('creates the client for an app without callbacks', async () => {
        const { oauth_client: _client, ...noClient } = record;
        const update = vi.fn(async (_id: string, payload: object) => ({ ...noClient, ...payload }));
        mocks.getClient.mockResolvedValue({
            apps: {
                list: vi.fn(async () => [noClient]),
                update,
                getOAuthClient: vi.fn(async () => ({ client_id: 'c' })),
            },
        });

        await command('add', 'my-app', 'https://localhost/');

        expect(update).toHaveBeenCalledWith(
            'app-1',
            expect.objectContaining({ oauth_client: { redirect_uris: ['https://localhost/'] } }),
        );
    });

    it('changes nothing when the app already has the callback', async () => {
        await command('add', 'my-app', 'https://my-app.example.com/app');

        expect(updates()).toHaveLength(0);
        expect(printed()).toContain('already has https://my-app.example.com/app. Nothing changed.');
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

    it('asks to run again when the app changed meanwhile', async () => {
        updateError = { status: 409, message: 'Edit revision mismatch' };

        await expect(command('add', 'my-app', 'https://localhost/')).rejects.toThrow('Run the command again.');
    });
});

describe('apps callbacks remove', () => {
    it('removes only the callbacks named', async () => {
        const two = {
            ...record,
            oauth_client: { redirect_uris: ['https://my-app.example.com/app', 'https://localhost/'] },
        };
        const update = vi.fn(async (_id: string, payload: object) => ({ ...two, ...payload }));
        mocks.getClient.mockResolvedValue({
            apps: { list: vi.fn(async () => [two]), update, getOAuthClient: vi.fn(async () => ({ client_id: 'c' })) },
        });

        await command('remove', 'my-app', 'https://localhost/');

        expect(update).toHaveBeenCalledWith(
            'app-1',
            expect.objectContaining({ oauth_client: { redirect_uris: ['https://my-app.example.com/app'] } }),
        );
    });

    it('removes a registered callback that is not an http(s) URL', async () => {
        const native = {
            ...record,
            oauth_client: { redirect_uris: ['https://my-app.example.com/app', 'com.example.app:/callback'] },
        };
        const update = vi.fn(async (_id: string, payload: object) => ({ ...native, ...payload }));
        mocks.getClient.mockResolvedValue({
            apps: {
                list: vi.fn(async () => [native]),
                update,
                getOAuthClient: vi.fn(async () => ({ client_id: 'c' })),
            },
        });

        await command('remove', 'my-app', 'com.example.app:/callback');

        expect(update).toHaveBeenCalledWith(
            'app-1',
            expect.objectContaining({ oauth_client: { redirect_uris: ['https://my-app.example.com/app'] } }),
        );
    });

    it('lists no client ID for an app without callbacks', async () => {
        const { oauth_client: _client, ...noClient } = record;
        const getOAuthClient = vi.fn();
        mocks.getClient.mockResolvedValue({ apps: { list: vi.fn(async () => [noClient]), getOAuthClient } });

        await command('list', 'my-app', '--json');

        expect(JSON.parse(printed())).toEqual({ app: 'my-app', callbacks: [], client_id: null });
        expect(getOAuthClient).not.toHaveBeenCalled();
    });

    it('refuses to remove the last callback', async () => {
        await expect(command('remove', 'my-app', 'https://my-app.example.com/app')).rejects.toThrow(
            'would leave the app my-app with no callback',
        );
        expect(updates()).toHaveLength(0);
    });
});

describe('apps callbacks list', () => {
    it('prints the callbacks, or them as JSON', async () => {
        await command('list', 'my-app');
        expect(printed()).toContain('signs people in with the callbacks:\n  https://my-app.example.com/app');

        vi.mocked(console.log).mockClear();
        await command('list', 'my-app', '--json');
        expect(JSON.parse(printed())).toEqual({
            app: 'my-app',
            callbacks: ['https://my-app.example.com/app'],
            client_id: 'vts_my_app',
        });
    });
});
