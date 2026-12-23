import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '../profiles/index.js';
import { registerAppsCommand } from './index.js';
import { authBrokerUrl, environmentAnswers, grantRefusalHint, mergeEnv, parseEnv } from './init.js';

const mocks = vi.hoisted(() => ({ getClient: vi.fn(), refresh: vi.fn(), profile: undefined as unknown }));
vi.mock('../client.js', () => ({ getClient: mocks.getClient }));
vi.mock('../profiles/auth.js', () => ({ refreshProfileAccessToken: mocks.refresh }));
vi.mock('../profiles/index.js', () => ({
    config: {
        get current() {
            return mocks.profile;
        },
    },
}));

function profile(overrides: Partial<Profile>): Profile {
    return {
        name: 'test',
        config_url: 'https://cloud.us1.vertesia.io/cli',
        account: 'acc',
        project: 'proj',
        studio_server_url: 'https://api.us1.vertesia.io',
        zeno_server_url: 'https://api.us1.vertesia.io',
        ...overrides,
    };
}

describe('authBrokerUrl', () => {
    it.each([
        ['https://sts.vertesia.io', 'https://auth.us1.vertesia.io/'],
        ['https://sts.eu1.vertesia.io', 'https://auth.eu1.vertesia.io/'],
        ['https://sts-preview.us1.vertesia.io', 'https://auth.us1.vertesia.io/'],
        ['https://sts-preprod.us1.vertesia.io', 'https://auth.us1.vertesia.io/'],
        ['https://sts.dev1.vertesia.io', 'https://auth.dev1.vertesia.io/'],
        ['https://sts.us1.harness.vertesia.io', 'https://auth.us1.harness.vertesia.io/'],
        ['https://sts.example.com', undefined],
    ])('%s signs in with %s', (url, broker) => {
        expect(authBrokerUrl(url)).toBe(broker);
    });
});

describe('environmentAnswers', () => {
    it("takes the profile's URLs and the broker of its region", () => {
        expect(
            environmentAnswers(
                profile({
                    studio_server_url: 'https://api.eu1.vertesia.io',
                    zeno_server_url: 'https://api.eu1.vertesia.io',
                    oauth_server_url: 'https://sts.eu1.vertesia.io/',
                }),
            ),
        ).toEqual({
            STUDIO_URL: 'https://api.eu1.vertesia.io',
            ZENO_URL: 'https://api.eu1.vertesia.io',
            STS_URL: 'https://sts.eu1.vertesia.io',
            AUTH_SERVER_URL: 'https://auth.eu1.vertesia.io/',
        });
    });

    it.each([
        ['stored', profile({ oauth_server_url: 'https://sts.us1.vertesia.io/' })],
        ['derived from the API URL', profile({})],
    ])("names us1's token service as it names itself, when %s", (_case, us1) => {
        expect(environmentAnswers(us1)).toMatchObject({
            STS_URL: 'https://sts.vertesia.io',
            AUTH_SERVER_URL: 'https://auth.us1.vertesia.io/',
        });
    });

    it('derives the token service of a dev branch profile', () => {
        const answers = environmentAnswers(
            profile({
                studio_server_url: 'https://studio-server-dev-main.api.dev1.vertesia.io',
                zeno_server_url: 'https://zeno-server-dev-main.api.dev1.vertesia.io',
            }),
        );
        expect(answers.STS_URL).toBe('https://sts.dev1.vertesia.io');
        expect(answers.AUTH_SERVER_URL).toBe('https://auth.dev1.vertesia.io/');
    });

    it('falls back to the default broker for an unknown token service', () => {
        const answers = environmentAnswers(profile({ oauth_server_url: 'https://sts.example.com' }));
        expect(answers.AUTH_SERVER_URL).toBe('https://auth.vertesia.io/');
    });
});

