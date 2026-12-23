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
the others, listed by the manifest or by the client alone; the rest of the manifest is sent back as it was
read, as the app's settings in Vertesia do, and the app's OAuth client then registers the manifest's
callbacks. "remove" takes only a URL the manifest lists; one the client alone registers joins the manifest with
the next change. When sign-in was turned off, the client's old callbacks are not brought back, and an App
Builder app that declares nothing yet is saved with a UI, which sign-in needs. An added URL is saved as a browser writes it, without a default port.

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
        throw fail(text`Not an absolute http(s) URL: ${joined(invalid)}. Example: ${LOCALHOST_CALLBACK}`);
    }
}

function refusal(error: unknown, app: AppManifest): Error {
    const refused = text`Could not change the callbacks of the app ${app.name}: ${serverText(errorMessage(error))}`;
    if (hasStatus(error, 403) && /App Builder development project/.test(errorMessage(error))) {
        return fail(text`${refused}\nUse a profile for the project the app is developed in.`);
    }
    if (hasStatus(error, 409)) {
        return fail(text`${refused}\nIf the app was edited while the command ran, run it again.`);
    }
    if (hasStatus(error, 403)) {
        return fail(
            text`${refused}\nChange them in the app's settings in Vertesia, or ask someone who holds app:manage and the permissions the app declares (oauth_scopes).`,
        );
    }
    return fail(refused, error);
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
 * one behind. `null` when there is none yet, `undefined` when the caller may not read it.
 */
export async function appRegistration(
    client: VertesiaClient,
    app: AppManifest,
): Promise<AppRegistration | null | undefined> {
    try {
        const registration = await client.apps.getOAuthClient(app.id);
        return {
            client_id: registration.client_id,
            redirect_uris: [...(registration.redirect_uris ?? [])],
            status: registration.status ?? null,
        };
    } catch (error: unknown) {
        if (hasStatus(error, 404)) return null;
        // 409: an app imported from another region; 403: the caller may read the app but not manage it.
        if (hasStatus(error, 409) || hasStatus(error, 403)) return undefined;
        throw error;
    }
}

/**
 * The callbacks sign-in accepts now: the manifest's and the ones only the OAuth client registers, because saving the
 * manifest replaces the client's list and would end sign-in at a deployment registered there alone. While standalone
 * sign-in is off, the client's leftover callbacks are dead, and stay so.
 */
export async function callbacksToKeep(client: VertesiaClient, app: AppManifest): Promise<string[]> {
    if (!app.oauth_client) return [];
    const registration = await appRegistration(client, app);
    return [...new Set([...appCallbacks(app), ...(registration?.redirect_uris ?? [])])];
}

// Output boundary. Callback URLs, app names and server messages come from records and responses this command does
// not control, and a control character in one could drive the terminal. Everything this command writes, to stdout
// or as an error, is a `Safe` value: `text` escapes every value interpolated into it, so a new message cannot forget
// to. A plain string does not type-check as output.

/** Text that is safe to write to a terminal. */
class Safe {
    constructor(readonly value: string) {}
}

/**
 * A character a terminal acts on or displays out of order: the C0 and C1 controls, and the Unicode bidirectional
 * controls, which can make a stored URL read differently from what it holds.
 */
function isUnsafe(code: number): boolean {
    return (
        code < 0x20 ||
        (code >= 0x7f && code < 0xa0) ||
        code === 0x061c ||
        code === 0x200e ||
        code === 0x200f ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2066 && code <= 0x2069)
    );
}

/** The value with every unsafe character escaped, line breaks included: one value prints as one line. */
function escapeAll(value: string): string {
    return [...value]
        .map((char) => {
            const code = char.charCodeAt(0);
            return isUnsafe(code) ? `\\u${code.toString(16).padStart(4, '0')}` : char;
        })
        .join('');
}

/** A template whose literal parts are written as they are and whose values are escaped, unless already `Safe`. */
function text(literals: TemplateStringsArray, ...values: unknown[]): Safe {
    return new Safe(
        literals.reduce((out, literal, index) => {
            const value = values[index - 1];
            return out + (value instanceof Safe ? value.value : escapeAll(String(value))) + literal;
        }),
    );
}

/** Server text, escaped but keeping its line breaks. */
function serverText(value: string): Safe {
    return new Safe(value.split('\n').map(escapeAll).join('\n'));
}

function joined(urls: readonly string[]): Safe {
    return new Safe(urls.map(escapeAll).join(', '));
}

function urlList(urls: readonly string[]): Safe {
    return new Safe(urls.map((url) => `  ${escapeAll(url)}`).join('\n'));
}

function say(message: Safe): void {
    console.log(message.value);
}

function warn(message: Safe): void {
    console.log(colors.yellow(message.value));
}

function done(message: Safe): void {
    console.log(`${colors.green('✓')} ${message.value}`);
}

/** JSON with every unsafe character escaped (JSON.stringify escapes only C0); a parser reads back the original values. */
function sayJson(value: unknown): void {
    // Unsafe characters only occur inside JSON strings, where a \u escape is valid.
    console.log(escapeAll(JSON.stringify(value)));
}

function fail(message: Safe, cause?: unknown): Error {
    return cause === undefined ? new Error(message.value) : new Error(message.value, { cause });
}

