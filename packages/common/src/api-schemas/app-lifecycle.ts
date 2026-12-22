import { z } from 'zod';
import { APPGEN_PACKAGE_SPEC_PATTERN } from '../appgen.js';
import { APP_DEPLOYMENT_ALIAS_PATTERN, APP_VANITY_NAME_PATTERN } from '../apps.js';
import { ProjectRefSchema } from './apikey.js';
import {
    AppAccessControlSchema,
    AppAvailableInSchema,
    AppSourceConfigSchema,
    MCPToolAnnotationsSchema,
} from './apps.js';
import { EventCategorySchema } from './audit-trail.js';
import { AgentToolApprovalModeSchema } from './interaction.js';
import { AgentBudgetConfigurationSchema } from './project-configuration.js';
import { OPTIONAL_OBJECT_ID_PATTERN, PageCountSchema } from './schema-primitives.js';

// The app lifecycle contracts: versions, builds, scaffolds, git repositories, development tasks,
// installations and inspection. `./apps.js` holds the manifest itself and the tool-collection
// leaves it reaches; this holds everything an app *does* after it exists.
//
// `AppManifest` and `AppManifestData` are still derived, and so is every slot that embeds one
// (`CreateApp`, `ListApps`, `PromoteAppVersion`, and the installation reads that return
// `AppInstallationWithManifest`). The blocker is stated at the bottom of `./apps.js`: the manifest's
// `settings_schema` is a `JSONSchema`, and studio's derived spelling of that component disagrees with
// the canonical one. `AppInstallation` itself carries no manifest, so the install and settings slots
// convert here.
//
// The `AgentRunSearchHit` sub-tree is not app-specific: it arrives through
// `AppDevelopmentTaskDetails.agent_run`, which reports the assistant run that produced a task branch.
// It is declared here because this is the first slot to publish it, and the agent-run endpoints will
// reference these same components when they convert rather than restating them.
//
// Line comments rather than JSDoc blocks throughout: a JSDoc block immediately preceding an exported
// declaration is picked up by the OpenAPI scanner and published as that component's `description`,
// which would double up with the `description` stated in `.meta()`.
//
// Descriptions are reproduced verbatim from the published document, `{@link  X }` spacing artifacts
// included, so the spec diff stays legible. Rewording is a separate, deliberate contract change.

// `.nullable()` would emit `anyOf: [{type: array}, {type: null}]`; the published component is
// `type: ['array', 'null']`, and the name is still derived from TypeScript wherever a slot has not
// converted, so the two spellings have to agree byte for byte. Annotated rather than inferred for the
// same reason `cost-analytics.ts` annotates its time boundaries.
const nullableToolAllowlistSchema: z.ZodType<string[] | null> = z
    .any()
    .meta({ type: ['array', 'null'], items: { type: 'string' } });

// An allowlist is either `null`, for no restriction, or names at least one tool: an empty list would block every
// tool, which the server refuses. `minItems` applies to the array branch only.
const nonEmptyNullableToolAllowlistSchema: z.ZodType<string[] | null> = z
    .any()
    .meta({ type: ['array', 'null'], items: { type: 'string' }, minItems: 1 });

export const UpdateAppInstallationToolAllowlistPayloadSchema = z
    .strictObject({
        tool_allowlist: nonEmptyNullableToolAllowlistSchema.meta({
            description: 'Tool names agents may use. An empty list is refused: send null to remove the restriction.',
        }),
    })
    .meta({ id: 'UpdateAppInstallationToolAllowlistPayload' });

export const UpdateAppInstallationToolPermissionsPayloadSchema = z
    .strictObject({
        tool_allowlist: nonEmptyNullableToolAllowlistSchema.optional().meta({
            description:
                'Tool names agents may use, at least one. Null removes the restriction; omit to leave the allowlist unchanged.',
        }),
        tools_requiring_approval: nullableToolAllowlistSchema.optional().meta({
            description:
                'Tool names that always require human approval before an agent runs them. Null clears the list; omit to leave it unchanged.',
        }),
    })
    .meta({
        id: 'UpdateAppInstallationToolPermissionsPayload',
        // An empty body changes nothing, so the contract refuses it rather than accept it as a no-op write.
        minProperties: 1,
        description:
            'Updates the tool allowlist and the tools requiring approval of an app installation in one atomic write.',
    });

export const UpdateAppInstallationOAuthApprovalPayloadSchema = z
    .strictObject({ approved_scopes: z.array(z.string().min(1)).max(200) })
    .meta({
        id: 'UpdateAppInstallationOAuthApprovalPayload',
        description: 'Approve OAuth scopes for this project installation. An empty list revokes project approval.',
    });

export const ValidateUrlResponseSchema = z
    .strictObject({
        valid: z.boolean(),
    })
    .meta({ id: 'ValidateUrlResponse' });

export const ValidateUrlRequestSchema = z
    .strictObject({
        url: z.string().min(1),
    })
    .meta({ id: 'ValidateUrlRequest' });

export const AppVersionUrlsSchema = z
    .strictObject({
        live_url: z.string().optional(),
        app_url: z.string().optional(),
        plugin_url: z.string().optional(),
        package_url: z.string().optional(),
        internal_preview_url: z.string().optional(),
    })
    .meta({ id: 'AppVersionUrls' });

export const AppVersionGitRefTypeSchema = z
    .enum(['branch', 'tag', 'commit', 'detached'])
    .meta({ id: 'AppVersionGitRefType' });

export const AppVersionTargetSchema = z.enum(['static', 'service']).meta({ id: 'AppVersionTarget' });

export const AppVersionStateSchema = z.enum(['ready', 'failed', 'expired']).meta({ id: 'AppVersionState' });

export const AppVersionKindSchema = z.enum(['design', 'version']).meta({ id: 'AppVersionKind' });

export const AppDeploymentAliasSchema = z.string().regex(APP_DEPLOYMENT_ALIAS_PATTERN).meta({
    id: 'AppDeploymentAlias',
    description:
        'Stable, lowercase deployment alias for an immutable app version, such as `production`, `preview`, or `customer-demo`.',
});

export const AppScaffoldDevelopmentTaskRequestSchema = z
    .strictObject({
        environment: z
            .string()
            .min(1)
            .optional()
            .meta({
                description:
                    "Execution environment id of the development task. Defaults to the project's agent default, as " +
                    'Studio and the CLI choose it.',
            }),
        model: z
            .string()
            .min(1)
            .optional()
            .meta({
                description:
                    "Model id of the development task. Defaults to the project's agent default model, or to the default " +
                    'model of the environment given.',
            }),
        prompt: z
            .string()
            .min(1)
            .optional()
            .meta({
                description:
                    'What the development task builds, as its request. Defaults to the description of the app. The App ' +
                    'Builder sees the description of the app either way, so a prompt adds to it.',
            }),
    })
    .meta({
        id: 'AppScaffoldDevelopmentTaskRequest',
        description:
            'Starts the first development task of the app once its source is pushed, from the app description, and ' +
            'builds a version when that task completes.',
    });

export const AppScaffoldDevelopmentTaskSchema = z
    .strictObject({
        task_id: z.string().meta({ description: 'Development task id: read it with the development task API.' }),
        branch: z.string().meta({ description: 'Git branch of the development task.' }),
        agent_run_id: z.string().optional().meta({ description: 'App Builder run of the task, once started.' }),
        error: z.string().optional().meta({
            description: 'Why the task did not start. The app exists; start the task with the development task API.',
        }),
    })
    .meta({
        id: 'AppScaffoldDevelopmentTask',
        description: 'The first development task of a scaffolded app, started from its description.',
    });

export const AppVanityNameSchema = z.string().regex(APP_VANITY_NAME_PATTERN).meta({
    id: 'AppVanityName',
    description:
        'A short host name for an app, unique in the region: the app answers at `<name>.<region>.vertesia.app`. 3 to 40 lowercase letters, numbers or inner hyphens, without a double hyphen. Names of platform hosts, such as `preview` or `api`, are reserved.',
});

