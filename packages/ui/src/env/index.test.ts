import { afterEach, describe, expect, it, vi } from 'vitest';
import { type EnvProps, getRuntimeAppVersionSelector, VertesiaEnvironment, type VertesiaRuntimeConfig } from './index';

const baseProps: EnvProps = {
    name: 'test-app',
    version: '1.0.0',
    isLocalDev: false,
    isDocker: false,
    type: 'production',
    endpoints: {
        studio: 'https://api.us1.vertesia.io',
        zeno: 'https://api.us1.vertesia.io',
        sts: 'https://sts.us1.vertesia.io',
    },
};

describe('VertesiaEnvironment runtime configuration', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('uses complete gateway-injected Firebase configuration as an initialization fallback', () => {
        const firebase = {
            apiKey: 'firebase-key',
            authDomain: 'apps.us1.vertesia.io',
            projectId: 'dengenlabs',
            appId: 'firebase-app-id',
        };
        vi.stubGlobal('window', {
            __VERTESIA_RUNTIME_CONFIG__: { authMode: 'firebase', firebase },
        });

        const env = new VertesiaEnvironment().init(baseProps);

        expect(env.firebase).toEqual(firebase);
        expect(window.AUTH_MODE).toBe('firebase');
    });

    it('preserves explicit app configuration and auth mode', () => {
        const explicitFirebase = {
            apiKey: 'explicit-key',
            authDomain: 'explicit.example.com',
            projectId: 'explicit-project',
            appId: 'explicit-app-id',
        };
        vi.stubGlobal('window', {
            AUTH_MODE: 'central',
            __VERTESIA_RUNTIME_CONFIG__: {
                authMode: 'firebase',
                firebase: {
                    apiKey: 'runtime-key',
                    authDomain: 'apps.us1.vertesia.io',
                    projectId: 'dengenlabs',
                    appId: 'runtime-app-id',
                },
            },
        });

        const env = new VertesiaEnvironment().init({ ...baseProps, firebase: explicitFirebase });

        expect(env.firebase).toEqual(explicitFirebase);
        expect(window.AUTH_MODE).toBe('central');
    });

    it('ignores incomplete injected Firebase configuration', () => {
        vi.stubGlobal('window', {
            __VERTESIA_RUNTIME_CONFIG__: {
                authMode: 'firebase',
                firebase: {
                    apiKey: 'firebase-key',
                    authDomain: 'apps.us1.vertesia.io',
                    projectId: 'dengenlabs',
                    appId: '',
                },
            } satisfies VertesiaRuntimeConfig,
        });

        const env = new VertesiaEnvironment().init(baseProps);

        expect(env.firebase).toBeUndefined();
        expect(window.AUTH_MODE).toBeUndefined();
    });

    it.each([true, false])(
        'reads projectPicker=%s from a Firebase page served without the client settings',
        (served) => {
            // The client settings are compiled into the bundle of such a host, so its page only names the mode.
            const firebase = { apiKey: 'bundled-key', authDomain: 'cloud.example.com', projectId: 'p', appId: 'a' };
            vi.stubGlobal('window', {
                AUTH_MODE: 'firebase',
                __VERTESIA_RUNTIME_CONFIG__: { authMode: 'firebase', projectPicker: served },
            });

            const env = new VertesiaEnvironment().init({ ...baseProps, firebase, projectPicker: !served });

            expect(env.projectPicker).toBe(served);
            expect(env.firebase).toEqual(firebase);
        },
    );

    it('keeps the project picker of the application when the page does not say', () => {
        vi.stubGlobal('window', { __VERTESIA_RUNTIME_CONFIG__: { authMode: 'central' } });

        expect(new VertesiaEnvironment().init({ ...baseProps, projectPicker: true }).projectPicker).toBe(true);
        expect(new VertesiaEnvironment().init(baseProps).projectPicker).toBe(false);
    });

    it('signs in on the page through the injected OIDC provider', () => {
        const oidc = { issuer: 'https://login.example.gov/tenant/v2.0', clientId: 'apps-client', label: 'Agency SSO' };
        vi.stubGlobal('window', { __VERTESIA_RUNTIME_CONFIG__: { authMode: 'oidc', oidc } });

        const env = new VertesiaEnvironment().init(baseProps);

        expect(env.oidc).toEqual(oidc);
        expect(env.firebase).toBeUndefined();
        expect(window.AUTH_MODE).toBe('oidc');
    });

    it('ignores injected OIDC configuration without an issuer and client', () => {
        vi.stubGlobal('window', {
            __VERTESIA_RUNTIME_CONFIG__: {
                authMode: 'oidc',
                oidc: { issuer: 'https://login.example.gov', clientId: '' },
            },
        });

        const env = new VertesiaEnvironment().init(baseProps);

        expect(env.oidc).toBeUndefined();
        expect(window.AUTH_MODE).toBeUndefined();
    });

    it('uses the gateway broker ahead of an app build endpoint', () => {
        vi.stubGlobal('window', {
            __VERTESIA_RUNTIME_CONFIG__: { authMode: 'central', authUrl: 'https://auth.dev1.vertesia.io/' },
        });
        const env = new VertesiaEnvironment().init({
            ...baseProps,
            endpoints: { ...baseProps.endpoints, auth: 'https://internal-auth.vertesia.app/' },
        });
        expect(env.endpoints.auth).toBe('https://auth.dev1.vertesia.io/');
        expect(window.AUTH_MODE).toBe('central');
    });

    it('preserves the app broker with an older central runtime contract', () => {
        vi.stubGlobal('window', { __VERTESIA_RUNTIME_CONFIG__: { authMode: 'central' } });
        const env = new VertesiaEnvironment().init({
            ...baseProps,
            endpoints: { ...baseProps.endpoints, auth: 'https://auth.dev1.vertesia.io/' },
        });
        expect(env.endpoints.auth).toBe('https://auth.dev1.vertesia.io/');
    });

    it('accepts injected Central Auth mode without Firebase configuration', () => {
        vi.stubGlobal('window', {
            __VERTESIA_RUNTIME_CONFIG__: { authMode: 'central' },
        });

        const env = new VertesiaEnvironment().init(baseProps);

        expect(env.firebase).toBeUndefined();
        expect(window.AUTH_MODE).toBe('central');
    });

    it('returns the gateway-injected app version launch selector', () => {
        const appVersionSelector = `vlaunch:${'A'.repeat(43)}`;
        vi.stubGlobal('window', {
            __VERTESIA_RUNTIME_CONFIG__: { authMode: 'central', appVersionSelector },
        });

        expect(getRuntimeAppVersionSelector()).toBe(appVersionSelector);
    });
});

