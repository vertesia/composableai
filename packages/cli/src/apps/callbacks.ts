import type { VertesiaClient } from '@vertesia/client';
import type { AppManifest } from '@vertesia/common';
import colors from 'ansi-colors';
import type { Command } from 'commander';
import { getClient } from '../client.js';
import { errorMessage, hasStatus } from '../utils/options.js';
import { findApp } from './commands.js';
import { appManifestUpdate } from './permissions.js';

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
CLI answers 403: change the callbacks in the app's settings in Vertesia instead.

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
    if (hasStatus(error, 409)) {
        return new Error(
            `The app ${app.name} was changed while its callbacks were being updated. Run the command again.`,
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
        if (hasStatus(error, 404) || hasStatus(error, 409)) return undefined;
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
    const callbacks = appCallbacks(app);
    const present = new Set(callbacks);
    const changed = [...new Set(urls)].filter((url) => (change === 'add' ? !present.has(url) : present.has(url)));
    if (!changed.length) {
        console.log(
            change === 'add'
                ? `The app ${app.name} already has ${urls.join(', ')}. Nothing changed.`
                : `The app ${app.name} does not have ${urls.join(', ')}. Nothing changed.`,
        );
        return;
    }
    const next = change === 'add' ? [...callbacks, ...changed] : callbacks.filter((url) => !changed.includes(url));
    if (!next.length) {
        throw new Error(
            `Removing ${changed.join(', ')} would leave the app ${app.name} with no callback. Add another first, ` +
                "or turn off its standalone sign-in in the app's settings in Vertesia.",
        );
    }
    let updated: AppManifest;
    try {
        updated = await client.apps.update(
            app.id,
            appManifestUpdate(app, { oauth_client: { ...app.oauth_client, redirect_uris: next } }),
        );
    } catch (error: unknown) {
        throw refusal(error, app);
    }
    console.log(
        `${colors.green('✓')} ${change === 'add' ? 'Added' : 'Removed'} ${changed.join(', ')} ` +
            `${change === 'add' ? 'to' : 'from'} the app ${updated.name}.`,
    );
    printCallbacks(updated, await appClientId(client, updated));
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
