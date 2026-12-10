import type { VertesiaClient } from '@vertesia/client';
import type { AppManifest } from '@vertesia/common';
import colors from 'ansi-colors';
import type { Command } from 'commander';
import { getClient } from '../client.js';
import { errorMessage, hasStatus } from '../utils/options.js';
import { findApp } from './commands.js';

/** The callback that lets the app sign people in from a local development server, on any port. */
export const LOCALHOST_CALLBACK = 'https://localhost/';

export const CALLBACKS_HELP = `
An app that signs people in by itself, outside Vertesia, returns them to one of its callback URLs: the
exact URLs registered on the app's OAuth client. "add" and "remove" change only the URLs named and keep
the others; the app's other settings are left as they are.

${LOCALHOST_CALLBACK} lets the app sign people in from a local development server, on any port; with
plain HTTP, use http://localhost/. Register each deployment's callback, such as
https://my-app.vercel.app/app, exactly: wildcards are refused.

Changing callbacks needs the app:manage permission. A server that does not accept the change from the
CLI answers 403 or 404: change the callbacks in the app's settings in Vertesia instead. Removing the
last callback is refused.

"list" prints the callbacks the app's OAuth client accepts and its client ID, the value of
VITE_OAUTH_CLIENT_ID; with only the right to read the app, it prints the callbacks the manifest declares.

Examples:
  vertesia apps callbacks list my-app
  vertesia apps callbacks add my-app ${LOCALHOST_CALLBACK}
  vertesia apps callbacks add my-app https://my-app.vercel.app/app
  vertesia apps callbacks remove my-app https://old.example.com/app`;

/** The callback URLs registered for the app, in the order the record holds them. */
export function appCallbacks(app: Pick<AppManifest, 'oauth_client'>): string[] {
    return [...(app.oauth_client?.redirect_uris ?? [])];
}

/** Refuses a value that is not an absolute http(s) URL, before anything is sent. */
export function checkCallbackUrls(urls: readonly string[]): void {
    const invalid = urls.filter((url) => {
        try {
            const { protocol } = new URL(url);
            return protocol !== 'https:' && protocol !== 'http:';
        } catch {
            return true;
        }
    });
    if (invalid.length) {
        throw new Error(`Not an absolute http(s) URL: ${invalid.join(', ')}. Example: ${LOCALHOST_CALLBACK}`);
    }
}

function refusal(error: unknown, app: AppManifest): Error {
    if (hasStatus(error, 404)) {
        return new Error(
            `This Vertesia server cannot change the callbacks of the app ${app.name} from the CLI yet. ` +
                "Change them in the app's settings in Vertesia.",
        );
    }
    if (hasStatus(error, 403)) {
        return new Error(
            `Could not change the callbacks of the app ${app.name}: ${errorMessage(error)}\n` +
                "Change them in the app's settings in Vertesia, or ask someone who holds app:manage.",
        );
    }
    return error instanceof Error ? error : new Error(errorMessage(error));
}

/** The app's shared OAuth registration, as the server holds it: the callbacks sign-in accepts, and its client ID. */
interface AppRegistration {
    client_id: string;
    redirect_uris: string[];
    /** `disabled` when an administrator turned the client off: nobody can sign in with it. */
    status: string;
}

/**
 * The app's shared OAuth registration. `undefined` until the app has a callback, or when the caller may not read it.
 */
export async function appRegistration(client: VertesiaClient, app: AppManifest): Promise<AppRegistration | undefined> {
    if (!appCallbacks(app).length) return undefined;
    try {
        const registration = await client.apps.getOAuthClient(app.id);
        return {
            client_id: registration.client_id,
            redirect_uris: [...(registration.redirect_uris ?? [])],
            status: registration.status ?? 'active',
        };
    } catch (error: unknown) {
        // 404: no shared client yet; 409: an app imported from another region; 403: the caller may read the app but
        // not manage it.
        if (hasStatus(error, 404) || hasStatus(error, 409) || hasStatus(error, 403)) return undefined;
        throw error;
    }
}

function urlList(urls: readonly string[]): string {
    return urls.map((url) => `  ${url}`).join('\n');
}