export const AppVanityNameRecordSchema = z
    .object({
        name: AppVanityNameSchema,
        app_name: z.string().meta({ description: 'The app the name serves.' }),
        deployment_alias: AppDeploymentAliasSchema.meta({
            description:
                "The deployment alias the name serves: its own when `pinned`, otherwise the one the app's installation in this project follows, read when the name is resolved. Absent: the app's promoted version.",
        }).optional(),
        pinned: z
            .boolean()
            .meta({
                description:
                    "True when the name serves its own deployment alias, whatever the app's installation in this project follows. Absent from servers older than this field: the name follows the installation.",
            })
            .optional(),
        url: z
            .string()
            .meta({
                description:
                    'The URL the app answers at under this name. Absent when this deployment gives apps no host of their own.',
            })
            .optional(),
        created_by: z.string().optional(),
        created_at: z.string().meta({ format: 'date-time' }),
        updated_at: z.string().meta({ format: 'date-time' }),
    })
    .meta({ id: 'AppVanityNameRecord', description: 'A vanity name of an app in the current project.' });

export const SetAppVanityNamePayloadSchema = z
    .object({
        deployment_alias: AppDeploymentAliasSchema.meta({
            description:
                "Pin the name to this deployment alias of the app, such as `preview`: the name serves the version the alias points at, whatever the app's installation in the project follows, and stops serving if the alias is removed. Any member of the project who has the app can sign in on it. While the installation follows another alias, a sign-in there gets no more than the scopes the app record declares; while it follows the same one, the installation's approval applies as on any name. Absent: the name follows the installation.",
        }).optional(),
    })
    .meta({ id: 'SetAppVanityNamePayload', description: 'What a vanity name serves.' });

export const AppVanityNameRecordArraySchema = z
    .array(AppVanityNameRecordSchema)
    .meta({ id: 'AppVanityNameRecordArray' });

export const DeleteAppVanityNameResponseSchema = z
    .object({
        name: AppVanityNameSchema,
        deleted: z.boolean().meta({ description: 'False when the app had no such name, so nothing was removed.' }),
    })
    .meta({ id: 'DeleteAppVanityNameResponse' });

export const StartAppScaffoldResponseSchema = z
    .strictObject({
        workflow_id: z.string(),
        run_id: z.string(),
        app_id: z.string(),
        app_record_id: z.string().optional(),
        git_url: z.string().optional(),
        create_version: z.boolean(),
        development_task: AppScaffoldDevelopmentTaskSchema.optional().meta({
            description: 'The development task this scaffold starts once its source is pushed, when one was requested.',
        }),
        oauth_scopes: z
            .array(z.string())
            .optional()
            .meta({ description: 'The permissions the app is allowed (its OAuth scopes), as it was created.' }),
        permissions_note: z
            .string()
            .optional()
            .meta({
                description:
                    'Set when the app was created without a permission it is allowed by default: which one, why, and ' +
                    'how its owner allows it in Studio.',
            }),
    })
    .meta({ id: 'StartAppScaffoldResponse' });

export const AppScaffoldModuleSchema = z
    .enum(['service', 'assistant', 'content-app', 'examples'])
    .meta({ id: 'AppScaffoldModule' });

export const AppScaffoldSourceModeSchema = z.enum(['generate', 'existing']).meta({
    id: 'AppScaffoldSourceMode',
    description:
        'How App Builder should use a connected source repository. `generate` writes a starter app to an empty branch; `existing` only binds the repository.',
});

export const AppBuildTriggerSchema = z.enum(['ui', 'git_push', 'agent', 'api']).meta({ id: 'AppBuildTrigger' });

export const Extract_AppVersionGitRefType_branch_tag_commitSchema = z
    .enum(['branch', 'tag', 'commit'])
    .meta({ id: 'Extract_AppVersionGitRefType_branch_tag_commit' });

export const StartAppBuildResponseSchema = z
    .strictObject({
        workflow_id: z.string(),
        run_id: z.string(),
        app_id: z.string(),
        version_id: z.string().optional(),
        rebuild_version_record_id: z.string().optional(),
        source_ref: z.string().optional(),
        source_ref_type: Extract_AppVersionGitRefType_branch_tag_commitSchema.optional(),
    })
    .meta({ id: 'StartAppBuildResponse' });

export const AgentToolApprovalClassSchema = z
    .enum(['read_only', 'side_effecting', 'control', 'requires_confirmation'])
    .meta({
        id: 'AgentToolApprovalClass',
        description:
            'Approval behavior class for a tool exposed to agents.\n\n- `read_only`: reads or inspects state without changing Vertesia, external systems, or user-visible artifacts.\n- `side_effecting`: can create, update, delete, send, execute, schedule, or otherwise change state.\n- `control`: affects agent control flow or tool availability, not user data or external systems.\n- `requires_confirmation`: high-impact action that must ask the user even in interactive full-control mode.',
    });

export const AppDevelopmentTaskSchema = z
    .strictObject({
        id: z.string().meta({ description: 'Task slug derived from the branch name.' }),
        branch: z.string().meta({ description: 'Complete Git branch name.' }),
        source_commit: z.string().meta({ description: 'Commit currently at the branch head.' }),
        commit_date: z.string().meta({ description: 'Branch-head commit date, when available.' }).optional(),
    })
    .meta({
        id: 'AppDevelopmentTask',
        description: 'A mutable app development task represented by an `agent/*` Git branch.',
    });

export const AppInstallationProviderBindingSchema = z
    .strictObject({
        provider_key: z.string().meta({ description: 'Key from AppManifestData.oauth_providers' }),
        oauth_provider_id: z.string().meta({ description: 'MongoDB ObjectId of the created OAuth provider' }),
        oauth_provider_name: z
            .string()
            .meta({ description: 'Name of the OAuth provider at creation time (for audit/display only)' }),
    })
    .meta({
        id: 'AppInstallationProviderBinding',
        description:
            'Binding between a named OAuth provider and the OAuth provider created for it at install time. Stored on AppInstallation so the runtime can resolve the correct OAuth provider for collections that reference a shared provider via MCPToolCollectionObject.oauth_provider.',
    });

export const AppInstallationOAuthBindingSchema = z
    .strictObject({
        collection_id: z.string().meta({
            description:
                'Stable collection identifier: MCPToolCollectionObject.id for new manifests. Legacy installations may still contain a name-based fallback value.',
        }),
        oauth_provider_id: z.string().meta({
            description:
                'MongoDB ObjectId of the OAuth provider in this project. Used for ID-based lookups (rename-proof).',
        }),
        oauth_provider_name: z.string().meta({
            description:
                'Name of the OAuth provider at creation time. Used by the workflow token path (getMCPClient → remoteMcpConnections.getToken) which looks up by name.',
        }),
    })
    .meta({
        id: 'AppInstallationOAuthBinding',
        description:
            'Binding between an MCP collection and an OAuth provider created at install time. Stored on AppInstallation so the runtime can look up the correct OAuth provider by ID, independent of manifest oauth_provider references (which may change).',
    });

export const OAuthClientCredentialsSchema = z
    .strictObject({
        client_id: z.string().optional(),
        client_secret: z.string().optional(),
        scopes: z.array(z.string()).optional(),
    })
    .meta({ id: 'OAuthClientCredentials' });

export const AppPackageScopeSchema = z
    .enum([
        'ui',
        'tools',
        'interactions',
        'types',
        'processes',
        'views',
        'templates',
        'dashboards',
        'settings',
        'widgets',
        'activities',
        'hooks',
        'subscriptions',
        'all',
    ])
    .meta({ id: 'AppPackageScope' });

export const AppInspectionCapabilityReportSchema = z
    .strictObject({
        capability: AppPackageScopeSchema,
        declared: z
            .boolean()
            .meta({ description: "True when the manifest's `capabilities` array declares this capability." }),
        exposed_ids: z
            .array(z.string())
            .meta({ description: 'The local ids the promoted package actually serves for this capability.' }),
        exposed_count: z.number().meta({ description: 'Convenience count of `exposed_ids`.' }),
    })
    .meta({
        id: 'AppInspectionCapabilityReport',
        description:
            "Per-capability report of what an app's promoted package actually exposes, compared against what its manifest declares.",
    });