describe('VertesiaEnvironment build configuration', () => {
    const buildEnv = {
        VITE_FIREBASE_API_KEY: 'build-key',
        VITE_FIREBASE_AUTH_DOMAIN: 'project.firebaseapp.com',
        VITE_FIREBASE_PROJECT_ID: 'project',
        VITE_FIREBASE_APP_ID: 'build-app',
    };

    afterEach(() => vi.unstubAllGlobals());

    it('enables Firebase only with an explicit mode and complete build settings', () => {
        vi.stubGlobal('window', {});
        const env = new VertesiaEnvironment().init(baseProps, { ...buildEnv, VITE_AUTH_MODE: 'firebase' });
        expect(env.firebase?.apiKey).toBe('build-key');
        expect(env.firebase?.authDomain).toBe('project.firebaseapp.com');
        expect(window.AUTH_MODE).toBe('firebase');
    });

    it.each([buildEnv, { VITE_FIREBASE_API_KEY: 'unused-key' }])(
        'retains central auth when Firebase values exist without an explicit mode',
        (settings) => {
            vi.stubGlobal('window', {});
            const env = new VertesiaEnvironment().init(baseProps, settings);
            expect(env.firebase).toBeUndefined();
            expect(window.AUTH_MODE).toBeUndefined();
        },
    );

    it('allows explicit central mode even with Firebase build settings', () => {
        vi.stubGlobal('window', {});
        const env = new VertesiaEnvironment().init(baseProps, { ...buildEnv, VITE_AUTH_MODE: 'central' });
        expect(env.firebase).toBeUndefined();
        expect(window.AUTH_MODE).toBe('central');
    });

    it('rejects incomplete settings when Firebase is selected', () => {
        vi.stubGlobal('window', {});
        expect(() =>
            new VertesiaEnvironment().init(baseProps, {
                VITE_AUTH_MODE: 'firebase',
                VITE_FIREBASE_API_KEY: 'key',
            }),
        ).toThrow('VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID');
    });

    it('rejects an unknown mode', () => {
        vi.stubGlobal('window', {});
        expect(() => new VertesiaEnvironment().init(baseProps, { VITE_AUTH_MODE: 'typo' })).toThrow(
            'VITE_AUTH_MODE must be firebase, central or federated',
        );
    });

    it('leaves federated mode to the app, without Firebase or a runtime auth mode', () => {
        vi.stubGlobal('window', {});
        const env = new VertesiaEnvironment().init(baseProps, { ...buildEnv, VITE_AUTH_MODE: 'federated' });
        expect(env.firebase).toBeUndefined();
        expect(window.AUTH_MODE).toBeUndefined();
    });

    it('preserves gateway Firebase configuration ahead of conflicting build settings', () => {
        const firebase = {
            apiKey: 'runtime-key',
            authDomain: 'gateway.example.com',
            projectId: 'runtime',
            appId: 'runtime-app',
        };
        vi.stubGlobal('window', { __VERTESIA_RUNTIME_CONFIG__: { authMode: 'firebase', firebase } });
        const env = new VertesiaEnvironment().init(baseProps, { VITE_AUTH_MODE: 'central' });
        expect(env.firebase).toEqual(firebase);
        expect(window.AUTH_MODE).toBe('firebase');
    });

    it('preserves gateway central mode ahead of Firebase build settings', () => {
        vi.stubGlobal('window', { __VERTESIA_RUNTIME_CONFIG__: { authMode: 'central' } });
        const env = new VertesiaEnvironment().init(baseProps, buildEnv);
        expect(env.firebase).toBeUndefined();
        expect(window.AUTH_MODE).toBe('central');
    });

    it('leaves the existing central default unchanged without settings', () => {
        vi.stubGlobal('window', {});
        const env = new VertesiaEnvironment().init(baseProps, {});
        expect(env.firebase).toBeUndefined();
        expect(window.AUTH_MODE).toBeUndefined();
    });
});