describe('environmentAnswers and VERTESIA_TOKEN_SERVER_URL', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("uses the profile's token service, not this process's override", () => {
        vi.stubEnv('VERTESIA_TOKEN_SERVER_URL', 'https://sts.eu1.vertesia.io');
        const answers = environmentAnswers(profile({ oauth_server_url: 'https://sts.us1.vertesia.io/' }));
        expect(answers.STS_URL).toBe('https://sts.vertesia.io');
        expect(answers.AUTH_SERVER_URL).toBe('https://auth.us1.vertesia.io/');
    });
});

describe('parseEnv', () => {
    it('reads KEY=value lines and skips comments', () => {
        const values = parseEnv('# comment\nA=1\n  B = "two" \n# C=3\nexport D=\'four\'\nnot a line\n');
        expect([...values]).toEqual([
            ['A', '1'],
            ['B', 'two'],
            ['D', 'four'],
        ]);
    });
});

describe('parseEnv comments', () => {
    it('ends an unquoted value at the first #, as dotenv does, and keeps a # inside quotes', () => {
        const values = parseEnv('A=my-app # local dev\nB="x # y" # note\nC=#\nD=a#b\n');
        expect(values.get('A')).toBe('my-app');
        expect(values.get('B')).toBe('x # y');
        expect(values.get('C')).toBe('');
        expect(values.get('D')).toBe('a');
    });
});

describe('mergeEnv', () => {
    it('creates the file content when there is none', () => {
        const merge = mergeEnv('', { A: '1', B: '2' });
        expect(merge.written).toEqual(['A', 'B']);
        expect(merge.content).toBe('# Written by "vertesia apps local link"\nA=1\nB=2\n');
    });

    it('appends only missing keys, and keeps and reports different values', () => {
        const merge = mergeEnv('# mine\nA=1\nB=old', { A: '1', B: 'new', C: '3' });
        expect(merge.written).toEqual(['C']);
        expect(merge.kept).toEqual(['B']);
        expect(merge.content).toBe('# mine\nA=1\nB=old\n\n# Written by "vertesia apps local link"\nC=3\n');
    });

    it('leaves the content as it is when nothing is missing', () => {
        const merge = mergeEnv('A=1\n', { A: '1' });
        expect(merge).toEqual({ content: 'A=1\n', written: [], kept: [] });
    });
});

describe('parseEnv multiline values', () => {
    it('keeps an assignment inside a quoted multiline value out of the settings', () => {
        const values = parseEnv('NOTE="first\nVITE_OAUTH_CLIENT_ID=example\nlast"\nA=1\n');
        expect(values.has('VITE_OAUTH_CLIENT_ID')).toBe(false);
        expect(values.get('A')).toBe('1');
    });
});

describe('grantRefusalHint', () => {
    it('sends an account administrator back to sign in with every permission', () => {
        const hint = grantRefusalHint(['admin'], 'dev', 'run this command again');
        expect(hint).toContain('vertesia profiles edit dev');
        expect(hint).toContain('selecting all the permissions');
        expect(grantRefusalHint(['owner'], 'dev', 'run this command again')).toBe(hint);
    });

    it('sends anyone else to an account administrator', () => {
        expect(grantRefusalHint(['member'], 'dev', 'run this command again')).toContain('ask an account administrator');
        expect(grantRefusalHint(undefined, 'dev', 'run this command again')).toContain('ask an account administrator');
        expect(grantRefusalHint(['member'], 'dev', 'run this command again')).toContain('vertesia profiles edit dev');
    });
});

