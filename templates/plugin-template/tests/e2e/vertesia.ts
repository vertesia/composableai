import { type BrowserContext, test as base, expect } from '@playwright/test';
import type { VertesiaClient } from '@vertesia/client';
import { createVertesiaClient } from '../../scripts/vertesia-client.ts';

type VertesiaFixtures = {
    vertesiaAuth: undefined;
    /** Version-aware root client for candidate-only Store and runtime checks. */
    vertesiaClient: VertesiaClient;
};

function acceptsVertesiaAuth(value: string): boolean {
    try {
        const host = new URL(value).hostname.toLowerCase();
        return (
            host === 'localhost' ||
            host === '127.0.0.1' ||
            host === '::1' ||
            host === 'vertesia.io' ||
            host.endsWith('.vertesia.io')
        );
    } catch {
        return false;
    }
}

/**
 * The origins of the Vertesia endpoints this run is configured with (the studio, store and token servers), resolved
 * the way the app's scripts resolve them, so only a refusal from Vertesia is reported as one.
 */
async function vertesiaOrigins(): Promise<ReadonlySet<string>> {
    const client = await createVertesiaClient();
    const origins = new Set<string>();
    for (const url of [client.baseUrl, client.storeUrl, client.tokenServerUrl]) {
        try {
            origins.add(new URL(url).origin);
        } catch {
            // An endpoint the client was not given is not one a refusal can come from.
        }
    }
    return origins;
}

/**
 * The platform signs these tests in as a user of the app: VERTESIA_TOKEN is that user's session, with only
 * the app's permissions, and VERTESIA_APP_ORIGIN is the origin of the page under test. The token is given
 * only to documents of that origin and sent only with requests to it (the host that serves the page). The
 * app's own requests to Vertesia are left as they are, so they carry the token exactly as they do for the
 * people who open the app. Each request Vertesia refuses is printed with what it said, so a failing test
 * shows which permission the app lacked.
 */
async function signInToAppOrigin(context: BrowserContext, token: string, appUrl: string): Promise<void> {
    // Compared with page and request origins, so a trailing slash or a path must not stop the sign-in.
    const appOrigin = new URL(appUrl).origin;
    const vertesia = await vertesiaOrigins();
    await context.addInitScript(
        ({ value, origin }) => {
            if (window.location.origin !== origin) return;
            Object.defineProperty(window, '__VERTESIA_AUTH_TOKEN__', {
                value,
                configurable: false,
                enumerable: false,
                writable: false,
            });
        },
        { value: token, origin: appOrigin },
    );
    await context.route(
        (url) => url.origin === appOrigin,
        async (route) => {
            await route.continue({ headers: { ...route.request().headers(), authorization: `Bearer ${token}` } });
        },
    );
    context.on('response', (response) => {
        if (response.status() !== 401 && response.status() !== 403) return;
        const url = new URL(response.url());
        if (!vertesia.has(url.origin)) return;
        response.text().then(
            (body) => {
                const said = body.replace(/\s+/g, ' ').slice(0, 300).split(token).join('[redacted]');
                console.log(
                    `Vertesia refused ${response.request().method()} ${url.origin}${url.pathname}: ` +
                        `HTTP ${response.status()} ${said}`,
                );
            },
            () => undefined,
        );
    });
}

/**
 * Generated-app Playwright tests import `test` and `expect` from this module. When the workflow
 * supplies VERTESIA_TOKEN, the fixture installs it before navigation; without VERTESIA_APP_ORIGIN it
 * attaches it only to localhost/Vertesia requests. This survives reloads without depending on Central
 * Auth redirects.
 */
export const test = base.extend<VertesiaFixtures>({
    vertesiaAuth: [
        async ({ context }, use) => {
            const token = process.env.VERTESIA_TOKEN;
            const appOrigin = process.env.VERTESIA_APP_ORIGIN;
            if (token && appOrigin) {
                await signInToAppOrigin(context, token, appOrigin);
            } else if (token) {
                await context.addInitScript((value) => {
                    Object.defineProperty(window, '__VERTESIA_AUTH_TOKEN__', {
                        value,
                        configurable: false,
                        enumerable: false,
                        writable: false,
                    });
                }, token);
                await context.route('**/*', async (route) => {
                    const headers = { ...route.request().headers() };
                    if (acceptsVertesiaAuth(route.request().url())) headers.authorization = `Bearer ${token}`;
                    else delete headers.authorization;
                    await route.continue({ headers });
                });
            }
            await use(undefined);
        },
        { auto: true },
    ],
    vertesiaClient: async ({ playwright: _playwright }, use) => {
        // Shared with the app's Node-side seed/exercise scripts so both authenticate and pin the
        // app version exactly one way. See scripts/vertesia-client.ts.
        const client = await createVertesiaClient({
            appVersion: process.env.PLAYWRIGHT_APP_VERSION ?? process.env.VITE_APP_VERSION,
        });
        await use(client);
    },
});

export { expect };
