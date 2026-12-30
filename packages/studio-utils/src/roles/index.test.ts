import {
    ACCOUNT_SCOPED_PERMISSIONS,
    CUSTOM_ROLE_ONLY_PERMISSIONS,
    MARKUP_PERMISSIONS,
    Permission,
    RECORDS_PERMISSIONS,
    SystemRoles,
} from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import { AgentRunRoleNames } from './agent-runs.js';
import { ContentRoleNames } from './content.js';
import {
    AbacRole,
    getAllRoleNames,
    getDelegablePermissionsForRole,
    getPermissionsForRoles,
    getRoleByName,
    listAbacRolesForScope,
    listRoles,
    listRolesByDomain,
    listSystemRoles,
    Role,
    RoleList,
    SystemRole,
} from './index.js';

describe('getRoleByName', () => {
    it('returns a system role by name', () => {
        const role = getRoleByName(SystemRoles.owner);
        expect(role).toBeInstanceOf(SystemRole);
        expect(role.name).toBe('owner');
        expect(role.domain).toBe('system');
    });

    it('returns an ABAC role by name', () => {
        const role = getRoleByName(ContentRoleNames.content_reader);
        expect(role).toBeInstanceOf(AbacRole);
        expect(role.name).toBe('content:reader');
        expect(role.domain).toBe('content');
    });

    it('throws on unknown role', () => {
        expect(() => getRoleByName('not_a_real_role')).toThrow(/Role not_a_real_role not found/);
    });

    it('queries partitions in registration order — system first', () => {
        // System partition is registered before content. Even if a future partition
        // declared a role named 'owner', the system one would still win.
        const role = getRoleByName(SystemRoles.owner);
        expect(role.domain).toBe('system');
    });
});

describe('listRoles', () => {
    it('returns every role across all partitions', () => {
        const roles = listRoles();
        // 21 system roles + 3 content roles + 2 agent-run roles
        expect(roles).toHaveLength(26);
    });

    it('lists roles in partition registration order (system, content)', () => {
        const roles = listRoles();
        const systemCount = roles.filter((r) => r.domain === 'system').length;
        const contentCount = roles.filter((r) => r.domain === 'content').length;
        const agentRunCount = roles.filter((r) => r.domain === 'agent_runs').length;
        expect(systemCount).toBe(21);
        expect(contentCount).toBe(3);
        expect(agentRunCount).toBe(2);

        // First 21 are system, next 3 are content, final 2 are agent runs
        for (let i = 0; i < 21; i++) expect(roles[i].domain).toBe('system');
        for (let i = 21; i < 24; i++) expect(roles[i].domain).toBe('content');
        for (let i = 24; i < 26; i++) expect(roles[i].domain).toBe('agent_runs');
    });
});

describe('listRolesByDomain', () => {
    it('returns only system roles for "system"', () => {
        const roles = listRolesByDomain('system');
        expect(roles).toHaveLength(21);
        expect(roles.every((r) => r.domain === 'system')).toBe(true);
    });

    it('returns only content roles for "content"', () => {
        const roles = listRolesByDomain('content');
        expect(roles).toHaveLength(3);
        expect(roles.every((r) => r.domain === 'content')).toBe(true);
    });

    it('returns empty for "shared_content" (a scope over content, not its own domain)', () => {
        expect(listRolesByDomain('shared_content')).toEqual([]);
    });

    it('returns only agent-run roles for "agent_runs"', () => {
        const roles = listRolesByDomain('agent_runs');
        expect(roles).toHaveLength(2);
        expect(roles.every((r) => r.domain === 'agent_runs')).toBe(true);
    });

    it('returns empty for an unregistered domain', () => {
        expect(listRolesByDomain('tasks')).toEqual([]);
    });
});

describe('listSystemRoles', () => {
    it('returns SystemRole instances', () => {
        const roles = listSystemRoles();
        expect(roles).toHaveLength(21);
        expect(roles.every((r) => r instanceof SystemRole)).toBe(true);
    });

    it('excludes ABAC roles', () => {
        const roles = listSystemRoles();
        expect(roles.some((r) => r instanceof AbacRole)).toBe(false);
    });
});