export const AppScaffoldProgressStatusSchema = z
    .enum(['queued', 'reserving', 'scaffolding', 'pushing', 'building', 'completed', 'failed'])
    .meta({ id: 'AppScaffoldProgressStatus' });

export const AppRepoTreeEntrySchema = z
    .strictObject({
        name: z.string().meta({ description: 'File or directory name (last path segment).' }),
        path: z.string().meta({ description: 'Path relative to the repo root.' }),
        type: z
            .enum(['blob', 'tree'])
            .meta({ description: 'Whether the entry is a file (`blob`) or a directory (`tree`).' }),
    })
    .meta({
        id: 'AppRepoTreeEntry',
        description: 'One entry in an app git-repo directory listing (see  {@link  AppRepoTree } ).',
    });

export const AppRepoRefSchema = z
    .strictObject({
        name: z.string().meta({ description: 'Short ref name (e.g. `main`, `v1.0.0`).' }),
        commit: z
            .string()
            .meta({ description: 'Commit hash the ref points at (annotated tags are peeled to their commit).' }),
        commit_subject: z
            .string()
            .meta({ description: 'First line of the commit message, when available.' })
            .optional(),
        commit_date: z.string().meta({ description: 'Commit date as an ISO-8601 string, when available.' }).optional(),
        commit_author: z.string().meta({ description: 'Commit author name, when available.' }).optional(),
    })
    .meta({ id: 'AppRepoRef', description: 'A branch or tag in an app git repo, resolved to its latest commit.' });

export const AppRepoCommitSchema = z
    .strictObject({
        commit: z.string().meta({ description: 'Full commit SHA.' }),
        message: z.string().meta({ description: 'Complete commit message.' }),
        author: z.string().meta({ description: 'Commit author name, when available.' }).optional(),
        date: z.string().meta({ description: 'Commit author date as an ISO-8601 string, when available.' }).optional(),
    })
    .meta({ id: 'AppRepoCommit', description: 'One commit that inserted or changed a file in an app git repository.' });

export const AgentRunTypeSchema = z
    .enum(['api', 'schedule', 'event_subscription'])
    .meta({ id: 'AgentRunType', description: 'How the agent run was created.' });

export const EventRefSchema = z
    .strictObject({
        event_id: z.string(),
        root_event_id: z.string(),
        caused_by_event_id: z.string().optional(),
        hop_count: z.number(),
        event_category: EventCategorySchema,
        action: z.string(),
        resource_type: z.string(),
        resource_id: z.string(),
        account_id: z.string().nullable(),
        project_id: z.string().nullable(),
        tenant_id: z.string().nullable(),
    })
    .meta({ id: 'EventRef' });

export const InCodeTypeRefSchema = z
    .strictObject({
        ref_type: z.literal('incode'),
        id: z.string().meta({
            description: 'Namespaced identifier for in-code types (e.g. "sys:Invoice", "app:myapp:Contract")',
        }),
        name: z.string(),
        default_view: z
            .enum(['auto', 'text', 'pdf', 'image', 'properties'])
            .meta({
                description:
                    "Display hint from the type's intake policy (`intake.default_view`). Enriched by the API on single-object reads so clients can pick the initial view without fetching the type. Absent on list responses and older servers.",
            })
            .optional(),
    })
    .meta({ id: 'InCodeTypeRef' });

export const StoredTypeRefSchema = z
    .strictObject({
        ref_type: z.literal('stored'),
        id: z.string().meta({ description: 'MongoDB ObjectId string for stored types' }),
        name: z.string(),
        default_view: z
            .enum(['auto', 'text', 'pdf', 'image', 'properties'])
            .meta({
                description:
                    "Display hint from the type's intake policy (`intake.default_view`). Enriched by the API on single-object reads so clients can pick the initial view without fetching the type. Absent on list responses and older servers.",
            })
            .optional(),
    })
    .meta({ id: 'StoredTypeRef' });

export const ConversationActivityStateSchema = z.enum(['working', 'idle']).meta({ id: 'ConversationActivityState' });

export const AgentRunStatusSchema = z
    .enum(['created', 'running', 'completed', 'failed', 'cancelled'])
    .meta({ id: 'AgentRunStatus', description: 'Status of an agent run through its lifecycle.' });

export const RunKindSchema = z.enum(['agent', 'process']).meta({
    id: 'RunKind',
    description: 'Internal discriminator key for documents stored in the agent_runs collection.',
});

export const RunTypeSchema = z
    .enum(['autonomous', 'supervised', 'programmatic'])
    .meta({ id: 'RunType', description: 'Public-facing runtime mode.' });

export const AppBuildProgressStatusSchema = z
    .enum(['queued', 'resolving', 'building', 'completed', 'failed'])
    .meta({ id: 'AppBuildProgressStatus' });

export const DeleteAppVersionResponseSchema = z
    .strictObject({
        id: z.string(),
        app_id: z.string(),
        version_id: z.string(),
        storage_prefix: z.string().optional(),
        deleted: z.boolean(),
        warnings: z.array(z.string()),
    })
    .meta({ id: 'DeleteAppVersionResponse' });

export const AppDeleteSummarySchema = z
    .strictObject({
        confirmed: z.boolean().meta({
            description:
                'Whether `?confirm=true` was sent. Without it the endpoint reports what WOULD be removed and ' +
                'deletes nothing — `deleted` stays false.',
        }),
        app_id: z.string(),
        app_name: z.string(),
        versions: z.number().meta({ description: 'AppVersion records the cascade covers.' }),
        installations: z.number().meta({ description: 'AppInstallation records the cascade covers.' }),
        storage_prefix: z.string(),
        git_repo_url: z.string().optional(),
        deleted: z.boolean().meta({
            description: 'Whether the app record itself was removed. False for a dry run.',
        }),
        warnings: z.array(z.string()).meta({
            description:
                'Cascade steps that failed without aborting the deletion. Credential cleanup is NOT among them — ' +
                'a failed API key purge fails the request outright and keeps the app row.',
        }),
    })
    .meta({
        id: 'AppDeleteSummary',
        description:
            'Result of `DELETE /apps/:id`. Doubles as the dry-run preview: without `?confirm=true` the same ' +
            'shape comes back with `deleted: false` describing what the cascade would remove.',
    });

export const AppDeleteQuerySchema = z
    .strictObject({
        confirm: z
            .boolean()
            .meta({
                description:
                    'Set to true to delete the app. When omitted or false this is a dry run: nothing is removed, ' +
                    'and the response describes what the cascade would remove.',
            })
            .optional(),
    })
    .meta({ id: 'AppDeleteQuery' });

export const CreateAppRepoBranchRequestSchema = z
    .strictObject({
        // Both are trimmed, and a blank one is refused.
        name: z.string().regex(/\S/).meta({ description: 'The new branch name.' }),
        source_ref: z
            .string()
            .regex(/\S/)
            .meta({ description: 'The existing branch, tag or commit the new branch starts from.' }),
    })
    .meta({
        id: 'CreateAppRepoBranchRequest',
        description: 'Request to create a branch from an existing branch, tag, or commit.',
    });

export const AppRepoBranchSchema = z
    .strictObject({
        name: z.string(),
        commit: z.string(),
        source_ref: z.string(),
    })
    .meta({ id: 'AppRepoBranch', description: 'A newly created app repository branch.' });

export const AppRepoDocumentCommitSchema = z
    .strictObject({
        ref: z.string().meta({ description: 'Updated branch name.' }),
        previous_commit: z.string().meta({ description: 'Branch HEAD before the commit.' }),
        commit: z.string().meta({ description: 'Newly created commit SHA.' }),
        paths: z.array(z.string()).meta({ description: 'Repository paths changed by the commit.' }),
    })
    .meta({
        id: 'AppRepoDocumentCommit',
        description: 'Result of committing one or more uploaded documents to an app repository.',
    });

export const AppVersionGitSourceSchema = z
    .strictObject({
        url: z.string().optional(),
        remote: z.string().optional(),
        ref: z
            .string()
            .meta({
                description:
                    'The source ref that should be used to reproduce this version. Immutable app versions use the exact commit SHA rather than a mutable branch or tag.',
            })
            .optional(),
        ref_type: AppVersionGitRefTypeSchema.optional(),
        branch: z.string().optional(),
        tag: z.string().optional(),
        commit: z.string().optional(),
        dirty: z.boolean().optional(),
        pushed: z.boolean().optional(),
        push_warning: z.string().optional(),
    })
    .meta({ id: 'AppVersionGitSource' });

