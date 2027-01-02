/**
 * Access-control values that exist at runtime — the enums and the scope list.
 *
 * Split out of `access-control.ts` and `roles/types.ts` for the same reason `account-values.ts` was
 * split out of `user.ts`: the API schemas need these values (`z.enum(Permission)`,
 * `z.enum(AbacScopes)`) while those two modules need the types the schemas infer. Keeping them where
 * they were would make each import a module that imports it back; here, both sides depend on this
 * module and nothing depends on them.
 *
 * Everything is re-exported from its original module, so existing import paths keep working — this
 * is a move, not a rename.
 */

export enum Permission {
    account_user_read = 'account:user:read',
    account_user_manage = 'account:user:manage',
    account_group_read = 'account:group:read',
    account_group_manage = 'account:group:manage',
    account_membership_read = 'account:membership:read',
    account_membership_manage = 'account:membership:manage',
    account_api_key_read = 'account:api_key:read',
    account_api_key_manage = 'account:api_key:manage',
    account_billing_status_read = 'account:billing:status_read',
    account_billing_portal_create = 'account:billing:portal_create',

    schedule_delegate = 'schedule:delegate',
    int_read = 'interaction:read',
    int_write = 'interaction:write',
    int_delete = 'interaction:delete',

    int_execute = 'interaction:execute',
    run_read = 'run:read',
    run_write = 'run:write',

    env_admin = 'environment:admin',

    app_manage = 'app:manage',
    project_admin = 'project:admin',
    project_integration_read = 'project:integration_read',
    project_settings_write = 'project:settings_write',

    api_key_create = 'api_key:create',
    api_key_read = 'api_key:read',
    api_key_secret_read = 'api_key:secret_read',
    api_key_update = 'api_key:update',
    api_key_delete = 'api_key:delete',

    account_read = 'account:read',
    account_write = 'account:write',
    account_admin = 'account:admin',
    manage_billing = 'account:billing',
    /** View cost and usage analytics */
    billing_read = 'billing:read',
    /** View account and project audit events. */
    audit_read = 'audit:read',
    account_member = 'account:member',

    content_read = 'content:read',
    content_read_all = 'content:read_all',
    content_write = 'content:write',
    content_delete = 'content:delete',
    content_admin = 'content:admin', //manage schemas
    content_superadmin = 'content:superadmin', // list all objects and collections
    /** Add annotations to documents, and propose redaction marks. */
    content_annotate = 'content:annotate',
    /** Decide on redaction marks, and approve and apply redactions. */
    content_redact = 'content:redact',
    /** Open the original of a document that is kept apart until it is redacted. */
    content_read_unredacted = 'content:read_unredacted',
    /** Get a printable copy of a document. */
    content_print = 'content:print',
    /** Download the original file of a document. */
    content_download = 'content:download',
    /** Connect external content systems (SharePoint, Box) to a project, and run and monitor their sync. */
    content_source_manage = 'content_source:manage',

    workflow_read = 'workflow:read',
    workflow_run = 'workflow:run',
    workflow_admin = 'workflow:admin',
    workflow_superadmin = 'workflow:superadmin',

    agent_run_read = 'agent_run:read',

    task_read = 'task:read',
    task_manage = 'task:manage',

    /** Propose a records series, a start date or a hold. A proposal changes nothing by itself. */
    records_propose = 'records:propose',
    /** Manage retention schedules and records settings. */
    records_manage = 'records:manage',
    /** Approve records classification proposals. */
    records_classify = 'records:classify',
    /** Approve or stop the destruction of records whose retention has ended. */
    records_dispose = 'records:dispose',
    /** Purge records test data. Development databases only. */
    records_purge = 'records:purge',
    /** Export the documents of a legal matter. */
    records_export = 'records:export',
    /** Open and release legal matters, and hold documents. */
    hold_manage = 'hold:manage',

    iam_impersonate = 'iam:impersonate',

    /** whether the user has access to Sutdio App. */
    studio_access = 'studio:access',
}

export enum AccessControlResourceType {
    project = 'project',
    environment = 'environment',
    account = 'account',
    interaction = 'interaction',
    app = 'application',
    /**
     * Dynamic resource matching by property conditions at query time. The role
     * partitions (content, future tasks/etc.) determine which kind of object
     * the conditions match — selected via `AceConditions.scope`.
     *
     * NOTE: the string value remains `'content_set'` for backward compatibility
     * with stored ACEs and JWTs. The wire/DB rename to `'resource_set'` is a
     * separate concern (deferred). Until then, code reads
     * `AccessControlResourceType.resource_set` but the value on the wire stays
     * `'content_set'`.
     */
    resource_set = 'content_set',
}

export enum AccessControlPrincipalType {
    user = 'user',
    group = 'group',
    apikey = 'apikey',
    /** A service account of the organization. Only for an installed app, with the role `app_member`. */
    service_account = 'service_account',
    /** Dynamic principal matching by user/group properties at token time. */
    principal_set = 'principal_set',
}

/**
 * Kind of object a ResourceSet's `resource_props` matches at query time. Used
 * in `AceConditions.scope` (validated at runtime against this list) and as
 * the prefix in JWT `abac` keys (e.g. `collection:read`).
 *
 * Each scope is owned by exactly one partition. When adding a new partition
 * (e.g. tasks), extend this list with the new scope(s) AND extend `RoleDomain`
 * with the new domain.
 */
export const AbacScopes = ['document', 'collection', 'agent_run', 'shared_content', 'task'] as const;

/**
 * Logical grouping of roles by the service area that owns them. Declared as a
 * runtime list so the role schemas can publish it as an enum component; the
 * `RoleDomain` type is inferred from it in `roles/types.ts`.
 */
export const RoleDomains = ['system', 'content', 'agent_runs', 'shared_content', 'tasks'] as const;

/**
 * Records management permissions. No built-in role has them, owner and admin included: an account administrator grants
 * them with a custom role.
 */
export const RECORDS_PERMISSIONS: readonly Permission[] = [
    Permission.records_propose,
    Permission.records_manage,
    Permission.records_classify,
    Permission.records_dispose,
    Permission.records_purge,
    Permission.records_export,
    Permission.hold_manage,
];

/**
 * Document markup permissions: annotations, redaction, print and download. Not enforced yet, and no built-in role has
 * them. Built-in roles get some of them once every server knows them: until then, a person whose token predates them
 * could no longer assign a role that has them.
 */
export const MARKUP_PERMISSIONS: readonly Permission[] = [
    Permission.content_annotate,
    Permission.content_redact,
    Permission.content_read_unredacted,
    Permission.content_print,
    Permission.content_download,
];

/** Permissions that no built-in role has, owner and admin included. */
export const CUSTOM_ROLE_ONLY_PERMISSIONS: readonly Permission[] = [...RECORDS_PERMISSIONS, ...MARKUP_PERMISSIONS];

/** These capabilities are granted only by account roles, never selected-project roles. */
export const ACCOUNT_SCOPED_PERMISSIONS: readonly Permission[] = [
    Permission.account_user_read,
    Permission.account_user_manage,
    Permission.account_group_read,
    Permission.account_group_manage,
    Permission.account_membership_read,
    Permission.account_membership_manage,
    Permission.account_api_key_read,
    Permission.account_api_key_manage,
    Permission.account_billing_status_read,
    Permission.account_billing_portal_create,
];
