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
the others the manifest lists; the rest of the manifest is sent back as it was read, as the app's settings
in Vertesia do, and the app's OAuth client then registers the manifest's callbacks. An added URL is saved as
a browser writes it, without a default port.

${LOCALHOST_CALLBACK} lets the app sign people in from a local development server, on any port; with
plain HTTP, use http://localhost/. Register each deployment's callback, such as
https://my-app.vercel.app/app, exactly: wildcards are refused.

Changing callbacks needs the app:manage permission. A server that does not accept the change from the
CLI answers 403: change the callbacks in the app's settings in Vertesia instead. Removing the last
callback is refused.

"list" prints the callbacks the app's OAuth client registers and its client ID, the value of
VITE_OAUTH_CLIENT_ID; with only the right to read the app, it prints the callbacks the manifest declares.

Examples:
  vertesia apps callbacks list my-app
  vertesia apps callbacks add my-app ${LOCALHOST_CALLBACK}
  vertesia apps callbacks add my-app https://my-app.vercel.app/app
  vertesia apps callbacks remove my-app https://old.example.com/app`;

/** The callback URLs the app's manifest declares, in the order the record holds them. */
export function appCallbacks(app: Pick<AppManifest, 'oauth_client'>): string[] {
    // Trimmed, without blanks or duplicates, as the server saves them; a legacy manifest may hold either.
    return [...new Set((app.oauth_client?.redirect_uris ?? []).map((url) => url.trim()).filter(Boolean))];
}

/** The URL as a browser writes it, or the value itself when it is not a URL. */
function canonicalUrl(url: string): string {
    try {
        return new URL(url).href;
    } catch {
        return url;
    }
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
        throw new Error(`Not an absolute http(s) URL: ${printableList(invalid)}. Example: ${LOCALHOST_CALLBACK}`);
    }
}

function refusal(error: unknown, app: AppManifest): Error {
    if (hasStatus(error, 409)) {
        return new Error(
            `Could not change the callbacks of the app ${printable(app.name)}: ${printableLines(errorMessage(error))}\n` +
                'If the app was edited while the command ran, run it again.',
        );
    }
    if (hasStatus(error, 403)) {
        return new Error(
            `Could not change the callbacks of the app ${printable(app.name)}: ${printableLines(errorMessage(error))}\n` +
                "Change them in the app's settings in Vertesia, or ask someone who holds app:manage and the " +
                'permissions the app declares (oauth_scopes).',
        );
    }
    return new Error(
        `Could not change the callbacks of the app ${printable(app.name)}: ${printableLines(errorMessage(error))}`,
        { cause: error },
    );
}

/** The app's shared OAuth registration, as the server holds it: the callbacks sign-in accepts, and its client ID. */
interface AppRegistration {
    client_id: string;
    redirect_uris: string[];
    /** `disabled` when an administrator turned the client off: nobody can sign in with it. Null when unknown. */
    status: string | null;
}

/**
 * The app's shared OAuth registration, read whatever the manifest declares: turning standalone sign-in off can leave
 * one behind. `undefined` when there is none, or when the caller may not read it.
 */
export async function appRegistration(client: VertesiaClient, app: AppManifest): Promise<AppRegistration | undefined> {
    try {
        const registration = await client.apps.getOAuthClient(app.id);
        return {
            client_id: registration.client_id,
            redirect_uris: [...(registration.redirect_uris ?? [])],
            status: registration.status ?? null,
        };
    } catch (error: unknown) {
        // 404: no shared client yet; 409: an app imported from another region; 403: the caller may read the app but
        // not manage it.
        if (hasStatus(error, 404) || hasStatus(error, 409) || hasStatus(error, 403)) return undefined;
        throw error;
    }
}

/** The value with its control characters escaped, so a stored URL cannot drive the terminal. */
function printable(value: string): string {
    return [...value]
        .map((char) => {
            const code = char.charCodeAt(0);
            return code < 0x20 || (code >= 0x7f && code < 0xa0) ? `\\u${code.toString(16).padStart(4, '0')}` : char;
        })
        .join('');
}

/**
 * JSON with the C1 control characters escaped as well: JSON.stringify escapes only those below U+0020, and a terminal
 * reading the output would act on the others. A JSON parser reads the escapes back as the original characters.
 */