export const AppGithubRepositoryCreationSchema = z
    .strictObject({
        name: z
            .string()
            .trim()
            .min(1)
            .max(100)
            .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
            .meta({ description: 'Name of the empty GitHub repository to create in the verified installation.' }),
        private: z
            .boolean()
            .optional()
            .meta({ description: 'Create a private repository. Defaults to true when omitted.' }),
    })
    .meta({ id: 'AppGithubRepositoryCreation' });

export const StartAppScaffoldRequestSchema = z
    .strictObject({
        app_id: z.string().meta({
            description: 'Package name for the new app to create and scaffold. This is not the id of an existing app.',
        }),
        title: z.string().optional(),
        description: z.string().optional(),
        modules: z.array(AppScaffoldModuleSchema).optional(),
        oauth_scopes: z
            .array(z.string())
            .optional()
            .meta({
                description:
                    'The permissions the new app is allowed (its OAuth scopes), held by its app record. Defaults ' +
                    'to sign-in only (openid, profile, offline_access), plus content:read when the ' +
                    'app is built from a description or a development task and the caller may allow it: a Studio ' +
                    'session of a user who holds content:read, or an OAuth sign-in holding both app:manage and ' +
                    'content:read. The response says which scopes the app got. Existing apps keep theirs.',
            }),
        appgen_package_spec: z
            .string()
            .regex(APPGEN_PACKAGE_SPEC_PATTERN)
            .meta({
                description:
                    'Optional Vertesia SDK version or package track for this scaffold. Overrides the deployment default.',
            })
            .optional(),
        create_version: z
            .boolean()
            .meta({
                description: 'Start an initial app version build after the source has been pushed. Defaults to true.',
            })
            .optional(),
        development_task: AppScaffoldDevelopmentTaskRequestSchema.optional().meta({
            description:
                'Start the first development task once the source is pushed, building what the description asks ' +
                'for. Omit to only scaffold the template.',
        }),
        source_mode: AppScaffoldSourceModeSchema.optional().meta({
            description:
                'Explicit source setup behavior for external repositories. Omit to retain the legacy automatic behavior.',
        }),
        source: AppSourceConfigSchema.optional().meta({
            description:
                'Source repository to bind to the app. Omit to create and scaffold a Vertesia-managed repository.',
        }),
        github_connection_id: z.string().optional().meta({
            description: 'Short-lived proof that the current user verified the selected GitHub installation.',
        }),
        github_repository_creation: AppGithubRepositoryCreationSchema.optional().meta({
            description:
                'Create an empty repository in the verified GitHub installation before generating the app source.',
        }),
    })
    .meta({ id: 'StartAppScaffoldRequest' });

export const AppGithubSourceTokenSchema = z
    .object({
        token: z.string().min(1).meta({
            description:
                'Secret repository-scoped GitHub App user token with contents:write and metadata:read permissions. Do not log or cache it.',
        }),
        expires_at: z.string().meta({
            format: 'date-time',
            description: 'Expiry of the scoped credential supplied by GitHub. Use this timestamp when renewing.',
        }),
        repository: z.string().meta({ description: 'Verified owner/name repository bound to the target app.' }),
        repository_url: z.string().meta({ format: 'uri', description: 'HTTPS clone URL without credentials.' }),
        default_branch: z.string().optional(),
    })
    .meta({ id: 'AppGithubSourceToken' });

export const AppGithubConfigurationSchema = z
    .strictObject({
        enabled: z.boolean(),
        app_slug: z.string().optional(),
        install_url: z.string().optional(),
        relay_url: z.string().optional(),
    })
    .meta({ id: 'AppGithubConfiguration' });

export const AppGithubAuthorizationQuerySchema = z
    .strictObject({
        app_id: z.string().trim().min(1).optional().meta({
            description:
                'Existing app ID or name. Authorizes and stores the connection in its development project; omitted when creating a new app in the selected project.',
        }),
    })
    .meta({ id: 'AppGithubAuthorizationQuery' });

export const StartAppGithubAuthorizationResponseSchema = z
    .strictObject({ authorization_url: z.string() })
    .meta({ id: 'StartAppGithubAuthorizationResponse' });

export const ExchangeAppGithubAuthorizationRequestSchema = z
    .strictObject({ code: z.string(), state: z.string() })
    .meta({ id: 'ExchangeAppGithubAuthorizationRequest' });

export const AppGithubRepositoriesQuerySchema = z
    .strictObject({
        connection_id: z.string().trim().min(1),
        installation_id: z.string().trim().min(1),
    })
    .meta({ id: 'AppGithubRepositoriesQuery' });

export const AppGithubInstallationSchema = z
    .strictObject({
        id: z.string(),
        account_login: z.string(),
        account_type: z.string().optional(),
        repository_selection: z.enum(['all', 'selected']),
    })
    .meta({ id: 'AppGithubInstallation' });

export const AppGithubAccountSchema = z
    .strictObject({
        login: z.string(),
        account_type: z.string(),
        avatar_url: z.string().optional(),
    })
    .meta({ id: 'AppGithubAccount' });

export const ExchangeAppGithubAuthorizationResponseSchema = z
    .strictObject({
        connection_id: z.string(),
        installations: z.array(AppGithubInstallationSchema),
        accounts: z.array(AppGithubAccountSchema),
        user_connection_id: z.string().optional(),
        github_login: z.string().optional(),
    })
    .meta({ id: 'ExchangeAppGithubAuthorizationResponse' });

export const AppGithubUserConnectionSchema = z
    .strictObject({
        id: z.string(),
        github_id: z.string(),
        login: z.string(),
    })
    .meta({ id: 'AppGithubUserConnection' });

export const AppGithubConnectionStatusSchema = z
    .strictObject({
        connections: z.array(AppGithubUserConnectionSchema),
        selected_connection_id: z.string().optional(),
        can_read: z.boolean(),
        can_write: z.boolean(),
        access_error: z.string().optional(),
    })
    .meta({ id: 'AppGithubConnectionStatus' });

export const SelectAppGithubConnectionRequestSchema = z
    .strictObject({
        connection_id: z.string().regex(/^[a-fA-F0-9]{24}$/),
    })
    .meta({ id: 'SelectAppGithubConnectionRequest' });

export const AppGithubRepositorySchema = z
    .strictObject({
        name: z.string(),
        full_name: z.string(),
        private: z.boolean(),
        default_branch: z.string(),
        html_url: z.string(),
    })
    .meta({ id: 'AppGithubRepository' });

export const AppGithubRepositoryListSchema = z
    .strictObject({ repositories: z.array(AppGithubRepositorySchema) })
    .meta({ id: 'AppGithubRepositoryList' });

export const AppGithubRepositorySetupQuerySchema = z
    .strictObject({
        connection_id: z.string().trim().min(1),
        installation_id: z.string().trim().min(1),
        repository: z.string().trim().min(1),
        branch: z.string().trim().min(1),
    })
    .meta({ id: 'AppGithubRepositorySetupQuery' });

export const AppGithubBranchStateSchema = z
    .strictObject({
        name: z.string(),
        exists: z.boolean(),
        empty: z.boolean(),
    })
    .meta({ id: 'AppGithubBranchState' });

export const AppGithubRepositorySetupSchema = z
    .strictObject({
        default_branch: z.string(),
        branches: z.array(z.string()),
        selected_branch: AppGithubBranchStateSchema,
    })
    .meta({
        id: 'AppGithubRepositorySetup',
        description: 'Branch choices and write-safety state for a verified GitHub repository.',
    });

