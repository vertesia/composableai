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

"list" also prints the app's client ID, the value of VITE_OAUTH_CLIENT_ID.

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

/**
 * The client ID of the app's OAuth client, which `VITE_OAUTH_CLIENT_ID` takes. `undefined` until the app has a
 * callback, or when the server does not say.
 */
export async function appClientId(client: VertesiaClient, app: AppManifest): Promise<string | undefined> {
    if (!appCallbacks(app).length) return undefined;
    try {
        return (await client.apps.getOAuthClient(app.id)).client_id;
    } catch (error: unknown) {
        // 404: no shared client yet; 409: an app imported from another region; 403: the caller may read the app but
        // not manage it.
        if (hasStatus(error, 404) || hasStatus(error, 409) || hasStatus(error, 403)) return undefined;
        throw error;
    }
}

function printCallbacks(app: AppManifest, clientId?: string): void {
    const callbacks = appCallbacks(app);
    console.log(
        callbacks.length
            ? `The app ${app.name} signs people in with the callbacks:\n${callbacks.map((url) => `  ${url}`).join('\n')}`
            : `The app ${app.name} has no callbacks: it signs nobody in outside Vertesia.`,
    );
    if (clientId) console.log(`Client ID (VITE_OAUTH_CLIENT_ID): ${clientId}`);
}

async function changeCallbacks(
    client: VertesiaClient,
    appIdOrName: string,
    urls: readonly string[],
    change: 'add' | 'remove',
): Promise<void> {
    if (change === 'add') checkCallbackUrls(urls);
    const app = await findApp(client, appIdOrName);
    const unique = [...new Set(urls)];
    // The server changes only the URLs named, and provisions the app's OAuth client when it has none yet, so the
    // request goes out even when the app already lists them.
    let updated: AppManifest;
    try {
        updated = await client.apps.updateCallbacks(app.id, change === 'add' ? { add: unique } : { remove: unique });
    } catch (error: unknown) {
        throw refusal(error, app);
    }
    console.log(
        `${colors.green('✓')} The app ${updated.name} ` +
            `${change === 'add' ? 'has' : 'no longer has'} ${unique.join(', ')}.`,
    );
    // The change is saved; a failed client ID lookup must not turn it into an error.
    let clientId: string | undefined;
    try {
        clientId = await appClientId(client, updated);
    } catch {
        clientId = undefined;
    }
    printCallbacks(updated, clientId);
}

export function registerAppCallbacksCommands(apps: Command, program: Command): void {
    const callbacks = apps
        .command('callbacks')
        .description('List, add or remove the callback URLs an app signs people in with, such as https://localhost/')
        .addHelpText('after', CALLBACKS_HELP);
    callbacks
        .command('list <app>')
        .description("List the app's callback URLs and its client ID. <app> is the app's name or id")
        .option('--json', 'Print the app name, its callbacks and its client ID as JSON')
        .action(async (app: string, options: { json?: boolean }) => {
            const client = await getClient(program);
            const record = await findApp(client, app);
            const clientId = await appClientId(client, record);
            if (options.json) {
                console.log(
                    JSON.stringify({ app: record.name, callbacks: appCallbacks(record), client_id: clientId ?? null }),
                );
                return;
            }
            printCallbacks(record, clientId);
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
