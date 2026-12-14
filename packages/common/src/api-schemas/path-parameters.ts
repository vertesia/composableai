import { z } from 'zod';
import { APP_DEPLOYMENT_ALIAS_PATTERN, APP_VANITY_NAME_PATTERN } from '../apps.js';

/**
 * Path parameter components: the format of each identifier a route reads from its path.
 *
 * Each component describes a family of routes and names the parameters whose format the server checks before it
 * looks anything up, answering a malformed value with a 400. A route declares one with `path: apiComponent(...)`, and
 * the published parameter then carries the format. Parameters that a malformed value sends to a lookup answering 404,
 * or that are free-form names, are left out, so their published type stays a plain string.
 */

/** A MongoDB ObjectId: 24 hexadecimal characters, the only spelling the server accepts as an identifier. */
function objectId(description: string) {
    return z
        .string()
        .regex(/^[0-9a-fA-F]{24}$/)
        .meta({ description: `${description}, as 24 hexadecimal characters.` });
}

/**
 * A reference to a capability an installed app contributes: `app:<app name>:<local id>`. Only the `app` prefix is a
 * format check: the server answers 400 without it, and looks every other value up, so a reference missing its app name
 * or local id keeps the lookup's 403 or 404.
 */
function appReference(what: string) {
    return z
        .string()
        .regex(/^app(:|$)/)
        .meta({
            description:
                `The ${what}, as \`app:<app name>:<local id>\`. Only the \`app\` prefix is checked as a format; ` +
                'a reference without an app name or local id is refused by the lookup, as forbidden or not found.',
        });
}

export const DashboardPathParamsSchema = z
    .object({
        storeId: objectId('The data store ID'),
        dashboardId: objectId('The dashboard ID'),
        versionId: objectId('The dashboard version ID'),
    })
    .partial()
    .meta({ id: 'DashboardPathParams' });

export const DataStoreImportPathParamsSchema = z
    .object({ importId: objectId('The import job ID') })
    .partial()
    .meta({ id: 'DataStoreImportPathParams' });

export const DataStoreVersionPathParamsSchema = z
    .object({ versionId: objectId('The data store version ID') })
    .partial()
    .meta({ id: 'DataStoreVersionPathParams' });

export const ContentObjectExportPathParamsSchema = z
    .object({
        exportId: objectId('The content object export ID'),
        role: z.enum(['data', 'manifest']).meta({ description: 'The export file: its data or its manifest.' }),
        // Temporal refuses a run ID that is not a UUID as an invalid argument, before looking the run up.
        runId: z
            .string()
            .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/)
            .meta({ description: 'The run ID of the export workflow, a UUID.' }),
    })
    .partial()
    .meta({ id: 'ContentObjectExportPathParams' });

export const ProcessTestRunPathParamsSchema = z
    .object({ runId: objectId('The process test run ID') })
    .partial()
    .meta({ id: 'ProcessTestRunPathParams' });

export const ProcessPathParamsSchema = z
    .object({
        processId: objectId('The process definition ID'),
        runId: objectId('The process test run ID'),
        suiteId: objectId('The process test suite ID'),
    })
    .partial()
    .meta({ id: 'ProcessPathParams' });

export const TaskPathParamsSchema = z
    .object({ taskId: objectId('The task ID') })
    .partial()
    .meta({ id: 'TaskPathParams' });

export const WorkflowRunActionPathParamsSchema = z
    .object({
        action: z
            .enum(['cancel', 'terminate'])
            .meta({ description: 'The action to apply: `cancel` asks the run to stop, `terminate` stops it at once.' }),
    })
    .partial()
    .meta({ id: 'WorkflowRunActionPathParams' });

export const AgentRunPathParamsSchema = z
    .object({ agentRunId: objectId('The agent run ID') })
    .partial()
    .meta({ id: 'AgentRunPathParams' });

export const AppVersionPathParamsSchema = z
    .object({
        id: objectId('The app version ID'),
        alias: z.string().regex(APP_DEPLOYMENT_ALIAS_PATTERN).meta({
            description: 'The deployment alias: 1-63 lowercase letters, numbers, or inner hyphens.',
        }),
    })
    .partial()
    .meta({ id: 'AppVersionPathParams' });