export const StartAppDevelopmentTaskRequestSchema = z
    .strictObject({
        prompt: z.string().min(1).meta({
            description:
                'Development request passed to the App Builder parent. It also sees the description of the app.',
        }),
        environment: z
            .string()
            .min(1)
            .optional()
            .meta({
                description:
                    "Execution environment id for the App Builder run. Defaults to the project's agent default, as " +
                    'Studio and the CLI choose it.',
            }),
        model: z
            .string()
            .min(1)
            .optional()
            .meta({
                description:
                    "Model id for the App Builder run. Defaults to the project's agent default model, or to the default " +
                    'model of the environment given.',
            }),
        build_version: z
            .boolean()
            .meta({ description: 'Create one immutable app version after validation. Defaults to false.' })
            .optional(),
        budget: AgentBudgetConfigurationSchema.meta({
            description:
                "Token budget for the whole task, shared by the App Builder run and every step of its development process. Field-wise it overrides the project's `configuration.agent.budget`; `limit_tokens` <= 0 runs the task without a budget.",
        }).optional(),
        tool_approval_mode: AgentToolApprovalModeSchema.meta({
            description:
                'How the App Builder run approves side-effecting tool actions. Defaults to the platform default for ' +
                'interactive runs; it can be changed while the run is open.',
        }).optional(),
    })
    .meta({ id: 'StartAppDevelopmentTaskRequest' });

export const StartAppBuildRequestSchema = z
    .strictObject({
        source_ref: z
            .string()
            .meta({
                description:
                    'Source branch, tag, or commit to build. When omitted, the app source configuration chooses its default branch.',
            })
            .optional(),
        source_ref_type: Extract_AppVersionGitRefType_branch_tag_commitSchema.optional(),
        trigger: AppBuildTriggerSchema.optional(),
        target: AppVersionTargetSchema.optional(),
        title: z.string().optional(),
        description: z.string().optional(),
    })
    .meta({ id: 'StartAppBuildRequest' });

const openObjectSchema: z.ZodType<Record<string, unknown>> = z
    .any()
    .meta({ type: 'object', additionalProperties: true });

export const AgentToolDefinitionSchema = z
    .strictObject({
        name: z.string(),
        description: z.string().optional(),
        // `z.looseObject({})` emits `additionalProperties: {}`; the derived spelling of this same
        // component publishes `true`. They accept identical values, but the name is still derived
        // through `AppPackage`, so this reproduces the published form exactly.
        input_schema: openObjectSchema,
        output_schema: openObjectSchema
            .meta({
                description:
                    'Optional MCP outputSchema advertised by the provider for its structuredContent payload. Execution adapters may expose results differently.',
            })
            .optional(),
        url: z
            .string()
            .meta({
                description:
                    'The tool execution URL. It can be an absolute URL or a path in which case the URL is obtained using the base URL of the tool server API. Ex: http://tool-server.com/api/ Example of relative URLs: "tools/my-tool-collection" or "/api/tools/my-tool-collection"',
            })
            .optional(),
        category: z.string().meta({ description: 'The tool category if any - for UI purposes.' }).optional(),
        default: z
            .boolean()
            .meta({
                description:
                    'Whether this tool is available by default.\n- true/undefined: Tool is always available to agents\n- false: Tool is only available when enabled by a skill via `tools`',
            })
            .optional(),
        tools: z
            .array(z.string())
            .meta({
                description:
                    'For skill tools (`learn_*`): the tool names this skill enables when called. Matches the `tools:` key used in SKILL.md frontmatter and built-in skill definitions — one name across the whole stack.',
            })
            .optional(),
        annotations: MCPToolAnnotationsSchema.meta({
            description: 'MCP tool annotations providing hints about tool behavior and safety.',
        }).optional(),
        approval_class: AgentToolApprovalClassSchema.meta({
            description:
                'Approval classification used by interactive agent approval modes. Use `requires_confirmation` for actions that must prompt even in full-control mode.',
        }).optional(),
        required_secrets: z
            .array(z.string())
            .meta({
                description:
                    'Names of the project tool secrets this tool reads from `metadata.secrets`. Only these are sent ' +
                    'to it, and a call is refused before it is sent while one of them is missing or not shared with ' +
                    'the app.',
            })
            .optional(),
    })
    .meta({
        id: 'AgentToolDefinition',
        description: 'Tool definition with optional activation control for agent exposure.',
    });

export const AppDevelopmentTaskListSchema = z
    .strictObject({
        default_branch: z.string().meta({ description: 'Repository default branch, when resolvable.' }).optional(),
        tasks: z.array(AppDevelopmentTaskSchema),
    })
    .meta({
        id: 'AppDevelopmentTaskList',
        description: 'Git-backed development tasks and the branch used for new tasks by default.',
    });

// `AppInstallation` itself stays derived for now, and so do the two install slots that return it.
// `AppInstallationWithManifest`, `AppInstallationListEntry` and `OrphanedAppInstallation` are all
// declared as `Omit<AppInstallation, 'manifest'>`, and the scanner cannot read members off a type
// that is an alias of a schema — it sees the canonical name and stops. Those three are blocked on the
// manifest anyway, so all four convert together once `JSONSchema.type` is settled.

export const OAuthClientCredentialsMapSchema = z
    .object({})
    .catchall(OAuthClientCredentialsSchema)
    .meta({ id: 'OAuthClientCredentialsMap' });

export const AppOAuthCollectionParamsSchema = OAuthClientCredentialsMapSchema.meta({ id: 'AppOAuthCollectionParams' });

export const McpApiKeyCredentialSchema = z
    .strictObject({
        // Matches SetMcpApiKeyRequest, including the `\S` pattern — see the note there on why the
        // trim alone does not survive into the AJV-enforced JSON Schema.
        api_key: z
            .string()
            .trim()
            .min(1)
            .regex(/\S/, 'API key must not be blank')
            .meta({
                description:
                    'The key the installer holds for this collection. Surrounding whitespace is stripped. Stored ' +
                    'encrypted in the installing project and never returned.',
            }),
    })
    .meta({ id: 'McpApiKeyCredential' });

export const AppApiKeyCollectionParamsSchema = z
    .object({})
    .catchall(McpApiKeyCredentialSchema)
    .meta({ id: 'AppApiKeyCollectionParams' });

export const AppInspectionIssueSchema = z
    .strictObject({
        severity: z.enum(['error', 'warning']),
        capability: AppPackageScopeSchema.meta({
            description: "The capability this issue relates to, when applicable (e.g. 'types').",
        }).optional(),
        code: z.string().meta({
            description:
                "Stable machine code, e.g. 'capability_declared_but_empty', 'endpoint_unreachable', 'not_installed'.",
        }),
        message: z
            .string()
            .meta({ description: 'Human-readable explanation, safe to surface to the model and the UI.' }),
    })
    .meta({
        id: 'AppInspectionIssue',
        description: "A single diagnostic produced while inspecting an app's registration state.",
    });

export const AppScaffoldProgressSchema = z
    .strictObject({
        status: AppScaffoldProgressStatusSchema,
        step: z.string(),
        app_id: z.string().optional(),
        app_record_id: z.string().optional(),
        installation_id: z.string().optional(),
        git_url: z.string().optional(),
        files: z.number().optional(),
        initial_version_build: StartAppBuildResponseSchema.optional(),
        development_task: AppScaffoldDevelopmentTaskSchema.optional(),
        error: z.string().optional(),
        error_details: z.array(z.string()).optional(),
        next_step: z
            .string()
            .meta({
                description:
                    'When the scaffold failed: whether it can be retried and how, in plain words. Absent from older servers.',
            })
            .optional(),
        updated_at: z.string(),
    })
    .meta({ id: 'AppScaffoldProgress' });

export const AppRepoTreeSchema = z
    .strictObject({
        ref: z
            .string()
            .meta({ description: 'The ref the listing was read at (empty/undefined = default branch / HEAD).' })
            .optional(),
        prefix: z
            .string()
            .meta({ description: 'The directory prefix that was listed (empty = repo root).' })
            .optional(),
        entries: z.array(AppRepoTreeEntrySchema),
    })
    .meta({ id: 'AppRepoTree', description: 'A non-recursive listing of an app git repo directory at a given ref.' });

export const AppRepoRefsSchema = z
    .strictObject({
        default_branch: z
            .string()
            .meta({ description: "The repository's default branch (HEAD target), when resolvable." })
            .optional(),
        branches: z.array(AppRepoRefSchema),
        tags: z.array(AppRepoRefSchema),
    })
    .meta({ id: 'AppRepoRefs', description: 'The branches and tags of an app git repo (see  {@link  AppRepoRef } ).' });

