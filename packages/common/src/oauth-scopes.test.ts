import { describe, expect, it } from 'vitest';
import { Permission } from './access-control-values.js';
import { getOAuthPermissionScopes, getRequestableOAuthPermissionScopes, parseOAuthScope } from './oauth-scopes.js';

describe('getOAuthPermissionScopes', () => {
    it('allows API key metadata reads but not persistent credential administration', () => {
        const scopes = getOAuthPermissionScopes();

        expect(scopes).toContain(Permission.api_key_read);
        expect(scopes).not.toContain(Permission.api_key_create);
        expect(scopes).not.toContain(Permission.api_key_update);
        expect(scopes).not.toContain(Permission.api_key_delete);
        expect(scopes).not.toContain(Permission.api_key_secret_read);
    });
});

describe('getRequestableOAuthPermissionScopes', () => {
    it('adds the records scopes, which no server lists, and neither purge nor the markup permissions', () => {
        const listed = getOAuthPermissionScopes();
        const extra = getRequestableOAuthPermissionScopes().filter((scope) => !listed.includes(scope));

        expect(extra).toEqual([
            Permission.records_propose,
            Permission.records_manage,
            Permission.records_classify,
            Permission.records_dispose,
            Permission.records_export,
            Permission.hold_manage,
        ]);
    });
});

describe('parseOAuthScope', () => {
    it('decodes and deduplicates a standard space-delimited claim', () => {
        expect(parseOAuthScope(' openid  profile openid ')).toEqual(['openid', 'profile']);
    });

    it('returns no scopes for absent or malformed claims', () => {
        expect(parseOAuthScope(undefined)).toEqual([]);
        expect(parseOAuthScope(['openid'])).toEqual([]);
        expect(parseOAuthScope('   ')).toEqual([]);
    });
});
