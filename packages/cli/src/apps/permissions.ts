import type { VertesiaClient } from '@vertesia/client';
import {
    type AppManifest,
    getRequestableOAuthPermissionScopes,
    OAUTH_STANDARD_SCOPES,
    Permission,
    type UpdateAppPayload,
} from '@vertesia/common';
import { AppManifestDataSchema } from '@vertesia/common/api-schemas';
import colors from 'ansi-colors';
import type { Command } from 'commander';
import { getClient } from '../client.js';
import { errorMessage, hasStatus } from '../utils/options.js';
import { findApp } from './commands.js';

/** The names Studio's app permissions dialog shows for the permissions an app most often needs. */
const PERMISSION_LABELS: Record<string, string> = {
    [Permission.content_read]: 'Read content',
    [Permission.content_write]: 'Create and edit content',
};

const STUDIO_STEPS =
    'In Studio, open the app (the App Builder section, for an app the App Builder made); on its Overview tab, under ' +
    'Permissions, choose Edit, tick the permission ("Create and edit content" is content:write, "Read content" is ' +
    'content:read), and save.';

export const PERMISSIONS_HELP = `
An app's permissions cap what everyone who opens it may do, its creator included: an app allowed only
content:read ("Read content") can show the project's records but not save one; saving needs content:write
("Create and edit content"). "allow" adds to the permissions the app has and "remove" takes away only the
ones named; the others stay. A change works the next time the app is opened, without a new version.

Anyone who may manage the app can remove a permission. To add one you must hold it yourself, and be
signed in as yourself with app:manage: an API key or an agent cannot add one. Some environments do not
let the CLI's sign-in add app permissions; "allow" then says so, and you add it in Studio instead: open
the app (the App Builder section, for an app the App Builder made), Overview tab, Permissions, Edit, tick
it, and save. If you are told you do not hold the permission, ask a project administrator.

"allow" refuses a name that is not an app permission and lists the ones there are.

Examples:
  vertesia apps permissions list my-app
      The app my-app is allowed: content:read ("Read content").
      Created by Ada Lovelace.
  vertesia apps permissions allow my-app content:write
  vertesia apps permissions remove my-app content:write`;

/** The permission scopes an app may be allowed. Sign-in scopes (openid, profile, offline_access) are not among them. */
const APP_PERMISSIONS: ReadonlySet<string> = new Set(
    getRequestableOAuthPermissionScopes().filter((scope) => scope !== Permission.account_member),
);

function permissionName(scope: string): string {
    return PERMISSION_LABELS[scope] ? `${scope} ("${PERMISSION_LABELS[scope]}")` : scope;
}

/** What the record allows: its `oauth_scopes`, or signing people in only when it names none (as Studio reads it). */
export function appScopes(app: Pick<AppManifest, 'oauth_scopes'>): string[] {
    return [...(app.oauth_scopes ?? OAUTH_STANDARD_SCOPES)];
}

/** The permissions among an app's scopes, without the sign-in scopes and the internal account membership. */
export function appPermissions(app: Pick<AppManifest, 'oauth_scopes'>): string[] {
    return appScopes(app).filter((scope) => APP_PERMISSIONS.has(scope));
}

/** Refuses a name that is not an app permission, listing the ones there are. */
export function checkPermissionNames(names: readonly string[]): void {
    const unknown = names.filter((name) => !APP_PERMISSIONS.has(name));
    if (!unknown.length) return;
    throw new Error(
        `Not an app permission: ${unknown.join(', ')}. App permissions are Vertesia permissions, such as ` +
            `content:read and content:write. All of them: ${[...APP_PERMISSIONS].join(', ')}.`,
    );
}

/**
 * The update that changes only the fields in `changes`: the record as read, limited to the fields an update takes (the
 * server stores the manifest as sent, so a field left out would be removed), and the revision it was read at, so a
 * change made meanwhile is refused instead of overwritten.
 */
export function appManifestUpdate(
    app: AppManifest,
    changes: Partial<Omit<UpdateAppPayload, 'expected_edit_revision'>>,
): UpdateAppPayload {
    const record = app as unknown as Record<string, unknown>;
    const fields = Object.keys(AppManifestDataSchema.shape).filter((field) => record[field] !== undefined);
    return {
        ...(Object.fromEntries(fields.map((field) => [field, record[field]])) as Omit<
            UpdateAppPayload,
            'expected_edit_revision'
        >),
        ...changes,
        expected_edit_revision: app.edit_revision,
    };
}