export const AppRepoCommitsSchema = z
    .strictObject({
        ref: z
            .string()
            .meta({
                description: 'Ref from which history traversal started (empty/undefined = default branch / HEAD).',
            })
            .optional(),
        path: z
            .string()
            .meta({ description: 'File path relative to the repository root, when history was filtered to a file.' })
            .optional(),
        commits: z.array(AppRepoCommitSchema).meta({ description: 'Commits ordered newest first.' }),
        next_cursor: z
            .string()
            .meta({ description: 'Pass this cursor to retrieve the next page. Absent when history is exhausted.' })
            .optional(),
    })
    .meta({
        id: 'AppRepoCommits',
        description: 'Commit history in an app git repository, optionally filtered to a file.',
    });

export const ContentObjectTypeRefSchema = z
    .discriminatedUnion('ref_type', [StoredTypeRefSchema, InCodeTypeRefSchema])
    .meta({ id: 'ContentObjectTypeRef' });

export const AppBuildProgressSchema = z
    .strictObject({
        status: AppBuildProgressStatusSchema,
        step: z.string(),
        app_id: z.string().optional(),
        version_id: z.string().optional(),
        source_ref: z.string().optional(),
        source_ref_type: Extract_AppVersionGitRefType_branch_tag_commitSchema.optional(),
        source_commit: z.string().optional(),
        file_count: z.number().optional(),
        app_url: z.string().optional(),
        error: z.string().optional(),
        updated_at: z.string(),
    })
    .meta({ id: 'AppBuildProgress' });

export const AppVersionStorageSchema = z
    .strictObject({
        tenant_id: z.string().optional(),
        app_prefix: z.string().optional(),
        artifacts_prefix: z.string().optional(),
        source_archive: z.string().optional(),
        source_git: AppVersionGitSourceSchema.optional(),
        build_prefix: z.string().optional(),
        manifest_path: z.string().optional(),
        service_archive: z.string().optional(),
        live_metadata_path: z.string().optional(),
    })
    .meta({ id: 'AppVersionStorage' });

export const AppToolCollectionSchema = z
    .strictObject({
        name: z.string().meta({ description: 'The collection name' }),
        collection_id: z.string().optional(),
        description: z.string().meta({ description: 'Optional collection description' }).optional(),
        tools: z.array(AgentToolDefinitionSchema).meta({ description: 'the tools provided by this collection' }),
    })
    .meta({ id: 'AppToolCollection', description: 'A description of the tools provided by an app' });

export const AppOAuthProviderParamsSchema = OAuthClientCredentialsMapSchema.meta({ id: 'AppOAuthProviderParams' });

export const AppInspectionResultSchema = z
    .strictObject({
        app_id: z.string(),
        name: z.string(),
        version: z.string().optional(),
        endpoint: z
            .string()
            .meta({ description: 'The resolved package endpoint for the current environment, if any.' })
            .optional(),
        endpoint_reachable: z
            .boolean()
            .meta({ description: 'True when the package endpoint responded to the capability probe.' }),
        installed: z.boolean().meta({ description: 'True when the app is installed in the current project.' }),
        access_control: z.string().optional(),
        capabilities: z
            .array(AppPackageScopeSchema)
            .meta({ description: 'The capabilities declared on the manifest.' }),
        package: z
            .array(AppInspectionCapabilityReportSchema)
            .meta({ description: 'What the promoted package exposes, per capability.' }),
        issues: z
            .array(AppInspectionIssueSchema)
            .meta({ description: 'Diagnostics — errors and warnings about the registration state.' }),
        probe_error: z
            .string()
            .meta({ description: 'Populated when the package probe itself failed (endpoint error/unreachable).' })
            .optional(),
    })
    .meta({
        id: 'AppInspectionResult',
        description:
            "Result of inspecting an app's registration: the resolved manifest state, what the promoted package actually exposes per capability, and diagnostics. This is the ground truth used by the `app_inspect_registration` agent tool and the Build › App inspection UI to verify what is registered vs declared, instead of inferring it from failed object/import calls.",
    });

export const AppVersionRecordSchema = z
    .strictObject({
        id: z.string(),
        account: z.string(),
        project: z.string(),
        app: z.string().optional(),
        app_id: z.string(),
        app_name: z.string(),
        version_id: z.string(),
        kind: AppVersionKindSchema,
        state: AppVersionStateSchema,
        promoted: z.boolean().optional(),
        aliases: z
            .array(AppDeploymentAliasSchema)
            .meta({ description: 'Deployment aliases that currently resolve to this immutable version.' })
            .optional(),
        target: AppVersionTargetSchema.optional(),
        agent_run_id: z.string().optional(),
        development_task_id: z
            .string()
            .meta({ description: 'Development task that produced this version, when built by the app assistant.' })
            .optional(),
        build_workflow_id: z.string().meta({ description: 'Temporal workflow that produced this version.' }).optional(),
        build_workflow_run_id: z.string().meta({ description: 'Temporal run that produced this version.' }).optional(),
        sandbox_id: z.string().optional(),
        title: z.string().optional(),
        description: z.string().optional(),
        storage: AppVersionStorageSchema.optional(),
        source_commit: z
            .string()
            .meta({ description: 'Exact Git commit used to build this immutable version.' })
            .optional(),
        urls: AppVersionUrlsSchema.optional(),
        manifest: z.looseObject({}).optional(),
        files: z.array(z.string()).optional(),
        file_count: z.number().optional(),
        source_file_count: z.number().optional(),
        screenshot_artifact: z.string().optional(),
        checks: z.array(z.string()).optional(),
        created_by: z
            .string()
            .meta({
                description:
                    "Who recorded the version, as a principal reference. For a build an agent ran on a user's " +
                    "behalf, that user. Older versions may hold the build agent's token ref " +
                    'instead, which names that user after its fourth `:`.',
            })
            .optional(),
        updated_by: z
            .string()
            .meta({
                description:
                    'Who last changed the version record (a promotion, for example), as a principal reference. ' +
                    'Absent when no change was attributed.',
            })
            .optional(),
        created_at: z.string(),
        updated_at: z.string(),
        built_at: z.string().optional(),
        checked_at: z.string().optional(),
        expires_at: z.string().optional(),
    })
    .meta({ id: 'AppVersionRecord' });

export const CreateAppVersionLaunchRequestSchema = z
    .strictObject({
        target_project_id: z
            .string()
            .meta({
                description:
                    'Project in the source account where the app is already installed and the temporary version will run. Defaults to the current project.',
            })
            .optional(),
        settings: z
            .looseObject({})
            .meta({ description: 'Temporary app installation settings used only by this version launch.' }),
    })
    .meta({
        id: 'CreateAppVersionLaunchRequest',
        description: 'Creates a short-lived launch of one immutable app version with temporary installation settings.',
    });

export const CreateAppVersionLaunchResponseSchema = z
    .strictObject({
        version_launch_id: z.string(),
        version_selector: z.string(),
        app_url: z.string(),
    })
    .meta({
        id: 'CreateAppVersionLaunchResponse',
        description: 'Opaque launch selector and App Gateway URL for an advanced app-version launch.',
    });

export const AppVersionLaunchTargetSchema = z
    .strictObject({
        project: ProjectRefSchema,
        installation_id: z.string(),
        settings: z
            .looseObject({})
            .meta({ description: 'Current settings of the app installation in the target project.' }),
    })
    .meta({
        id: 'AppVersionLaunchTarget',
        description: 'A user-accessible project where this app version may be launched temporarily.',
    });

export const AppVersionLaunchTargetArraySchema = z
    .array(AppVersionLaunchTargetSchema)
    .meta({ id: 'AppVersionLaunchTargetArray' });