describe('listAbacRolesForScope', () => {
    it('returns content roles for "document" scope', () => {
        const roles = listAbacRolesForScope('document');
        expect(roles).toHaveLength(3);
        expect(roles.map((r) => r.name).sort()).toEqual(['content:manager', 'content:reader', 'content:writer']);
    });

    it('returns content roles for "collection" scope (same roles, applicableScopes covers both)', () => {
        const roles = listAbacRolesForScope('collection');
        expect(roles).toHaveLength(3);
        expect(roles.every((r) => r.applicableScopes.includes('collection'))).toBe(true);
    });

    it('returns only content:reader for "shared_content" scope (shared content is read-only)', () => {
        const roles = listAbacRolesForScope('shared_content');
        expect(roles.map((r) => r.name)).toEqual(['content:reader']);
        expect(roles.every((r) => r.applicableScopes.includes('shared_content'))).toBe(true);
    });

    it('returns empty for "task" scope (no task partition registered)', () => {
        expect(listAbacRolesForScope('task')).toEqual([]);
    });

    it('returns read and operator roles for "agent_run" scope', () => {
        const roles = listAbacRolesForScope('agent_run');
        expect(roles.map((r) => r.name).sort()).toEqual(['agent_runs:operator', 'agent_runs:reader']);
        expect(roles.every((r) => r.applicableScopes.includes('agent_run'))).toBe(true);
    });

    it('returns AbacRole instances only — no system roles bleed through', () => {
        const roles = listAbacRolesForScope('document');
        expect(roles.every((r) => r instanceof AbacRole)).toBe(true);
    });
});

describe('getAllRoleNames', () => {
    it('returns names of every registered role', () => {
        const names = getAllRoleNames();
        expect(names).toHaveLength(26);
        expect(names).toContain('owner');
        expect(names).toContain('content:reader');
        expect(names).toContain('agent_runs:reader');
    });

    it('produces a flat list suited for mongoose enum constraints', () => {
        const names = getAllRoleNames();
        expect(names.every((n) => typeof n === 'string')).toBe(true);
    });
});

describe('getPermissionsForRoles', () => {
    it('merges permissions across multiple roles, deduped', () => {
        // content:reader: ['read']
        // content:writer: ['read', 'write']
        const merged = getPermissionsForRoles([ContentRoleNames.content_reader, ContentRoleNames.content_writer]);
        expect(merged.sort()).toEqual(['read', 'write']);
    });

    it('returns system Permission values for system roles', () => {
        const merged = getPermissionsForRoles([SystemRoles.reader]);
        // reader role has: int_read, run_read, content_read + account_member (via OrgMemberRole)
        expect(merged).toContain(Permission.int_read);
        expect(merged).toContain(Permission.content_read);
        expect(merged).toContain(Permission.account_member);
    });
});

describe('getDelegablePermissionsForRole', () => {
    it('returns system permission keys unchanged', () => {
        expect(getDelegablePermissionsForRole(SystemRoles.reader)).toContain(Permission.content_read);
    });

    it('returns the declared delegation permissions of a content role', () => {
        expect(getDelegablePermissionsForRole(ContentRoleNames.content_manager).sort()).toEqual([
            Permission.content_delete,
            Permission.content_read,
            Permission.content_write,
        ]);
    });

    it('maps agent-run roles to the run RBAC permissions, never to the `agent_runs:*` verb keys', () => {
        expect(getDelegablePermissionsForRole(AgentRunRoleNames.agent_run_reader)).toEqual([Permission.workflow_read]);
        expect(getDelegablePermissionsForRole(AgentRunRoleNames.agent_run_operator).sort()).toEqual([
            Permission.workflow_read,
            Permission.workflow_run,
        ]);
    });

    it('only ever returns known Permission values for ABAC roles', () => {
        const known = new Set<string>(Object.values(Permission));
        for (const role of listRoles().filter((r) => r instanceof AbacRole)) {
            for (const permission of getDelegablePermissionsForRole(role.name)) {
                expect(known.has(permission), `${role.name} -> ${permission}`).toBe(true);
            }
        }
    });
});