function printableJson(value: unknown): string {
    return JSON.stringify(value).replace(
        /[\u007f-\u009f]/g,
        (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );
}

/** Server text with its control characters escaped, keeping its line breaks. */
function printableLines(value: string): string {
    return value.split('\n').map(printable).join('\n');
}

function printableList(urls: readonly string[]): string {
    return urls.map(printable).join(', ');
}

function urlList(urls: readonly string[]): string {
    return urls.map((url) => `  ${printable(url)}`).join('\n');
}

function printCallbacks(app: AppManifest, registration?: AppRegistration): void {
    const declared = appCallbacks(app);
    if (registration) {
        console.log(
            `The OAuth client of the app ${printable(app.name)} registers the callbacks:\n${urlList(registration.redirect_uris)}\n` +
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
    } else {
        console.log(
            declared.length
                ? `The app ${printable(app.name)} declares the callbacks:\n${urlList(declared)}`
                : `The app ${printable(app.name)} declares no callbacks.`,
        );
    }
    if (!app.oauth_client) {
        // The token service refuses the client of an app whose manifest has no OAuth client, whatever its status, and
        // whichever client ID the caller found: the shared one or an installation's.
        console.log(
            colors.yellow(
                'Standalone sign-in is off for this app: nobody can sign in with its client until it is allowed ' +
                    'again, in the app\'s settings in Vertesia or with "vertesia apps callbacks add".',
            ),
        );
    }
}

async function changeCallbacks(
    client: VertesiaClient,
    appIdOrName: string,
    urls: readonly string[],
    change: 'add' | 'remove',
): Promise<void> {
    if (change === 'add') checkCallbackUrls(urls);
    const app = await findApp(client, appIdOrName);
    // An added URL is saved as the browser serializes it (no default port, a path), because the token service
    // compares a non-loopback callback exactly. A removed one matches as written or in that form.
    const unique = [...new Set(urls.map((url) => (change === 'add' ? new URL(url.trim()).href : url.trim())))];
    const current = appCallbacks(app);
    // The exact entry when the app lists it, else its browser form: a legacy list can hold both spellings, which the
    // token service treats as different callbacks.
    const removed = new Set(unique.map((url) => (current.includes(url) ? url : canonicalUrl(url))));
    const missing =
        change === 'remove' ? unique.filter((url) => !current.some((c) => c === url || c === canonicalUrl(url))) : [];
    if (missing.length) {
        throw new Error(
            `The app ${printable(app.name)} does not list ${printableList(missing)}. Run "vertesia apps callbacks list ${app.id}".`,
        );
    }
    const callbacks =
        change === 'add' ? [...new Set([...current, ...unique])] : current.filter((url) => !removed.has(url));
    if (!callbacks.length) {
        throw new Error(
            `The app ${printable(app.name)} keeps at least one callback. Add the new one before removing ${printableList(unique)}.`,
        );
    }
    // The whole manifest goes back as it was read, with its revision, as the app's settings in Vertesia send it. The
    // request goes out even when nothing changes, so the server provisions the app's OAuth client if it has none yet.
    let updated: AppManifest;
    try {
        updated = await client.apps.update(
            app.id,
            appManifestUpdate(app, { oauth_client: { ...app.oauth_client, redirect_uris: callbacks } }),
        );
    } catch (error: unknown) {
        throw refusal(error, app);
    }
    // What the app's OAuth client registers is printed below as it is, without drawing conclusions about what
    // sign-in accepts.
    console.log(
        `${colors.green('✓')} The app ${printable(updated.name)} ${change === 'add' ? 'lists' : 'no longer lists'} ` +
            `${printableList(unique)}.`,
    );
    // The change is saved; a failed registration lookup must not turn it into an error.
    let registration: AppRegistration | undefined;
    try {
        registration = await appRegistration(client, updated);
    } catch {
        registration = undefined;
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
        .option(
            '--json',
            'Print the app name, its declared callbacks, the registered ones, its client ID and whether standalone sign-in is on as JSON',
        )
        .action(async (app: string, options: { json?: boolean }) => {
            const client = await getClient(program);
            const record = await findApp(client, app);
            const registration = await appRegistration(client, record);
            if (options.json) {
                console.log(
                    printableJson({
                        app: record.name,
                        callbacks: appCallbacks(record),
                        registered_callbacks: registration?.redirect_uris ?? null,
                        client_id: registration?.client_id ?? null,
                        client_status: registration?.status ?? null,
                        standalone_sign_in: !!record.oauth_client,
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