export const AgentRunSearchHitSchema = z
    .strictObject({
        id: z.string().meta({ description: 'Agent run ID' }),
        score: z.number().meta({ description: 'Relevance score' }),
        interaction: z.string().meta({ description: 'Interaction ID' }).optional(),
        run_type: RunTypeSchema.meta({ description: 'Public-facing runtime mode' }).optional(),
        run_kind: RunKindSchema.meta({ description: 'Internal run discriminator' }).optional(),
        interaction_name: z.string().meta({ description: 'Human-readable interaction name' }).optional(),
        status: AgentRunStatusSchema.meta({ description: 'Current status' }),
        activity_state: ConversationActivityStateSchema.meta({
            description: 'Whether the agent is currently working or idle',
        }).optional(),
        started_at: z.string().meta({ description: 'When the run started' }),
        completed_at: z.string().meta({ description: 'When the run completed' }).optional(),
        started_by: z.string().meta({ description: 'Who started the run' }),
        title: z.string().meta({ description: 'Conversation title' }).optional(),
        topic: z.string().meta({ description: 'Conversation topic' }).optional(),
        lessons_learned: z.array(z.string()).meta({ description: 'Lessons learned from the conversation' }).optional(),
        tags: z.array(z.string()).meta({ description: 'Tags' }).optional(),
        categories: z.array(z.string()).meta({ description: 'Categories' }).optional(),
        interactive: z.boolean().meta({ description: 'Whether the agent accepts user input' }),
        collection_id: z.string().meta({ description: 'Collection ID' }).optional(),
        content_type: ContentObjectTypeRefSchema.meta({ description: 'Content type' }).optional(),
        tool_names: z.array(z.string()).meta({ description: 'Tools configured for this run' }).optional(),
        schedule_id: z.string().meta({ description: 'Schedule ID (if schedule-triggered)' }).optional(),
        event_subscription_id: z
            .string()
            .meta({ description: 'Event subscription ID (if event-triggered)' })
            .optional(),
        event_ref: EventRefSchema.meta({ description: 'Event reference (if event-triggered)' }).optional(),
        source_type: AgentRunTypeSchema.meta({ description: 'How the run was created' }).optional(),
        type: AgentRunTypeSchema.meta({
            description: 'Deprecated: Use source_type for creation source and run_type for runtime mode.',
            deprecated: true,
            'x-deprecated-message': 'Use source_type for creation source and run_type for runtime mode.',
        }).optional(),
        created_at: z.string().meta({ description: 'Created timestamp' }),
        updated_at: z.string().meta({ description: 'Updated timestamp' }),
    })
    .meta({ id: 'AgentRunSearchHit', description: 'A single search hit from Elasticsearch.' });

export const UpsertAppVersionRequestSchema = z
    .strictObject({
        // The route casts it to an ObjectId; an empty value is no record.
        record_id: z
            .string()
            .regex(OPTIONAL_OBJECT_ID_PATTERN)
            .meta({
                description:
                    'Existing version record to update in place, used by reproducible rebuilds, as 24 hexadecimal characters.',
            })
            .optional(),
        app: z.string().optional(),
        // Both are trimmed and refused when blank, so a whitespace-only value is refused here too.
        app_id: z.string().regex(/\S/),
        app_name: z.string().optional(),
        version_id: z.string().regex(/\S/),
        kind: AppVersionKindSchema,
        state: AppVersionStateSchema.optional(),
        target: AppVersionTargetSchema.optional(),
        agent_run_id: z.string().optional(),
        development_task_id: z
            .string()
            .meta({ description: 'Development task that produced this version, when built by the app assistant.' })
            .optional(),
        build_workflow_id: z.string().optional(),
        build_workflow_run_id: z.string().optional(),
        sandbox_id: z.string().optional(),
        title: z.string().optional(),
        description: z.string().optional(),
        storage: AppVersionStorageSchema.optional(),
        source_commit: z
            .string()
            .meta({ description: 'Exact Git commit used to build this immutable version.' })
            .optional(),
        urls: AppVersionUrlsSchema.optional(),
        manifest: z.looseObject({}).optional(),
        files: z.array(z.string()).optional(),
        file_count: z.number().optional(),
        source_file_count: z.number().optional(),
        screenshot_artifact: z.string().optional(),
        checks: z.array(z.string()).optional(),
        built_at: z.string().optional(),
        checked_at: z.string().optional(),
        expires_at: z.string().optional(),
    })
    .meta({ id: 'UpsertAppVersionRequest' });

export const AppInstallationPayloadSchema = z
    .strictObject({
        app_id: z.string(),
        deployment_alias: AppDeploymentAliasSchema.meta({
            description:
                "Optional stable deployment alias to follow for this installation instead of the app's promoted version.",
        }).optional(),
        instance_key: z
            .string()
            .regex(/^[a-z][a-z0-9_-]{0,31}$/)
            .optional(),
        display_name: z.string().max(120).optional().meta({
            description: 'Optional instance label. Send an empty string to clear the saved label; omit to preserve it.',
        }),
        namespace_overrides: z
            .record(
                z.string(),
                z
                    .string()
                    .max(24)
                    .regex(/^[a-z]([a-z0-9]|_[a-z0-9])*_?$/),
            )
            .optional(),
        mcp_shared_parameters: z.record(z.string(), z.string().nullable()).optional().meta({
            description:
                'Shared MCP parameter overrides. Omitted values are retained; null clears an override or restores its default.',
        }),
        mcp_parameters: z.record(z.string(), z.record(z.string(), z.string().nullable())).optional().meta({
            description:
                'Installation parameter overrides by MCP collection id. Omit to preserve; null clears an override. Secret inputs are write-only.',
        }),
        settings: z.looseObject({}).optional(),
        access_control: z
            .union([AppAccessControlSchema, z.null()])
            .meta({
                description:
                    "Per-installation override of the manifest's `access_control` policy. When provided, takes precedence over the manifest default for every access check. Sibling of `settings` — admin-controlled, not part of the app's own settings JSON.\n\nThree send-time semantics on update:  - Field omitted entirely from the payload → leave the existing override unchanged.  - Explicit `null` → clear the override, fall back to the manifest default.  - String enum → set the override to that value.\n\n(On install, the same shape applies; omit or pass `null` to use the manifest default.)",
            })
            .optional(),
        approved_scopes: z
            .array(z.string().min(1))
            .max(200)
            .meta({
                description:
                    'OAuth scopes approved by the project manager during installation. The server records the approving user and timestamp; omitted defaults to all scopes requested by the selected deployment.',
            })
            .optional(),
        oauth_params: AppOAuthCollectionParamsSchema.meta({
            description:
                'OAuth credentials for each collection, keyed by collection.id. Legacy callers may still use collection.name for older manifests. Collected from the user at install time for collections with oauth_config.required_at_install.',
        }).optional(),
        oauth_provider_params: AppOAuthProviderParamsSchema.meta({
            description:
                'OAuth credentials for named providers, keyed by the provider key from oauth_providers. Collected from the user at install time for providers with required_at_install. Separate from oauth_params to avoid key collisions between provider keys and collection ids.',
        }).optional(),
        api_key_params: AppApiKeyCollectionParamsSchema.meta({
            description:
                "API keys for auth: 'api_key' collections, keyed by collection.id. Collected from the user at " +
                'install time for collections with api_key_config.required_at_install. Each key is stored in the ' +
                "installing project's encrypted secret store, replacing any key already held for that collection.",
        }).optional(),
    })
    .meta({ id: 'AppInstallationPayload' });

export const AppDevelopmentTaskOutcomeStateSchema = z
    .enum(['in_progress', 'done', 'blocked', 'failed', 'cancelled'])
    .meta({
        id: 'AppDevelopmentTaskOutcomeState',
        description:
            'Whether the work of a development task is done, as opposed to whether a run ended. `blocked`: the work stopped before it passed its checks. `failed`: the platform ended the work with an error. Clients should show an unknown value as it is.',
    });

export const AppDevelopmentTaskVersionSchema = z
    .strictObject({
        id: z.string().meta({ description: 'Version record id, as used by `versions launch` and `versions promote`.' }),
        version_id: z.string(),
        source_commit: z.string().meta({ description: 'Commit the version was built from.' }).optional(),
        app_url: z.string().meta({ description: 'Where this version can be opened.' }).optional(),
        promoted: z.boolean().meta({ description: 'True when end users get this version.' }).optional(),
    })
    .meta({
        id: 'AppDevelopmentTaskVersion',
        description: "The version built from a development task's work.",
    });

