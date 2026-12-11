import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '../profiles/index.js';
import {
    assertExportedAppName,
    authBrokerUrl,
    environmentAnswers,
    exportedOverrides,
    mergeEnv,
    parseEnv,
} from './init.js';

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

describe('assertExportedAppName', () => {
    it('accepts no exported name, or the same one', () => {
        expect(() => assertExportedAppName('my-app', {})).not.toThrow();
        expect(() => assertExportedAppName('my-app', { VITE_APP_NAME: 'my-app' })).not.toThrow();
    });

    it('refuses an empty exported name, which Vite uses as it is', () => {
        expect(() => assertExportedAppName('my-app', { VITE_APP_NAME: '' })).toThrow(/is set in your environment/);
    });

    it('refuses an exported name Vite would open instead', () => {
        expect(() => assertExportedAppName('my-app', { VITE_APP_NAME: 'other-app' })).toThrow(
            /VITE_APP_NAME=other-app is set in your environment/,
        );
    });
});

describe('parseEnv multiline values', () => {
    it('keeps an assignment inside a quoted multiline value out of the settings', () => {
        const values = parseEnv('NOTE="first\nVITE_OAUTH_CLIENT_ID=example\nlast"\nA=1\n');
        expect(values.has('VITE_OAUTH_CLIENT_ID')).toBe(false);
        expect(values.get('A')).toBe('1');
    });
});

describe('exportedOverrides', () => {
    it('lists the exported settings that differ from the wanted ones', () => {
        const wanted = { VITE_OAUTH_CLIENT_ID: 'mine', VITE_VERTESIA_STS_URL: 'https://sts.example', A: 'a' };
        expect(exportedOverrides(wanted, { VITE_OAUTH_CLIENT_ID: 'other', A: 'a' })).toEqual(['VITE_OAUTH_CLIENT_ID']);
        expect(exportedOverrides(wanted, {})).toEqual([]);
    });
});