/** The subcommand, with any error it throws, its own or one it let through, escaped on its way to the terminal. */
function escaped<A extends unknown[]>(action: (...args: A) => Promise<void>): (...args: A) => Promise<void> {
    return async (...args: A) => {
        try {
            await action(...args);
        } catch (error: unknown) {
            // Idempotent on a message built with `text`: escaped text holds no control character.
            throw fail(serverText(errorMessage(error)), error);
        }
    };
}

function printCallbacks(app: AppManifest, registration?: AppRegistration | null): void {
    const declared = appCallbacks(app);
    if (registration) {
        say(
            text`The OAuth client of the app ${app.name} registers the callbacks:\n${urlList(registration.redirect_uris)}\nClient ID (VITE_OAUTH_CLIENT_ID): ${registration.client_id}`,
        );
        if (registration.status === 'disabled') {
            warn(text`This client is disabled: nobody can sign in with it until it is enabled again.`);
        }
        if (JSON.stringify(declared) !== JSON.stringify(registration.redirect_uris)) {
            say(text`Its manifest declares:\n${urlList(declared)}`);
        }
    } else {
        say(
            declared.length
                ? text`The app ${app.name} declares the callbacks:\n${urlList(declared)}`
                : text`The app ${app.name} declares no callbacks.`,
        );
    }
    if (!app.oauth_client) {
        // The token service refuses the client of an app whose manifest has no OAuth client, whatever its status, and
        // whichever client ID the caller found: the shared one or an installation's.
        warn(
            text`Standalone sign-in is off for this app: nobody can sign in with its client until it is allowed again, in the app's settings in Vertesia or with "vertesia apps callbacks add".`,
        );
    }
}

/**
 * An App Builder app with no promoted version declares nothing yet, and the server refuses sign-in to an app without a
 * UI: it is given the `ui` capability every App Builder build sets.
 */
function withDeclaredUi(app: AppManifest): AppManifest {
    const declares =
        app.ui || app.capabilities?.length || app.endpoint || app.interactions || app.tool_collections?.length;
    const fromAppBuilder = app.source?.kind === 'git' || app.tags?.includes('appgen');
    return fromAppBuilder && !declares ? { ...app, capabilities: ['ui'] } : app;
}

/**
 * Saves the app's callbacks, sending the rest of the manifest back as it was read, with its revision. The request
 * goes out even when nothing changes, so the server provisions the app's OAuth client if it has none yet. A refusal
 * says what to do instead.
 */
export async function saveCallbacks(
    client: VertesiaClient,
    app: AppManifest,
    callbacks: readonly string[],
): Promise<AppManifest> {
    try {
        return await client.apps.update(
            app.id,
            appManifestUpdate(withDeclaredUi(app), {
                oauth_client: { ...app.oauth_client, redirect_uris: [...callbacks] },
            }),
        );
    } catch (error: unknown) {
        throw refusal(error, app);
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
    const declared = appCallbacks(app);
    // The exact entry when the app lists it, else its browser form: a legacy list can hold both spellings, which the
    // token service treats as different callbacks.
    const removed = new Set(unique.map((url) => (declared.includes(url) ? url : canonicalUrl(url))));
    const missing =
        change === 'remove' ? unique.filter((url) => !declared.some((c) => c === url || c === canonicalUrl(url))) : [];
    if (missing.length) {
        throw fail(
            text`The app ${app.name} does not list ${joined(missing)} in its manifest. Run "vertesia apps callbacks list ${app.id}".`,
        );
    }
    // Only a callback the manifest declares can be removed: the server updates the client when the manifest changes.
    const current = await callbacksToKeep(client, app);
    const callbacks =
        change === 'add' ? [...new Set([...current, ...unique])] : current.filter((url) => !removed.has(url));
    if (!callbacks.length) {
        throw fail(
            text`The app ${app.name} keeps at least one callback. Add the new one before removing ${joined(unique)}.`,
        );
    }
    const updated = await saveCallbacks(client, app, callbacks);
    // What the app's OAuth client registers is printed below as it is, without drawing conclusions about what
    // sign-in accepts.
    done(text`The app ${updated.name} ${new Safe(change === 'add' ? 'lists' : 'no longer lists')} ${joined(unique)}.`);
    // The change is saved; a failed registration lookup must not turn it into an error.
    let registration: AppRegistration | null | undefined;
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
        .action(
            escaped(async (app: string, options: { json?: boolean }) => {
                const client = await getClient(program);
                const record = await findApp(client, app);
                const registration = await appRegistration(client, record);
                if (options.json) {
                    sayJson({
                        app: record.name,
                        callbacks: appCallbacks(record),
                        registered_callbacks: registration?.redirect_uris ?? null,
                        client_id: registration?.client_id ?? null,
                        client_status: registration?.status ?? null,
                        standalone_sign_in: !!record.oauth_client,
                    });
                    return;
                }
                printCallbacks(record, registration);
            }),
        );
    callbacks
        .command('add <app> <url...>')
        .description('Add one or more callback URLs to the app, keeping the ones it has. Needs app:manage')
        .action(
            escaped(async (app: string, urls: string[]) => changeCallbacks(await getClient(program), app, urls, 'add')),
        );
    callbacks
        .command('remove <app> <url...>')
        .description('Remove one or more callback URLs from the app, keeping the others. Needs app:manage')
        .action(
            escaped(async (app: string, urls: string[]) =>
                changeCallbacks(await getClient(program), app, urls, 'remove'),
            ),
        );
}
