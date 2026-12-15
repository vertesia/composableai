// The page side of federated sign-in (src/ui/federation.ts): when the provider's sign-in starts.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const entry = new URL('../../src/ui/federation.ts', import.meta.url);
const bundled = await build({
    entryPoints: [entry.pathname],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    logLevel: 'silent',
    // Each test sets the build environment the page reads.
    define: { 'import.meta.env': 'globalThis.__federationTestEnv' },
});
const scratch = await mkdtemp(path.join(tmpdir(), 'federation-page-test-'));
after(() => rm(scratch, { recursive: true, force: true }));
const bundlePath = path.join(scratch, 'federation.mjs');
await writeFile(bundlePath, bundled.outputFiles[0].text);
const { createFederationConfig } = await import(pathToFileURL(bundlePath).href);

const STS = 'https://sts.example.com';
const assigned = [];
globalThis.window = {
    location: { pathname: '/app/', search: '?tab=1', assign: (url) => assigned.push(url) },
};

function configure(env) {
    globalThis.__federationTestEnv = {
        VITE_OIDC_FEDERATION_CONNECTION_ID: '0123456789abcdef01234567',
        VITE_VERTESIA_PROJECT_ID: '0123456789abcdef76543210',
        ...env,
    };
    assigned.length = 0;
    return createFederationConfig(STS);
}

const LOGIN = `/api/auth/federation/login?return_to=${encodeURIComponent('/app/?tab=1')}`;
const sessionEnded = new Error('The session ended');

test('auto, the default: the sign-in starts as soon as the session ends', () => {
    const config = configure({});
    // A redirect never settles: the page is leaving.
    void config.signIn(sessionEnded);
    assert.deepEqual(assigned, [LOGIN]);
});

test('click: only the sign-in button starts the sign-in', () => {
    const config = configure({ VITE_FEDERATION_SIGN_IN: 'click' });
    assert.equal(config.signIn(sessionEnded), undefined, 'the automatic start resolves without leaving');
    assert.deepEqual(assigned, []);
    void config.signIn();
    assert.deepEqual(assigned, [LOGIN], 'the button leaves for the provider');
});

test('click with the browser exchange: the button calls the provider SDK', () => {
    const config = configure({ VITE_FEDERATION_SIGN_IN: 'click', VITE_FEDERATION_EXCHANGE: 'browser' });
    assert.equal(config.signIn(sessionEnded), undefined);
    // The template's federation-provider.ts has no SDK yet: its sign-in says so.
    assert.throws(() => config.signIn(), /implement signInWithProvider/);
});

test('any other value is refused', () => {
    assert.throws(
        () => configure({ VITE_FEDERATION_SIGN_IN: 'manual' }),
        /VITE_FEDERATION_SIGN_IN must be auto or click/,
    );
});