describe('Role instances', () => {
    it.each([
        [SystemRoles.project_admin, SystemRoles.admin],
        [SystemRoles.project_app_admin, SystemRoles.app_admin],
        [SystemRoles.project_auditor, SystemRoles.auditor],
        [SystemRoles.project_support, SystemRoles.support],
    ])('resolves %s to the project-grantable capabilities of %s', (projectName, accountName) => {
        const projectRole = getRoleByName(projectName);
        const accountRole = getRoleByName(accountName);
        expect(projectRole).toBeInstanceOf(SystemRole);
        expect(projectRole.name).toBe(projectName);
        expect(projectRole.permissions).toEqual(
            new Set(
                [...accountRole.permissions].filter(
                    (permission) => !ACCOUNT_SCOPED_PERMISSIONS.includes(permission as Permission),
                ),
            ),
        );
        expect(projectRole.hasPermission(Permission.account_member)).toBe(true);
        for (const permission of ACCOUNT_SCOPED_PERMISSIONS) {
            expect(projectRole.hasPermission(permission)).toBe(false);
        }
        expect(projectRole.permissions).not.toBe(accountRole.permissions);
    });

    it('preserves all existing owner/admin capabilities and app_admin exclusion of Studio access', () => {
        const all = Object.values(Permission).filter(
            (permission) => !CUSTOM_ROLE_ONLY_PERMISSIONS.includes(permission),
        );
        expect(getRoleByName(SystemRoles.owner).permissions).toEqual(new Set(all));
        expect(getRoleByName(SystemRoles.admin).permissions).toEqual(new Set(all));
        expect(getRoleByName(SystemRoles.app_admin).permissions).toEqual(
            new Set(all.filter((permission) => permission !== Permission.studio_access)),
        );
    });

    it.each(listSystemRoles().map((role) => role.name))('%s has no records or markup permission', (name) => {
        const role = getRoleByName(name);
        expect(
            [...RECORDS_PERMISSIONS, ...MARKUP_PERMISSIONS].filter((permission) => role.hasPermission(permission)),
        ).toEqual([]);
    });

    it('lists every records permission', () => {
        const named = Object.values(Permission).filter((permission) => /^(records|hold):/.test(permission));
        expect([...RECORDS_PERMISSIONS].sort()).toEqual(named.sort());
    });

    it('SystemRole hasPermission for granted Permission', () => {
        const owner = getRoleByName(SystemRoles.owner);
        expect(owner.hasPermission(Permission.content_read)).toBe(true);
        expect(owner.hasPermission(Permission.manage_billing)).toBe(true);
    });

    it('SystemRole hasPermission false for arbitrary string', () => {
        const reader = getRoleByName(SystemRoles.reader);
        expect(reader.hasPermission('not_a_real_perm')).toBe(false);
    });

    it('AbacRole carries applicableScopes', () => {
        const reader = getRoleByName(ContentRoleNames.content_reader) as AbacRole;
        // content:reader also serves the shared_content scope (cross-project sharing reuses content read).
        expect(reader.applicableScopes).toEqual(['document', 'collection', 'shared_content']);
    });

    it('AbacRole permissions are bare verbs, not Permission enum values', () => {
        const manager = getRoleByName(ContentRoleNames.content_manager);
        expect(Array.from(manager.permissions).sort()).toEqual(['delete', 'read', 'write']);
    });

    it('Agent-run operator carries read and control verbs', () => {
        const operator = getRoleByName(AgentRunRoleNames.agent_run_operator);
        expect(Array.from(operator.permissions).sort()).toEqual(['control', 'read']);
    });
});

describe('SystemRole vs AbacRole discrimination', () => {
    it('SystemRole instanceof Role', () => {
        const owner = getRoleByName(SystemRoles.owner);
        expect(owner).toBeInstanceOf(Role);
        expect(owner).toBeInstanceOf(SystemRole);
        expect(owner).not.toBeInstanceOf(AbacRole);
    });

    it('AbacRole instanceof Role', () => {
        const reader = getRoleByName(ContentRoleNames.content_reader);
        expect(reader).toBeInstanceOf(Role);
        expect(reader).toBeInstanceOf(AbacRole);
        expect(reader).not.toBeInstanceOf(SystemRole);
    });
});

describe('RoleList', () => {
    it('fromRoleNames composes a list checkable for permissions', () => {
        const list = RoleList.fromRoleNames([SystemRoles.reader, SystemRoles.executor]);
        expect(list.hasPermission(Permission.content_read)).toBe(true); // from reader
        expect(list.hasPermission(Permission.int_execute)).toBe(true); // from executor
        expect(list.hasPermission(Permission.manage_billing)).toBe(false); // neither has it
    });

    it('fromRoleName composes a single-role list', () => {
        const list = RoleList.fromRoleName(SystemRoles.billing);
        expect(list.hasPermission(Permission.manage_billing)).toBe(true);
        expect(list.hasPermission(Permission.content_write)).toBe(false);
    });

    it('throws on unknown role name', () => {
        expect(() => RoleList.fromRoleNames(['not_real'])).toThrow(/Role not_real not found/);
    });
});
