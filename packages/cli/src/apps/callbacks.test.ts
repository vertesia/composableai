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
let stored: typeof record;

async function command(...args: string[]) {
    const program = new Command().exitOverride().configureOutput({ writeErr: () => undefined });
    registerAppsCommand(program);
    await program.parseAsync(['apps', 'callbacks', ...args], { from: 'user' });
}

function updates() {
    return requests.filter((request) => request.method === 'PUT');
}

function sentCallbacks() {
    return sent.map((body) => (body.oauth_client as { redirect_uris: string[] }).redirect_uris);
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
    stored = structuredClone(record);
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
                const body = (await request.json()) as Record<string, unknown>;
                sent.push(body);
                if (updateError) return Response.json({ message: updateError.message }, { status: updateError.status });
                const { expected_edit_revision: _revision, ...manifest } = body;
                return Response.json({ ...stored, ...manifest, edit_revision: stored.edit_revision + 1 });
            }
            if (path.endsWith('/oauth-client')) return Response.json(registration);
            if (path.endsWith('/apps')) return Response.json([stored]);
            return Response.json({});
        }),
    });
    mocks.getClient.mockResolvedValue(client);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('apps callbacks add', () => {
    it('sends the caller to the development project of an App Builder app', async () => {
        const message = 'This app can only be developed from its App Builder development project';
        updateError = { status: 403, message };
        const failure = command('add', 'my-app', 'https://localhost/');
        await expect(failure).rejects.toThrow('Use a profile for the project the app is developed in');
        await expect(failure).rejects.not.toThrow('ask someone who holds');
    });

    it('does not suggest another profile when the development project is unknown', async () => {
        const message = 'The App Builder development project could not be determined for this app';
        updateError = { status: 409, message };
        await expect(command('add', 'my-app', 'https://localhost/')).rejects.not.toThrow('Use a profile');
    });

    it('declares the UI of an App Builder draft, which the server needs to accept a callback', async () => {
        const { oauth_client: _none, source: _source, ...draft } = record;
        stored = { ...draft, tags: ['appgen'] } as unknown as typeof record;
        await command('add', 'my-app', 'https://localhost/');
        expect(sent[0]).toMatchObject({
            capabilities: ['ui'],
            oauth_client: { redirect_uris: ['https://localhost/'] },
        });
    });

    it('sends the manifest back as it was read, with the URL added and the revision it was read at', async () => {
        await command('add', 'my-app', 'https://localhost/');

        const [update] = updates();
        expect(new URL(update.url).pathname).toBe('/api/v1/apps/app-1');
        expect(sent[0]).toMatchObject({
            name: 'my-app',
            title: 'My App',
            oauth_scopes: record.oauth_scopes,
            source: record.source,
            oauth_client: { redirect_uris: ['https://my-app.example.com/app', 'https://localhost/'] },
            expected_edit_revision: 4,
        });
        expect(printed()).toContain('The app my-app lists https://localhost/.');
        // The registration the mock returns still lacks the new URL, so the declared list is shown beside it.
        expect(printed()).toContain('Its manifest declares:\n  https://my-app.example.com/app\n  https://localhost/');
        expect(printed()).toContain('Client ID (VITE_OAUTH_CLIENT_ID): vts_my_app');
    });

    it('sends the request even when the app already lists the URL, so a missing client is provisioned', async () => {
        await command('add', 'my-app', 'https://my-app.example.com/app');

        expect(sentCallbacks()).toEqual([['https://my-app.example.com/app']]);
    });

    it('saves an added URL as the browser serializes it', async () => {
        await command('add', 'my-app', 'https://my-app.vercel.app:443/app');

        expect(sentCallbacks()).toEqual([['https://my-app.example.com/app', 'https://my-app.vercel.app/app']]);
        expect(printed()).toContain('The app my-app lists https://my-app.vercel.app/app.');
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

    it('escapes control characters in the refusal the server sends', async () => {
        updateError = { status: 403, message: 'Ada\u001b[2J Lovelace lacks app:manage' };

        const error = await command('add', 'my-app', 'https://localhost/').catch((err: Error) => err);

        expect(String(error)).not.toContain('\u001b');
        expect(String(error)).toContain('Ada\\u001b[2J Lovelace');
    });

    it('escapes control characters in any other error the server sends', async () => {
        updateError = { status: 400, message: 'Invalid\u009b2J manifest' };

        const error = await command('add', 'my-app', 'https://localhost/').catch((err: Error) => err);

        expect(String(error)).not.toContain('\u009b');
        expect(String(error)).toContain('Invalid\\u009b2J manifest');
    });

    it('asks to run the command again when the app changed meanwhile', async () => {
        updateError = { status: 409, message: 'Edit revision mismatch' };

        await expect(command('add', 'my-app', 'https://localhost/')).rejects.toThrow(
            /Edit revision mismatch[\s\S]*If the app was edited while the command ran, run it again/,
        );
    });

    it('succeeds when the change is saved but the client ID cannot be read', async () => {
        const update = vi.fn(async () => ({
            ...record,
            oauth_client: { redirect_uris: [...record.oauth_client.redirect_uris, 'https://localhost/'] },
        }));
        const getOAuthClient = vi.fn(async () => {
            if (!update.mock.calls.length) return registration;
            throw new Error('socket hang up');
        });
        mocks.getClient.mockResolvedValue({
            apps: { list: vi.fn(async () => [record]), update, getOAuthClient },
        });

        await command('add', 'my-app', 'https://localhost/');

        expect(printed()).toContain('The app my-app lists https://localhost/.');
        expect(printed()).not.toContain('Client ID');
    });

    it('changes nothing when the callbacks the client registers cannot be read', async () => {
        const update = vi.fn();
        const getOAuthClient = vi.fn(async () => {
            throw new Error('socket hang up');
        });
        mocks.getClient.mockResolvedValue({ apps: { list: vi.fn(async () => [record]), update, getOAuthClient } });
        await expect(command('add', 'my-app', 'https://localhost/')).rejects.toThrow('socket hang up');
        expect(update).not.toHaveBeenCalled();
    });
});

describe('apps callbacks remove', () => {
    it('keeps the callbacks only the OAuth client registers', async () => {
        stored.oauth_client.redirect_uris.push('https://old.example.com/app');
        registration.redirect_uris.push('https://only-client.example.com/app');

        await command('remove', 'my-app', 'https://old.example.com/app');

        expect(sentCallbacks()).toEqual([['https://my-app.example.com/app', 'https://only-client.example.com/app']]);
    });

    it('removes only the URLs named, including one that is not an http(s) URL, and keeps the others', async () => {
        stored.oauth_client.redirect_uris.push('com.example.app:/callback');

        await command('remove', 'my-app', 'com.example.app:/callback');

        expect(sentCallbacks()).toEqual([['https://my-app.example.com/app']]);
        expect(printed()).toContain('The app my-app no longer lists com.example.app:/callback.');
    });

    it('prints the registration as it is', async () => {
        stored.oauth_client.redirect_uris.push('https://old.example.com/app');
        registration.redirect_uris.push('https://old.example.com/app');

        await command('remove', 'my-app', 'https://old.example.com/app');

        expect(printed()).toContain(
            'registers the callbacks:\n  https://my-app.example.com/app\n  https://old.example.com/app',
        );
    });

    it('compares the URLs trimmed', async () => {
        stored.oauth_client.redirect_uris.push('https://old.example.com/app');

        await command('remove', 'my-app', ' https://old.example.com/app ');

        expect(sentCallbacks()).toEqual([['https://my-app.example.com/app']]);
    });

    it('removes a callback written with a default port', async () => {
        stored.oauth_client.redirect_uris.push('https://old.example.com/app');

        await command('remove', 'my-app', 'https://old.example.com:443/app');

        expect(sentCallbacks()).toEqual([['https://my-app.example.com/app']]);
    });

    it('removes only the exact entry when the app lists both spellings', async () => {
        stored.oauth_client.redirect_uris.push('https://old.example.com:443/app', 'https://old.example.com/app');

        await command('remove', 'my-app', 'https://old.example.com:443/app');

        expect(sentCallbacks()).toEqual([['https://my-app.example.com/app', 'https://old.example.com/app']]);
    });

    it('refuses to remove a callback only the OAuth client registers, which the server would keep', async () => {
        registration.redirect_uris.push('https://only-client.example.com/app');
        await expect(command('remove', 'my-app', 'https://only-client.example.com/app')).rejects.toThrow(
            'does not list https://only-client.example.com/app',
        );
        expect(updates()).toHaveLength(0);
    });

    it('refuses to remove a callback the app does not list', async () => {
        await expect(command('remove', 'my-app', 'https://other.example.com/app')).rejects.toThrow(
            'does not list https://other.example.com/app',
        );
        expect(updates()).toHaveLength(0);
    });

    it('escapes control characters in the URLs its messages repeat', async () => {
        await expect(command('remove', 'my-app', 'https://evil.example/\u001b[2Jx')).rejects.toThrow(
            'does not list https://evil.example/\\u001b[2Jx',
        );
    });

    it('refuses to remove the last callback before sending anything', async () => {
        await expect(command('remove', 'my-app', 'https://my-app.example.com/app')).rejects.toThrow(
            'keeps at least one callback',
        );
        expect(updates()).toHaveLength(0);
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
            standalone_sign_in: true,
        });
    });

    it('keeps an unknown client status unknown', async () => {
        (registration as { status: string | null }).status = null;

        await command('list', 'my-app', '--json');

        expect(JSON.parse(printed()).client_status).toBeNull();
    });

    it('escapes control characters in the URLs it prints', async () => {
        registration.redirect_uris.push('https://evil.example/\u001b[2Jx');

        await command('list', 'my-app');

        const output = vi
            .mocked(console.log)
            .mock.calls.map((call) => call.join(' '))
            .join('\n');
        expect(output).not.toContain('\u001b[2J');
        expect(output).toContain('https://evil.example/\\u001b[2Jx');
    });

    it('escapes C1 control characters in the JSON it prints, which a parser reads back', async () => {
        registration.redirect_uris.push('https://evil.example/\u009b2Jx');

        await command('list', 'my-app', '--json');

        const output = vi
            .mocked(console.log)
            .mock.calls.map((call) => call.join(' '))
            .join('\n');
        expect(output).not.toContain('\u009b');
        expect(output).toContain('https://evil.example/\\u009b2Jx');
        expect(JSON.parse(output).registered_callbacks).toContain('https://evil.example/\u009b2Jx');
    });

    it('says when the OAuth client is disabled', async () => {
        registration.status = 'disabled';

        await command('list', 'my-app');

        expect(printed()).toContain('This client is disabled');
    });

    it('escapes an error it only lets through, such as a failed registration lookup', async () => {
        const getOAuthClient = vi.fn(async () => {
            throw Object.assign(new Error('Upstream\u001b]0;owned\u0007 failure'), { status: 500 });
        });
        mocks.getClient.mockResolvedValue({ apps: { list: vi.fn(async () => [record]), getOAuthClient } });

        const error = await command('list', 'my-app').catch((err: Error) => err);

        expect(String(error)).not.toContain('\u001b');
        expect(String(error)).not.toContain('\u0007');
        expect(String(error)).toContain('Upstream\\u001b]0;owned\\u0007 failure');
    });

    it('escapes bidirectional controls, in the text and in the JSON it prints', async () => {
        registration.redirect_uris.push('https://evil.example/‮gro.elpmaxe');

        await command('list', 'my-app');
        await command('list', 'my-app', '--json');

        expect(printed()).not.toContain('‮');
        expect(printed()).toContain('https://evil.example/\\u202egro.elpmaxe');
        const json = vi.mocked(console.log).mock.calls.at(-1)?.[0] as string;
        expect(JSON.parse(json).registered_callbacks).toContain('https://evil.example/‮gro.elpmaxe');
    });

    it('prints a value holding a line break on one line, so it cannot forge another line', async () => {
        registration.redirect_uris.push('https://evil.example/\nClient ID (VITE_OAUTH_CLIENT_ID): vts_forged');

        await command('list', 'my-app');

        expect(printed()).not.toContain('\nClient ID (VITE_OAUTH_CLIENT_ID): vts_forged');
        expect(printed()).toContain('https://evil.example/\\u000aClient ID');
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
            standalone_sign_in: true,
        });
    });

    it('lists no client ID for an app without callbacks or a registration', async () => {
        const { oauth_client: _client, ...noClient } = record;
        const getOAuthClient = vi.fn(async () => {
            throw Object.assign(new Error('Not Found'), { status: 404 });
        });
        mocks.getClient.mockResolvedValue({ apps: { list: vi.fn(async () => [noClient]), getOAuthClient } });

        await command('list', 'my-app', '--json');

        expect(JSON.parse(printed())).toEqual({
            app: 'my-app',
            callbacks: [],
            registered_callbacks: null,
            client_id: null,
            client_status: null,
            standalone_sign_in: false,
        });
        await command('list', 'my-app');
        expect(printed()).toContain('Standalone sign-in is off for this app');
    });

    it('lists a registration left behind when the manifest declares no callbacks', async () => {
        const { oauth_client: _client, ...noClient } = record;
        const getOAuthClient = vi.fn(async () => registration);
        mocks.getClient.mockResolvedValue({ apps: { list: vi.fn(async () => [noClient]), getOAuthClient } });

        await command('list', 'my-app', '--json');

        expect(JSON.parse(printed())).toMatchObject({
            callbacks: [],
            client_id: 'vts_my_app',
            standalone_sign_in: false,
        });

        await command('list', 'my-app');
        expect(printed()).toContain('Standalone sign-in is off for this app');
    });
});