export const AppDevelopmentTaskRetrySchema = z
    .strictObject({
        prompt: z
            .string()
            .meta({ description: 'The request the run was started with, to start it again unchanged.' })
            .optional(),
        build_version: z.boolean().meta({ description: 'Whether the run was asked to build a version.' }),
    })
    .meta({
        id: 'AppDevelopmentTaskRetry',
        description: 'How to start a development task again as it was, when the platform stopped its work.',
    });

export const AppDevelopmentTaskOutcomeSchema = z
    .strictObject({
        state: AppDevelopmentTaskOutcomeStateSchema,
        summary: z.string().meta({
            description:
                'In plain words, whether a version holds the work and where the work is saved. `state`, `reason` and `now` say the rest.',
        }),
        reason: z
            .string()
            .meta({ description: 'Why the work stopped. Always set when the state is `blocked` or `failed`.' })
            .optional(),
        now: z.string().meta({ description: 'What the work is doing now, while it is in progress.' }).optional(),
        left: z
            .array(z.string())
            .meta({ description: 'What is left before the work is done, in order, while it is in progress.' })
            .optional(),
        failed_checks: z
            .array(z.string())
            .meta({ description: 'Checks that failed the last time the checks ran, when they explain the state.' })
            .optional(),
        retry_same_request: AppDevelopmentTaskRetrySchema.meta({
            description:
                'Present when the work stopped because of the platform, not because of the request or the work (for example no workspace could be started): the task can be started again with the same request, unchanged.',
        }).optional(),
        work_commit: z
            .string()
            .meta({ description: 'The latest commit of the task branch that holds work of this task.' })
            .optional(),
        version: AppDevelopmentTaskVersionSchema.meta({
            description: 'The newest version built from `work_commit`. Absent when no version holds the latest work.',
        }).optional(),
        process_run_id: z.string().meta({ description: 'The run doing the work.' }),
        process_run_status: AgentRunStatusSchema.meta({
            description:
                'Lifecycle of the run doing the work. It says only whether that run ended, not whether the work was done: read `state` for that.',
        }),
        process_run_activity_state: ConversationActivityStateSchema.meta({
            description:
                'Whether the run doing the work, while it runs, is working or idle. An idle interactive run is waiting for the next message of the user, with its conversation open. Absent when it is not known, and from older servers.',
        }).optional(),
        updated_at: z.string().meta({ description: 'When the run doing the work last changed.' }).optional(),
    })
    .meta({
        id: 'AppDevelopmentTaskOutcome',
        description: "Whether a development task's work is done, read from the run that does the work.",
    });

export const AppDevelopmentTaskDetailsSchema = z
    .strictObject({
        id: z.string().meta({ description: 'Task slug derived from the branch name.' }),
        branch: z.string().meta({ description: 'Complete Git branch name.' }),
        source_commit: z.string().meta({ description: 'Commit currently at the branch head.' }),
        commit_date: z.string().meta({ description: 'Branch-head commit date, when available.' }).optional(),
        agent_run: AgentRunSearchHitSchema.meta({
            description:
                'Latest App Builder parent run started for this task branch. It is the conversation about the task, and can stay open after the work ended: read `task_outcome` for the work.',
        }).optional(),
        task_outcome: AppDevelopmentTaskOutcomeSchema.meta({
            description:
                'Whether the work of the latest run is done. Absent before the first run, and from older servers.',
        }).optional(),
    })
    .meta({
        id: 'AppDevelopmentTaskDetails',
        description: 'Development task details, including the latest parent assistant run when one exists.',
    });

export const AppVersionRecordArraySchema = z.array(AppVersionRecordSchema).meta({ id: 'AppVersionRecordArray' });

export const AppToolCollectionArraySchema = z.array(AppToolCollectionSchema).meta({ id: 'AppToolCollectionArray' });

// Query contracts are registry components even though the scanner expands them into parameters.

// `AppInstallationKind` has a TypeScript name and therefore gets a reusable component of its own.
export const AppInstallationKindSchema = z
    .enum(['ui', 'tools', 'all'])
    .meta({ id: 'AppInstallationKind', description: 'Which app contributions an installation listing is for.' });

// `AppListScope` has a TypeScript name and therefore gets a reusable component of its own.
export const AppListScopeSchema = z.enum(['account', 'project']).meta({
    id: 'AppListScope',
    description: 'Which apps an app listing covers.',
});

export const AppsQuerySchema = z
    .strictObject({
        scope: AppListScopeSchema.meta({
            description:
                'Restrict the listing to apps that belong to the current project — those installed ' +
                'into it or that have built versions in it. Defaults to `account`, which lists every ' +
                'app visible to the account, including the public catalog.',
        }).optional(),
    })
    .meta({ id: 'AppsQuery' });

export const AppInstallationsQuerySchema = z
    .strictObject({
        kind: AppInstallationKindSchema.meta({
            description: 'Which contributions the listing is for. Defaults to `all`.',
        }).optional(),
        available_in: AppAvailableInSchema.meta({
            description: 'Restrict to installations whose manifest declares this surface.',
        }).optional(),
    })
    .meta({ id: 'AppInstallationsQuery' });

export const AppRepoTreeQuerySchema = z
    .strictObject({
        prefix: z
            .string()
            .meta({ description: 'Directory to list, relative to the repository root. Defaults to the root.' })
            .optional(),
        ref: z.string().meta({ description: 'Branch, tag or commit. Defaults to the default branch.' }).optional(),
    })
    .meta({ id: 'AppRepoTreeQuery' });

export const AppRepoCommitsQuerySchema = z
    .strictObject({
        path: z
            .string()
            .meta({ description: 'Only list commits that changed this file, relative to the repository root.' })
            .optional(),
        ref: z
            .string()
            .meta({ description: 'Branch, tag or commit to start from. Defaults to the default branch.' })
            .optional(),
        limit: PageCountSchema.meta({ description: 'Maximum number of commits in the page.' }).optional(),
        cursor: z.string().meta({ description: 'The `next_cursor` of the previous page.' }).optional(),
    })
    .meta({ id: 'AppRepoCommitsQuery' });

export const AppRepoFileQuerySchema = z
    .strictObject({
        // Trimmed, and refused when blank.
        path: z.string().regex(/\S/).meta({ description: 'Path of the file, relative to the repository root.' }),
        ref: z.string().meta({ description: 'Branch, tag or commit. Defaults to the default branch.' }).optional(),
    })
    .meta({ id: 'AppRepoFileQuery' });

export const AppInstallationProjectsQuerySchema = z
    .strictObject({
        name: z
            .string()
            .meta({ description: 'App manifest name. At least one of `name` or `id` is required.' })
            .optional(),
        id: z
            .string()
            .meta({ description: 'App manifest id. At least one of `name` or `id` is required; it wins over `name`.' })
            .optional(),
    })
    .meta({
        id: 'AppInstallationProjectsQuery',
        description:
            'At least one of `name` or `id` identifies the app, and `id` takes precedence when both are given. ' +
            'Query parameters cannot state that rule, so the endpoint answers 400 when neither is set.',
    });

export const SystemPackageQuerySchema = z
    .strictObject({
        scope: z
            .array(AppPackageScopeSchema)
            .meta({
                description:
                    'Which capabilities to include in the returned package. Defaults to `all`. ' +
                    'Comma-joined (`?scope=ui,tools`) or repeated.',
            })
            .optional(),
    })
    .meta({ id: 'SystemPackageQuery' });

export const AppPackageQuerySchema = z
    .strictObject({
        scope: z
            .array(AppPackageScopeSchema)
            .meta({
                description:
                    'Which capabilities to include in the returned package. Defaults to `all`. ' +
                    'Comma-joined (`?scope=ui,tools`) or repeated.',
            })
            .optional(),
        deployment_alias: AppDeploymentAliasSchema.meta({
            description:
                'Resolve the package from this named deployment. Used before installation to load the selected deployment configuration.',
        }).optional(),
    })
    .meta({ id: 'AppPackageQuery' });

export const AppInstanceAvailabilitySchema = z
    .strictObject({ enabled: z.boolean() })
    .meta({ id: 'AppInstanceAvailability' });
