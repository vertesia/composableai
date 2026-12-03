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
    await program.parseAsync(['apps', 'permissions', ...args], { from: 'user' });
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
            if (path.endsWith('/apps')) return Response.json([record]);
            return Response.json({});
        }),
    });
    mocks.getClient.mockResolvedValue(client);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('apps permissions allow', () => {
    it('adds the permission through the app update, resending the record as read at its revision', async () => {
        await command('allow', 'my-app', 'content:write');

        const [update] = updates();
        expect(new URL(update.url).pathname).toBe('/api/v1/apps/app-1');
        const body = sent[0];
        expect(body).toEqual({
            name: 'my-app',
            title: 'My App',
            description: 'Family recipes',
            publisher: 'family',
            visibility: 'private',
            status: 'beta',
            icon: 'book',
            source: record.source,
            oauth_scopes: ['openid', 'profile', 'offline_access', 'content:read', 'content:write'],
            expected_edit_revision: 4,
        });
        expect(printed()).toContain('Allowed content:write ("Create and edit content") for the app my-app');
        expect(printed()).toContain('is allowed: content:read ("Read content"), content:write');
    });

    it('treats a record without scopes as signing people in only', async () => {
        const { oauth_scopes: _scopes, ...signInOnly } = record;
        mocks.getClient.mockResolvedValue({
            apps: {
                list: vi.fn(async () => [signInOnly]),
                update: vi.fn(async (_id: string, payload: object) => ({ ...signInOnly, ...payload })),
            },
        });

        await command('allow', 'my-app', 'content:read');

        const client = await mocks.getClient();
        expect(client.apps.update).toHaveBeenCalledWith(
            'app-1',
            expect.objectContaining({ oauth_scopes: ['openid', 'profile', 'offline_access', 'content:read'] }),
        );
    });

    it('changes nothing when the app already has the permission', async () => {
        await command('allow', 'my-app', 'content:read');

        expect(updates()).toHaveLength(0);
        expect(printed()).toContain('already allowed content:read. Nothing changed.');
    });

    it('refuses a name that is not an app permission before reading the app', async () => {
        await expect(command('allow', 'my-app', 'content:wirte')).rejects.toThrow(
            /Not an app permission: content:wirte\. .*All of them: .*content:write/,
        );
        await expect(command('allow', 'my-app', 'openid')).rejects.toThrow('Not an app permission: openid');
        expect(requests).toHaveLength(0);
    });

    it("passes on the server's refusal with the way to allow it in Studio", async () => {
        updateError = {
            status: 403,
            message: 'Adding app permissions (content:write) requires a signed-in Studio session: a person signed in',
        };

        await expect(command('allow', 'my-app', 'content:write')).rejects.toThrow(
            /Could not allow content:write for the app my-app: Adding app permissions \(content:write\) requires a signed-in Studio session.*\nIn Studio, open the app .* under Permissions, choose Edit/s,
        );
    });

    it('asks to run it again when the app changed after it was read', async () => {
        updateError = { status: 409, message: 'The app manifest was changed after the caller read it.' };

        await expect(command('allow', 'my-app', 'content:write')).rejects.toThrow(
            'The app my-app was changed while its permissions were being updated. Run the command again.',
        );
    });
});

describe('apps permissions remove', () => {
    it('removes the permission and keeps the other scopes', async () => {
        await command('remove', 'my-app', 'content:read');

        const body = sent[0];
        expect(body.oauth_scopes).toEqual(['openid', 'profile', 'offline_access']);
        expect(body.expected_edit_revision).toBe(4);
        expect(printed()).toContain("may only sign people in: it cannot read or change the project's data.");
    });

    it('changes nothing when the app does not have the permission', async () => {
        await command('remove', 'my-app', 'content:write');

        expect(updates()).toHaveLength(0);
        expect(printed()).toContain('is not allowed content:write. Nothing changed.');
    });
});

describe('apps permissions list', () => {
    it("lists the app's permissions without the sign-in scopes, and who created it", async () => {
        await command('list', 'my-app');

        expect(printed()).toBe('The app my-app is allowed: content:read ("Read content").\nCreated by Ada Lovelace.');
    });

    it('prints JSON with --json', async () => {
        await command('list', 'my-app', '--json');

        expect(JSON.parse(printed())).toEqual({
            app: 'my-app',
            permissions: ['content:read'],
            scopes: record.oauth_scopes,
        });
    });
});