function printCallbacks(app: AppManifest, registration?: AppRegistration): void {
    const declared = appCallbacks(app);
    if (registration) {
        console.log(
            `The app ${app.name} signs people in with the callbacks:\n${urlList(registration.redirect_uris)}\n` +
                `Client ID (VITE_OAUTH_CLIENT_ID): ${registration.client_id}`,
        );
        if (registration.status === 'disabled') {
            console.log(
                colors.yellow('This client is disabled: nobody can sign in with it until it is enabled again.'),
            );
        }
        if (JSON.stringify(declared) !== JSON.stringify(registration.redirect_uris)) {
            console.log(`Its manifest declares:\n${urlList(declared)}`);
        }
        return;
    }
    console.log(
        declared.length
            ? `The app ${app.name} declares the callbacks:\n${urlList(declared)}`
            : `The app ${app.name} has no callbacks: it signs nobody in outside Vertesia.`,
    );
}

async function changeCallbacks(
    client: VertesiaClient,
    appIdOrName: string,
    urls: readonly string[],
    change: 'add' | 'remove',
): Promise<void> {
    if (change === 'add') checkCallbackUrls(urls);
    const app = await findApp(client, appIdOrName);
    // The server trims each URL; compare what it will hold.
    const unique = [...new Set(urls.map((url) => url.trim()))];
    // The server changes only the URLs named, and provisions the app's OAuth client when it has none yet, so the
    // request goes out even when the app already lists them.
    let updated: AppManifest;
    try {
        updated = await client.apps.updateCallbacks(app.id, change === 'add' ? { add: unique } : { remove: unique });
    } catch (error: unknown) {
        throw refusal(error, app);
    }
    // Report what the server saved, not what was asked: a URL can be missing from the manifest and still be
    // accepted by the registration, or the reverse.
    const saved = new Set(appCallbacks(updated).map((url) => url.trim()));
    const before = new Set(appCallbacks(app).map((url) => url.trim()));
    const done = unique.filter((url) => (change === 'add' ? saved.has(url) : before.has(url) && !saved.has(url)));
    if (change === 'remove' && done.length < unique.length) {
        const absent = unique.filter((url) => !done.includes(url));
        console.log(`The app ${updated.name} did not list ${absent.join(', ')}.`);
    }
    if (done.length) {
        console.log(
            `${colors.green('✓')} The app ${updated.name} ` +
                `${change === 'add' ? 'has' : 'no longer has'} ${done.join(', ')}.`,
        );
    }
    // The change is saved; a failed registration lookup must not turn it into an error.
    let registration: AppRegistration | undefined;
    try {
        registration = await appRegistration(client, updated);
    } catch {
        registration = undefined;
    }
    if (registration) {
        const accepted = new Set(registration.redirect_uris.map((url) => url.trim()));
        const pending = unique.filter((url) => accepted.has(url) !== (change === 'add'));
        if (pending.length) {
            console.log(
                colors.yellow(
                    `Sign-in ${change === 'add' ? 'does not accept' : 'still accepts'} ${pending.join(', ')}: ` +
                        "the app's OAuth client differs from its manifest. Check the app's settings in Vertesia.",
                ),
            );
        }
    }
    printCallbacks(updated, registration);
}

export function registerAppCallbacksCommands(apps: Command, program: Command): void {
    const callbacks = apps
        .command('callbacks')
        .description('List, add or remove the callback URLs an app signs people in with, such as https://localhost/')
        .addHelpText('after', CALLBACKS_HELP);
    callbacks
        .command('list <app>')
        .description("List the app's callback URLs and its client ID. <app> is the app's name or id")
        .option('--json', 'Print the app name, its declared callbacks, the registered ones and its client ID as JSON')
        .action(async (app: string, options: { json?: boolean }) => {
            const client = await getClient(program);
            const record = await findApp(client, app);
            const registration = await appRegistration(client, record);
            if (options.json) {
                console.log(
                    JSON.stringify({
                        app: record.name,
                        callbacks: appCallbacks(record),
                        registered_callbacks: registration?.redirect_uris ?? null,
                        client_id: registration?.client_id ?? null,
                        client_status: registration?.status ?? null,
                    }),
                );
                return;
            }
            printCallbacks(record, registration);
        });
    callbacks
        .command('add <app> <url...>')
        .description('Add one or more callback URLs to the app, keeping the ones it has. Needs app:manage')
        .action(async (app: string, urls: string[]) => changeCallbacks(await getClient(program), app, urls, 'add'));
    callbacks
        .command('remove <app> <url...>')
        .description('Remove one or more callback URLs from the app, keeping the others. Needs app:manage')
        .action(async (app: string, urls: string[]) => changeCallbacks(await getClient(program), app, urls, 'remove'));
}