export const AppVanityNamePathParamsSchema = z
    .object({
        id: z.string().meta({ description: 'The app ID or name.' }),
        name: z.string().regex(APP_VANITY_NAME_PATTERN).meta({
            description: 'The vanity name: 3 to 40 lowercase letters, numbers, or inner hyphens.',
        }),
    })
    .partial()
    .meta({ id: 'AppVanityNamePathParams' });

export const AppInstallationPathParamsSchema = z
    .object({
        installId: objectId('The app installation ID'),
        // The settings route names its installation `app_id`, for historical reasons; it is the same identifier.
        app_id: objectId('The app installation ID'),
    })
    .partial()
    .meta({ id: 'AppInstallationPathParams' });

export const DelegationGrantPathParamsSchema = z
    .object({ grantId: objectId('The delegation grant ID') })
    .partial()
    .meta({ id: 'DelegationGrantPathParams' });

export const UserGroupPathParamsSchema = z
    .object({
        groupId: objectId('The user group ID'),
        userId: objectId('The user ID'),
    })
    .partial()
    .meta({ id: 'UserGroupPathParams' });

export const OAuthProviderPathParamsSchema = z
    .object({ id: objectId('The OAuth provider ID') })
    .partial()
    .meta({ id: 'OAuthProviderPathParams' });

export const ProjectAppCapabilityPathParamsSchema = z
    .object({
        processId: appReference('app process'),
        templateId: appReference('app rendering template'),
        typeId: appReference('app content type'),
        viewId: z
            .string()
            .regex(/^app:[A-Za-z0-9][A-Za-z0-9._@-]*:[A-Za-z0-9][A-Za-z0-9._:-]*$/)
            .meta({ description: 'The app View, as `app:<app name>:<local id>`.' }),
    })
    .partial()
    .meta({ id: 'ProjectAppCapabilityPathParams' });

/**
 * The embedding type an embeddings command acts on. The server answers any other value with a 400, so the published
 * parameter is the enum rather than a plain string. The values are those of `SupportedEmbeddingTypes`, spelled out
 * rather than imported from the content schemas, so that this module does not load their whole module graph.
 */
export const EmbeddingTypePathParamsSchema = z
    .object({
        type: z
            .enum(['text', 'image', 'properties'])
            .meta({ description: 'The embedding type: `text`, `image` or `properties`.' }),
    })
    .partial()
    .meta({ id: 'EmbeddingTypePathParams' });

/**
 * The saved configuration of a code interaction: a system interaction `sys:<name>` or an app one
 * `app:<app name>:<local id>`, at most 300 characters. Stored interactions are configured on the interaction itself.
 */
export const InteractionConfigurationPathParamsSchema = z
    .object({
        interactionId: z
            .string()
            .max(300)
            .regex(/^(sys:[^:]+|app:[^:]+:.+)$/)
            .meta({
                description:
                    'The code interaction, as `sys:<name>` or `app:<app name>:<local id>`, at most 300 characters.',
            }),
    })
    .partial()
    .meta({ id: 'InteractionConfigurationPathParams' });

/**
 * The tool a project tool route inspects. The server trims the name and answers a blank one with a 400 before it looks
 * anything up; any other name is resolved against the project's tool catalog.
 */
export const ToolPathParamsSchema = z
    .object({
        toolName: z.string().regex(/\S/).meta({ description: 'The tool name; it must not be blank.' }),
    })
    .partial()
    .meta({ id: 'ToolPathParams' });

/** A notification of the current user's inbox, read by its ID: the server refuses any other spelling with a 400. */
export const NotificationPathParamsSchema = z
    .object({ notificationId: objectId('The notification ID') })
    .partial()
    .meta({ id: 'NotificationPathParams' });

/**
 * A sync round of a content source: the server refuses a round ID that is not 1 to 64 letters, digits, `_` or `-`
 * with a 400 before it looks the source up. The source ID is looked up, so a malformed one is a 404.
 */
export const ContentSourceRoundPathParamsSchema = z
    .object({
        roundId: z
            .string()
            .regex(/^[A-Za-z0-9_-]{1,64}$/)
            .meta({ description: 'The sync round ID: 1 to 64 letters, digits, `_` or `-`.' }),
    })
    .partial()
    .meta({ id: 'ContentSourceRoundPathParams' });