describe('apps local link', () => {
    let dir: string;
    const app = { id: 'app-1', account: 'acc', name: 'my-app', title: 'My App', edit_revision: 3 };
    const linked = { ...app, oauth_client: { redirect_uris: ['https://localhost/'] } };
    const forbidden = Object.assign(new Error('Forbidden'), { status: 403 });
    const apps = {
        list: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        install: vi.fn(),
        getAppInstallationByName: vi.fn(),
        getAllAppInstallations: vi.fn(),
        getOAuthClient: vi.fn(),
    };
    const createAce = vi.fn();
    const notFound = Object.assign(new Error('Not found'), { status: 404 });
    const jwt = (claims: object = {}) =>
        mocks.getClient.mockResolvedValue({
            baseUrl: 'https://api.us1.vertesia.io',
            storeUrl: 'https://api.us1.vertesia.io',
            getDecodedJWT: async () => ({ sub: 'user-1', account: { id: 'acc' }, project: { id: 'proj' }, ...claims }),
            apps,
            iam: { aces: { create: createAce } },
        });
    const output = () => vi.mocked(console.log).mock.calls.flat().join('\n');

    const link = async (...args: string[]) => {
        const program = new Command().exitOverride();
        registerAppsCommand(program);
        await program.parseAsync(['apps', 'local', 'link', ...args, '--dir', dir], { from: 'user' });
    };
    const local = () => readFile(path.join(dir, '.env.app.local'), 'utf8').then(parseEnv);

    beforeEach(async () => {
        vi.resetAllMocks();
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        dir = await mkdtemp(path.join(tmpdir(), 'apps-local-link-'));
        await writeFile(path.join(dir, '.env.app'), 'VITE_APP_NAME=my-app\n');
        mocks.profile = profile({ oauth_server_url: 'https://sts.us1.vertesia.io' });
        jwt();
        mocks.refresh.mockResolvedValue(undefined);
        apps.list.mockResolvedValue([app]);
        apps.update.mockResolvedValue(linked);
        apps.getAppInstallationByName.mockResolvedValue({ id: 'install-1', oauth_client_id: 'vts_one' });
        apps.getOAuthClient.mockResolvedValue({
            client_id: 'vts_one',
            status: 'active',
            redirect_uris: ['https://localhost/'],
        });
    });
    afterEach(async () => {
        vi.restoreAllMocks();
        process.exitCode = undefined;
        await rm(dir, { recursive: true, force: true });
    });

    it('allows localhost sign-in on an existing app and writes its client ID, leaving .env.app alone', async () => {
        await link();
        expect(apps.update).toHaveBeenCalledWith(
            'app-1',
            expect.objectContaining({
                oauth_client: { redirect_uris: ['https://localhost/'] },
                expected_edit_revision: 3,
            }),
        );
        expect(apps.create).not.toHaveBeenCalled();
        const values = await local();
        expect(values.get('VITE_OAUTH_CLIENT_ID')).toBe('vts_one');
        expect(values.get('VITE_VERTESIA_ACCOUNT_ID')).toBe('acc');
        expect(values.get('VITE_VERTESIA_PROJECT_ID')).toBe('proj');
        expect(await readFile(path.join(dir, '.env.app'), 'utf8')).toBe('VITE_APP_NAME=my-app\n');
        expect(process.exitCode).toBeUndefined();
    });

    it('works without app:manage once the app signs in from localhost', async () => {
        apps.list.mockResolvedValue([linked]);
        apps.getOAuthClient.mockRejectedValue(forbidden);
        await link();
        expect(apps.update).not.toHaveBeenCalled();
        expect((await local()).get('VITE_OAUTH_CLIENT_ID')).toBe('vts_one');
        expect(output()).not.toContain('its own OAuth client');
        expect(process.exitCode).toBeUndefined();
    });

    it('creates and installs a missing app, and gives the caller access', async () => {
        apps.list.mockResolvedValue([]);
        apps.create.mockResolvedValue(app);
        apps.getAppInstallationByName.mockResolvedValueOnce(null).mockRejectedValue(forbidden);
        apps.install.mockResolvedValue({ id: 'install-1', oauth_client_id: 'vts_one' });
        await link();
        expect(apps.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'my-app', visibility: 'private' }));
        expect(apps.update.mock.invocationCallOrder[0]).toBeLessThan(apps.install.mock.invocationCallOrder[0]);
        expect(apps.install).toHaveBeenCalledWith('app-1');
        expect(createAce).toHaveBeenCalledWith(
            expect.objectContaining({ principal: 'user-1', resource: 'install-1', role: 'app_member' }),
        );
        expect((await local()).get('VITE_OAUTH_CLIENT_ID')).toBe('vts_one');
        expect(process.exitCode).toBeUndefined();
    });

    it('reports a refused install and still writes the rest', async () => {
        apps.list.mockResolvedValue([linked]);
        apps.getAppInstallationByName.mockResolvedValue(null);
        apps.install.mockRejectedValue(forbidden);
        await link();
        expect(output()).toContain('Installing an app needs app:manage');
        expect(createAce).not.toHaveBeenCalled();
        expect((await local()).get('VITE_VERTESIA_PROJECT_ID')).toBe('proj');
        expect(process.exitCode).toBe(1);
    });

    it('gives the caller access to an installation they cannot read, and keeps its client ID', async () => {
        apps.list.mockResolvedValue([linked]);
        apps.getAppInstallationByName.mockRejectedValue(forbidden);
        apps.getAllAppInstallations.mockResolvedValue([
            { id: 'install-2', oauth_client_id: 'vts_named', instance_key: 'eu', manifest: { name: 'my-app' } },
            { id: 'install-1', oauth_client_id: 'vts_legacy', manifest: { name: 'my-app' } },
        ]);
        await link();
        expect(createAce).toHaveBeenCalledWith(expect.objectContaining({ resource: 'install-1' }));
        expect((await local()).get('VITE_OAUTH_CLIENT_ID')).toBe('vts_legacy');
    });

    it('reports, without changing it, the access of a caller who may not open the UI', async () => {
        const grants = { version: 1, project_id: 'proj', ids: ['install-1'], ui_restrictions: ['install-1'] };
        jwt({ app_installations: grants });
        apps.list.mockResolvedValue([linked]);
        await link();
        expect(createAce).not.toHaveBeenCalled();
        expect(output()).toContain('no access to the UI');
        expect(output()).toContain('vertesia -p test auth refresh');
        expect((await local()).get('VITE_OAUTH_CLIENT_ID')).toBe('vts_one');
        expect(process.exitCode).toBe(1);
    });

    it('reports access the renewed token no longer holds', async () => {
        const grants = { version: 1, project_id: 'proj', ids: ['install-1'], ui_restrictions: ['install-1'] };
        jwt({ app_installations: grants });
        const client = await mocks.getClient();
        mocks.refresh.mockImplementation(async () => {
            jwt({ app_installations: { version: 1, project_id: 'proj', ids: [] } });
            client.getDecodedJWT = (await mocks.getClient()).getDecodedJWT;
        });
        mocks.getClient.mockResolvedValue(client);
        apps.list.mockResolvedValue([linked]);
        await link();
        expect(output()).toContain('no access to the UI');
        expect(process.exitCode).toBe(1);
    });

    it.each([
        ['baseUrl', 'VERTESIA_SERVER_URL'],
        ['storeUrl', 'VERTESIA_STORE_URL'],
    ])('refuses a client whose %s is not the profile one, before any change', async (key, variable) => {
        const client = await mocks.getClient();
        mocks.getClient.mockResolvedValue({ ...client, [key]: 'https://api.eu1.vertesia.io' });
        await expect(link()).rejects.toThrow(`Unset ${variable}`);
        expect(apps.list).not.toHaveBeenCalled();
        await expect(readFile(path.join(dir, '.env.app.local'), 'utf8')).rejects.toThrow('ENOENT');
    });

    it('does not say the app lists localhost when adding it was refused', async () => {
        apps.list.mockResolvedValue([{ ...app, oauth_client: { redirect_uris: ['https://app.example.com/'] } }]);
        apps.update.mockRejectedValue(forbidden);
        apps.getOAuthClient.mockResolvedValue({
            client_id: 'vts_one',
            status: 'active',
            redirect_uris: ['https://app.example.com/'],
        });
        await link();
        expect(output()).not.toContain('although the app lists it');
        expect(process.exitCode).toBe(1);
    });

    it('renews the token before it reports UI access an administrator may have given', async () => {
        const grants = { version: 1, project_id: 'proj', ids: ['install-1'] };
        jwt({ app_installations: { ...grants, ui_restrictions: ['install-1'] } });
        mocks.refresh.mockImplementation(async () => {
            jwt({ app_installations: grants });
            const renewed = await mocks.getClient();
            client.getDecodedJWT = renewed.getDecodedJWT;
        });
        const client = await mocks.getClient();
        mocks.getClient.mockResolvedValue(client);
        apps.list.mockResolvedValue([linked]);
        await link();
        expect(createAce).not.toHaveBeenCalled();
        expect(process.exitCode).toBeUndefined();
    });

    it("keeps the installation's client ID when access to it cannot be given", async () => {
        apps.list.mockResolvedValue([linked]);
        apps.getAppInstallationByName.mockRejectedValue(forbidden);
        apps.getAllAppInstallations.mockResolvedValue([
            { id: 'install-1', oauth_client_id: 'vts_legacy', manifest: { name: 'my-app' } },
        ]);
        createAce.mockRejectedValue(forbidden);
        await link();
        expect((await local()).get('VITE_OAUTH_CLIENT_ID')).toBe('vts_legacy');
        expect(process.exitCode).toBe(1);
    });

    it.each([
        ['an API key', { type: 'apikey' }, forbidden, 'sign in as a user'],
        ['a server failure', { account_roles: ['admin'] }, new Error('Unavailable'), 'run this command again'],
    ])('does not blame the sign-in when giving access fails for %s', async (_case, claims, error, hint) => {
        jwt(claims);
        apps.list.mockResolvedValue([linked]);
        apps.getAppInstallationByName.mockRejectedValue(forbidden);
        apps.getAllAppInstallations.mockResolvedValue([{ id: 'install-1', manifest: { name: 'my-app' } }]);
        createAce.mockRejectedValue(error);
        await link();
        expect(output()).toContain(hint);
        expect(output()).not.toContain('did not approve');
        expect(process.exitCode).toBe(1);
    });

    it('refuses credentials that select no project, before any change', async () => {
        jwt({ project: undefined });
        await expect(link()).rejects.toThrow('select no project');
        expect(apps.update).not.toHaveBeenCalled();
    });

    it('names the permission to look up an installation it cannot read', async () => {
        apps.list.mockResolvedValue([linked]);
        apps.getAppInstallationByName.mockRejectedValue(forbidden);
        apps.getAllAppInstallations.mockRejectedValue(forbidden);
        await link();
        expect(output()).toContain('project:admin');
        expect(process.exitCode).toBe(1);
    });

    it.each([
        ['is disabled', { status: 'disabled', redirect_uris: ['https://localhost/'] }],
        ['does not accept https://localhost/', { status: 'active', redirect_uris: ['https://app.example.com/'] }],
    ])('fails when the shared OAuth client %s', async (message, client) => {
        apps.list.mockResolvedValue([linked]);
        apps.getOAuthClient.mockResolvedValue({ client_id: 'vts_one', ...client });
        await link();
        expect(output()).toContain(message);
        expect(process.exitCode).toBe(1);
    });

    it('needs no grant when installing gave access already', async () => {
        apps.list.mockResolvedValue([linked]);
        // Only the renewed token holds the access the install gave.
        apps.getAppInstallationByName.mockResolvedValueOnce(null).mockRejectedValue(forbidden);
        mocks.refresh.mockImplementation(async () => {
            apps.getAppInstallationByName.mockResolvedValue({ id: 'install-1' });
        });
        apps.install.mockResolvedValue({ id: 'install-1', oauth_client_id: 'vts_one' });
        await link();
        expect(createAce).not.toHaveBeenCalled();
        expect(process.exitCode).toBeUndefined();
    });

    it('keeps an edit made to .env.app.local while the server is called', async () => {
        apps.list.mockImplementation(async () => {
            await writeFile(path.join(dir, '.env.app.local'), 'MINE=1\n');
            return [linked];
        });
        await link();
        expect((await local()).get('MINE')).toBe('1');
        expect((await local()).get('VITE_OAUTH_CLIENT_ID')).toBe('vts_one');
    });

    it('writes only the profile URLs that differ from .env.app, and nothing on a second run', async () => {
        await writeFile(
            path.join(dir, '.env.app'),
            'VITE_APP_NAME=my-app\nVITE_VERTESIA_STUDIO_URL=x\nVITE_VERTESIA_STS_URL=https://sts.vertesia.io\n',
        );
        apps.list.mockResolvedValue([linked]);
        await link();
        const values = await local();
        expect(values.has('VITE_VERTESIA_STS_URL')).toBe(false);
        expect(values.get('VITE_AUTH_SERVER_URL')).toBe('https://auth.us1.vertesia.io/');
        const content = await readFile(path.join(dir, '.env.app.local'), 'utf8');
        await link();
        expect(await readFile(path.join(dir, '.env.app.local'), 'utf8')).toBe(content);
    });

    it('links the app .env.app.local names over the one in .env.app', async () => {
        await writeFile(path.join(dir, '.env.app.local'), 'VITE_APP_NAME=other-app\n');
        apps.list.mockResolvedValue([linked, { ...linked, id: 'app-2', name: 'other-app' }]);
        await link();
        expect(apps.getAppInstallationByName).toHaveBeenCalledWith('other-app');
        expect(apps.getOAuthClient).toHaveBeenCalledWith('app-2');
    });

    it('refuses another name than the one the project uses, before any change', async () => {
        await expect(link('other-app')).rejects.toThrow('names the app my-app, not other-app');
        expect(mocks.getClient).not.toHaveBeenCalled();
    });

    it('writes the name it was given when the project has none', async () => {
        await writeFile(path.join(dir, '.env.app'), '');
        apps.list.mockResolvedValue([linked]);
        await link('my-app');
        expect((await local()).get('VITE_APP_NAME')).toBe('my-app');
    });

    it('says to run the same command again after a refused creation', async () => {
        apps.list.mockResolvedValue([]);
        apps.create.mockRejectedValue(forbidden);
        await expect(link()).rejects.toThrow('run this command again');
    });

    it('declares the UI of an App Builder draft known by its tag alone', async () => {
        apps.list.mockResolvedValue([{ ...app, tags: ['appgen'] }]);
        await link();
        expect(apps.update).toHaveBeenCalledWith('app-1', expect.objectContaining({ capabilities: ['ui'] }));
    });

    it('says that a catalog app without a regional registration cannot sign in here', async () => {
        apps.list.mockResolvedValue([{ ...linked, account: undefined }]);
        apps.getAppInstallationByName.mockResolvedValue({ id: 'install-1' });
        await link();
        expect(output()).toContain('no OAuth client in this region');
        expect(process.exitCode).toBe(1);
    });

    it('leaves the file unchanged when only its client ID differs', async () => {
        await writeFile(path.join(dir, '.env.app.local'), 'VITE_OAUTH_CLIENT_ID=vts_other\n');
        apps.list.mockResolvedValue([linked]);
        await link();
        expect(apps.getAppInstallationByName).toHaveBeenCalled();
        expect(await readFile(path.join(dir, '.env.app.local'), 'utf8')).toBe('VITE_OAUTH_CLIENT_ID=vts_other\n');
        expect(output()).toContain('sets VITE_OAUTH_CLIENT_ID to other values');
        expect(process.exitCode).toBe(1);
    });

    it('needs no grant for an app open to the whole project', async () => {
        apps.list.mockResolvedValue([linked]);
        apps.getAppInstallationByName.mockResolvedValue(null);
        apps.install.mockResolvedValue({ id: 'install-1', oauth_client_id: 'vts_one', access_control: 'none' });
        await link();
        expect(createAce).not.toHaveBeenCalled();
        expect(process.exitCode).toBeUndefined();
    });

    it("does not look for the client of another account's app", async () => {
        apps.list.mockResolvedValue([{ ...linked, account: 'publisher' }]);
        apps.getAppInstallationByName.mockResolvedValue({ id: 'install-1' });
        apps.getOAuthClient.mockRejectedValue(notFound);
        await link();
        expect(apps.update).not.toHaveBeenCalled();
        expect(output()).toContain('Ask its publisher');
        expect(process.exitCode).toBe(1);
    });

    it('does not bring back the callbacks of an app whose sign-in was turned off', async () => {
        apps.getOAuthClient.mockResolvedValue({
            client_id: 'vts_one',
            status: 'active',
            redirect_uris: ['https://retired.example.com/app'],
        });
        await link();
        expect(apps.update.mock.calls[0]?.[1].oauth_client).toEqual({ redirect_uris: ['https://localhost/'] });
    });

    it.each([
        ['account', { account: { id: 'other' } }],
        ['project', { project: { id: 'other' } }],
    ])('refuses credentials of another %s before any change', async (_, claims) => {
        jwt(claims);
        await expect(link()).rejects.toThrow('The credentials in use select');
        expect(apps.list).not.toHaveBeenCalled();
    });

    it('keeps the callbacks only the OAuth client registers', async () => {
        const deployed = 'https://my-app.example.com/app';
        apps.list.mockResolvedValue([{ ...app, oauth_client: { redirect_uris: [deployed] } }]);
        apps.getOAuthClient.mockResolvedValue({
            client_id: 'vts_one',
            status: 'active',
            redirect_uris: [deployed, 'https://only-client.example.com/app'],
        });
        await link();
        expect(apps.update.mock.calls[0]?.[1].oauth_client).toEqual({
            redirect_uris: [deployed, 'https://only-client.example.com/app', 'https://localhost/'],
        });
    });

    it('declares the UI of an App Builder app that has no version yet, and of no other app', async () => {
        const source = { kind: 'git', git: { url: '{{git}}/acc/my-app.git' } };
        apps.list.mockResolvedValue([{ ...app, source }]);
        await link();
        expect(apps.update.mock.calls[0]?.[1].capabilities).toEqual(['ui']);
        apps.list.mockResolvedValue([{ ...app, source, capabilities: ['tools'] }]);
        await link();
        expect(apps.update.mock.calls[1]?.[1].capabilities).toEqual(['tools']);
    });

    it('creates the client of an app that lists localhost but has none', async () => {
        apps.list.mockResolvedValue([linked]);
        apps.getAppInstallationByName.mockResolvedValue({ id: 'install-1' });
        apps.getOAuthClient.mockRejectedValueOnce(notFound);
        await link();
        expect(apps.update.mock.calls[0]?.[1].oauth_client).toEqual(linked.oauth_client);
        expect((await local()).get('VITE_OAUTH_CLIENT_ID')).toBe('vts_one');
        expect(process.exitCode).toBeUndefined();
    });

    it('changes neither the app nor .env.app.local when the file is set up for another project', async () => {
        const content = 'VITE_VERTESIA_PROJECT_ID=other\nVITE_OAUTH_CLIENT_ID=vts_other\n';
        await writeFile(path.join(dir, '.env.app.local'), content);
        await link();
        expect(await readFile(path.join(dir, '.env.app.local'), 'utf8')).toBe(content);
        expect(output()).toContain('sets VITE_VERTESIA_PROJECT_ID to other values');
        expect(output()).toContain('then run this command again');
        expect(apps.list).not.toHaveBeenCalled();
        expect(process.exitCode).toBe(1);
    });

    it('reports a refused callback and still writes the rest', async () => {
        apps.update.mockRejectedValue(forbidden);
        apps.getAppInstallationByName.mockResolvedValue({ id: 'install-1' });
        apps.getOAuthClient.mockRejectedValue(notFound);
        await link();
        const values = await local();
        expect(values.has('VITE_OAUTH_CLIENT_ID')).toBe(false);
        expect(values.get('VITE_VERTESIA_PROJECT_ID')).toBe('proj');
        expect(process.exitCode).toBe(1);
    });
});