/** The update that changes only the app's scopes; see {@link appManifestUpdate}. */
export function permissionsUpdate(app: AppManifest, oauthScopes: string[]): UpdateAppPayload {
    return appManifestUpdate(app, { oauth_scopes: oauthScopes });
}

/** Why the server refused to change the permissions, said for the person at the terminal. */
function refusal(error: unknown, app: AppManifest, added: readonly string[]): Error {
    if (hasStatus(error, 409)) {
        return new Error(
            `The app ${app.name} was changed while its permissions were being updated. Run the command again.`,
        );
    }
    if (hasStatus(error, 403) && added.length) {
        return new Error(
            `Could not allow ${added.join(', ')} for the app ${app.name}: ${errorMessage(error)}\n${STUDIO_STEPS} ` +
                'If you do not hold the permission yourself, a project administrator can allow it.',
        );
    }
    return error instanceof Error ? error : new Error(errorMessage(error));
}

async function changePermissions(
    client: VertesiaClient,
    appIdOrName: string,
    names: readonly string[],
    change: 'allow' | 'remove',
): Promise<void> {
    checkPermissionNames(names);
    const app = await findApp(client, appIdOrName);
    const scopes = appScopes(app);
    const present = new Set(scopes);
    const changed = [...new Set(names)].filter((name) => (change === 'allow' ? !present.has(name) : present.has(name)));
    if (!changed.length) {
        console.log(
            change === 'allow'
                ? `The app ${app.name} is already allowed ${names.join(', ')}. Nothing changed.`
                : `The app ${app.name} is not allowed ${names.join(', ')}. Nothing changed.`,
        );
        return;
    }
    const next = change === 'allow' ? [...scopes, ...changed] : scopes.filter((scope) => !changed.includes(scope));
    let updated: AppManifest;
    try {
        updated = await client.apps.update(app.id, permissionsUpdate(app, next));
    } catch (error: unknown) {
        throw refusal(error, app, change === 'allow' ? changed : []);
    }
    console.log(
        `${colors.green('✓')} ${change === 'allow' ? 'Allowed' : 'Removed'} ${changed.map(permissionName).join(', ')} ` +
            `${change === 'allow' ? 'for' : 'from'} the app ${updated.name}. It takes effect the next time the app ` +
            'is opened, without a new version.',
    );
    printPermissions(updated);
}

function printPermissions(app: AppManifest, creator?: string): void {
    const permissions = appPermissions(app);
    console.log(
        permissions.length
            ? `The app ${app.name} is allowed: ${permissions.map(permissionName).join(', ')}.`
            : `The app ${app.name} may only sign people in: it cannot read or change the project's data.`,
    );
    if (creator) console.log(`Created by ${creator}.`);
}

async function listPermissions(client: VertesiaClient, appIdOrName: string, json: boolean): Promise<void> {
    const app = await findApp(client, appIdOrName);
    if (json) {
        console.log(JSON.stringify({ app: app.name, permissions: appPermissions(app), scopes: appScopes(app) }));
        return;
    }
    const names = await client.refs.userNames([app.created_by]);
    printPermissions(app, app.created_by ? (names.get(app.created_by) ?? app.created_by) : undefined);
}

export function registerAppPermissionsCommands(apps: Command, program: Command): void {
    const permissions = apps
        .command('permissions')
        .description(
            "List, allow or remove an app's permissions: what the app may do for the people who open it, such as " +
                "reading (content:read) or saving (content:write) the project's content",
        )
        .addHelpText('after', PERMISSIONS_HELP);
    permissions
        .command('list <app>')
        .description("List the permissions the app is allowed, and who created it. <app> is the app's name or id")
        .option('--json', 'Print the app name, its permissions and all its scopes as JSON')
        .action(async (app: string, options: { json?: boolean }) =>
            listPermissions(await getClient(program), app, options.json === true),
        );
    permissions
        .command('allow <app> <permission...>')
        .description(
            'Add one or more permissions to the app, such as content:write, keeping the ones it has. You must ' +
                'hold them yourself; where the CLI may not add app permissions, it says so and how to do it in Studio',
        )
        .action(async (app: string, names: string[]) =>
            changePermissions(await getClient(program), app, names, 'allow'),
        );
    permissions
        .command('remove <app> <permission...>')
        .description('Remove one or more permissions from the app. Anyone who may manage the app can remove one')
        .action(async (app: string, names: string[]) =>
            changePermissions(await getClient(program), app, names, 'remove'),
        );
}
