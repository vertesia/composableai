import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '../profiles/index.js';
import { registerAppsCommand } from './index.js';
import { authBrokerUrl, environmentAnswers, grantRefusalHint, mergeEnv, parseEnv } from './init.js';

const mocks = vi.hoisted(() => ({ getClient: vi.fn(), profile: undefined as unknown }));
vi.mock('../client.js', () => ({ getClient: mocks.getClient }));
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
        expect(answers.STS_URL).toBe('https://sts.us1.vertesia.io');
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
        const hint = grantRefusalHint(['admin'], 'dev');
        expect(hint).toContain('vertesia profiles edit dev');
        expect(hint).toContain('selecting all the permissions');
    });

    it('sends anyone else to an account administrator', () => {
        expect(grantRefusalHint(['member'], 'dev')).toContain('ask an account administrator');
        expect(grantRefusalHint(undefined, 'dev')).toContain('ask an account administrator');
    });
});

describe('apps local link', () => {
    let dir: string;
    const app = { id: 'app-1', name: 'my-app', title: 'My App', edit_revision: 3 };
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

    const link = async () => {
        const program = new Command();
        registerAppsCommand(program);
        await program.parseAsync(['apps', 'local', 'link', '--dir', dir], { from: 'user' });
    };
    const local = () => readFile(path.join(dir, '.env.app.local'), 'utf8').then(parseEnv);

    beforeEach(async () => {
        vi.resetAllMocks();
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        dir = await mkdtemp(path.join(tmpdir(), 'apps-local-link-'));
        await writeFile(path.join(dir, '.env.app'), 'VITE_APP_NAME=my-app\n');
        mocks.profile = profile({ oauth_server_url: 'https://sts.us1.vertesia.io' });
        mocks.getClient.mockResolvedValue({
            baseUrl: 'https://api.us1.vertesia.io',
            storeUrl: 'https://api.us1.vertesia.io',
            getDecodedJWT: async () => ({ account: { id: 'acc' }, project: { id: 'proj' } }),
            apps,
        });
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
        expect(process.exitCode).toBeUndefined();
    });

    it('reports a refused callback and still writes the rest', async () => {
        apps.update.mockRejectedValue(forbidden);
        apps.getAppInstallationByName.mockResolvedValue({ id: 'install-1' });
        apps.getOAuthClient.mockRejectedValue(Object.assign(new Error('Not found'), { status: 404 }));
        await link();
        const values = await local();
        expect(values.has('VITE_OAUTH_CLIENT_ID')).toBe(false);
        expect(values.get('VITE_VERTESIA_PROJECT_ID')).toBe('proj');
        expect(process.exitCode).toBe(1);
    });
});