describe('build-time default workspace', () => {
    it('reads and trims Vertesia IDs independently of the Firebase project', () => {
        const env = new VertesiaEnvironment().init(baseProps, {
            VITE_VERTESIA_ACCOUNT_ID: ' account-1 ',
            VITE_VERTESIA_PROJECT_ID: ' project-1 ',
        });
        expect(env.defaultAuthSelection).toEqual({ accountId: 'account-1', projectId: 'project-1' });
    });
    it('ignores blank settings and preserves an explicit selection as a whole pair', () => {
        expect(
            new VertesiaEnvironment().init(baseProps, { VITE_VERTESIA_ACCOUNT_ID: ' ' }).defaultAuthSelection,
        ).toBeUndefined();
        const env = new VertesiaEnvironment().init(
            { ...baseProps, defaultAuthSelection: { accountId: 'explicit' } },
            { VITE_VERTESIA_ACCOUNT_ID: 'build', VITE_VERTESIA_PROJECT_ID: 'other-project' },
        );
        expect(env.defaultAuthSelection).toEqual({ accountId: 'explicit' });
    });
});

describe('fixed Firebase tenant', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('combines an app tenant with gateway credentials', () => {
        vi.stubGlobal('window', {
            __VERTESIA_RUNTIME_CONFIG__: {
                authMode: 'firebase',
                firebase: {
                    apiKey: 'gateway',
                    authDomain: 'app.example.com',
                    projectId: 'project',
                    appId: 'app',
                },
            },
        });
        const env = new VertesiaEnvironment().init(baseProps, { VITE_FIREBASE_TENANT_ID: ' example-tenant ' });
        expect(env.firebase?.tenantId).toBe('example-tenant');
        expect(env.firebase?.apiKey).toBe('gateway');
    });

    it('does not enable Firebase just because a tenant is supplied', () => {
        vi.stubGlobal('window', {});
        const env = new VertesiaEnvironment().init(baseProps, { VITE_FIREBASE_TENANT_ID: 'tenant' });
        expect(env.firebase).toBeUndefined();
    });
});

afterEach(() => vi.unstubAllGlobals());

it('uses injected branch OAuth identity and API endpoints over build-time preview settings', () => {
    const origin = 'https://app-gateway-dev-auth-test.api.dev1.vertesia.io';
    const oauth = {
        clientId: `${origin}/tenants/05948c_98b1eb/apps/test-app/.well-known/oauth-client/vertesia-app`,
        redirectUri: `${origin}/tenants/05948c_98b1eb/apps/test-app/app/`,
    };
    const endpoints = {
        studio: 'https://studio-server-dev-auth-test.api.dev1.vertesia.io',
        zeno: 'https://zeno-server-dev-auth-test.api.dev1.vertesia.io',
        sts: 'https://token-server-dev-auth-test.api.dev1.vertesia.io',
    };
    vi.stubGlobal('window', { __VERTESIA_RUNTIME_CONFIG__: { authMode: 'central', oauth, endpoints } });
    const env = new VertesiaEnvironment().init(baseProps);
    expect(env.oauth).toEqual(oauth);
    expect(env.endpoints).toMatchObject(endpoints);
    expect(window.AUTH_MODE).toBe('central');
    expect(env.firebase).toBeUndefined();
});
