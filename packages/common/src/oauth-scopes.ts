import {
    ACCOUNT_SCOPED_PERMISSIONS,
    MARKUP_PERMISSIONS,
    Permission,
    RECORDS_PERMISSIONS,
} from './access-control-values.js';

export const OAUTH_SCOPE_OPENID = 'openid';
export const OAUTH_SCOPE_PROFILE = 'profile';
export const OAUTH_SCOPE_OFFLINE_ACCESS = 'offline_access';
export const OAUTH_SCOPE_PROJECT_SWITCH = 'project_switch';

export const OAUTH_STANDARD_SCOPES = [OAUTH_SCOPE_OPENID, OAUTH_SCOPE_PROFILE, OAUTH_SCOPE_OFFLINE_ACCESS] as const;

/** Decode the standard OAuth space-delimited `scope` claim. */
export function parseOAuthScope(scope: unknown): string[] {
    if (typeof scope !== 'string' || !scope.trim()) return [];
    return [...new Set(scope.trim().split(/\s+/).filter(Boolean))];
}

/**
 * Permissions that are never grantable as an OAuth scope: they administer persistent credentials,
 * hand out secret material, or are internal to the platform's own consoles.
 */
const NON_OAUTH_PERMISSION_SCOPES = new Set<Permission>([
    ...ACCOUNT_SCOPED_PERMISSIONS,
    Permission.schedule_delegate,
    Permission.api_key_create,
    Permission.api_key_update,
    Permission.api_key_delete,
    Permission.api_key_secret_read,
    Permission.manage_billing,
    Permission.billing_read,
    Permission.iam_impersonate,
    Permission.studio_access,
    // Not an OAuth scope yet: an MCP server that advertises it and a token server that predates it would refuse
    // every client that requests all the advertised scopes. An OAuth client with `project:settings_write` already
    // manages content sources.
    Permission.content_source_manage,
    // Purging records is for development data only.
    Permission.records_purge,
    // A connected app must not approve a redaction or open an original. The other markup permissions are not known to
    // every token server yet.
    ...MARKUP_PERMISSIONS,
]);

/**
 * Scopes that a client may request, and that no server metadata lists yet: a token server that predates them refuses a
 * client that registers with every listed scope.
 */
const UNLISTED_PERMISSION_SCOPES = new Set<Permission>(RECORDS_PERMISSIONS);

const REQUESTABLE_PERMISSION_SCOPES = Object.values(Permission).filter(
    (scope) => !NON_OAUTH_PERMISSION_SCOPES.has(scope),
);

const OAUTH_PERMISSION_SCOPES = REQUESTABLE_PERMISSION_SCOPES.filter((scope) => !UNLISTED_PERMISSION_SCOPES.has(scope));

/** The permissions that servers list as OAuth scopes, and that a client gets when it names none. */
export function getOAuthPermissionScopes(): Permission[] {
    return [...OAUTH_PERMISSION_SCOPES];
}

/** Every permission a client may request as an OAuth scope: the listed ones, and those it must name itself. */
export function getRequestableOAuthPermissionScopes(): Permission[] {
    return [...REQUESTABLE_PERMISSION_SCOPES];
}
