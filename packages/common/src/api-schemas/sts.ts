import { z } from 'zod';
import {
    ISSUE_TOKEN_FORBIDDEN_ERROR_CODES,
    PROJECT_SELECTION_REQUIRED_ERROR_CODE,
    TOKEN_UPGRADE_ERROR_CODES,
} from '../sts-errors.js';
import { SystemRolesSchema } from './apikey.js';

const ALGORITHM_DESCRIPTION = 'Signing algorithm - defaults to ES256. Use RS256 for Azure AD compatibility.';

export const TokenTypeSchema = z.enum(['apikey', 'user', 'project', 'environment', 'agent', 'service_account']);

export const SigningAlgorithmSchema = z.enum(['ES256', 'RS256']).meta({ id: 'SigningAlgorithm' });

const baseTokenRequestShape = {
    audience: z.string().optional(),
    algorithm: SigningAlgorithmSchema.meta({ description: ALGORITHM_DESCRIPTION }).optional(),
};

export const ApiKeyTokenRequestSchema = z
    .strictObject({
        type: z.literal('apikey'),
        ...baseTokenRequestShape,
        key: z.string().min(1),
    })
    .meta({ id: 'ApiKeyTokenRequest', required: ['key', 'type'] });

export const UserTokenRequestSchema = z
    .strictObject({
        type: z.literal('user'),
        ...baseTokenRequestShape,
        user_id: z.string().optional(),
        account_id: z.string().optional(),
        project_id: z.string().optional(),
        expires_at: z.number().optional(),
        on_behalf_of: z.string().optional(),
        project_selection: z
            .boolean()
            .meta({
                description:
                    'Set by a sign-in page that can ask the user to choose a project. When the project to open is ' +
                    'unavailable or not decided, the answer lists the projects the user can open instead of choosing ' +
                    'one. Applies to a sign-in with an identity provider token, and is ignored on a renewal.',
            })
            .optional(),
    })
    .meta({ id: 'UserTokenRequest' });

export const ProjectTokenRequestSchema = z
    .strictObject({
        type: z.literal('project'),
        ...baseTokenRequestShape,
        project_id: z.string().min(1),
        account_id: z.string(),
    })
    .meta({ id: 'ProjectTokenRequest', required: ['account_id', 'project_id', 'type'] });

export const EnvironmentTokenRequestSchema = z
    .strictObject({
        type: z.literal('environment'),
        ...baseTokenRequestShape,
        environment_id: z.string().min(1),
        environment_name: z.string().min(1),
        project_id: z.string().min(1),
        account_id: z.string().min(1),
    })
    .meta({
        id: 'EnvironmentTokenRequest',
        required: ['account_id', 'environment_id', 'environment_name', 'project_id', 'type'],
    });

export const AgentTokenRequestSchema = z
    .strictObject({
        type: z.literal('agent'),
        delegation_grant_id: z.string().optional(),
        delegation_policy_hash: z.string().optional(),
        continuation_token: z.string().optional(),
        ...baseTokenRequestShape,
        account_id: z.string().min(1),
        project_id: z.string().min(1),
        name: z.string().optional(),
        on_behalf_of: z.string().min(1).meta({
            description:
                'User information.\n\nThe value of this field can be either:   - a signed Vertesia token used to verify the user context   - a user ID prefixed with `user:` to indicate the user on behalf of whom the agent is     acting.',
        }),
        ttl_seconds: z.number().int().min(60).max(3600).optional().meta({
            description:
                'Shortens the lifetime of the issued token to this many seconds. It never extends it: the token expires at the earliest of this lifetime, the default lifetime and, when `on_behalf_of` is a signed token, the expiry of that token.',
        }),
        app_name: z.string().min(1).optional().meta({
            description:
                "Issues, instead of an agent token, the session token that this account's app of that name gets when the same user signs in to it: limited to the permissions the app is allowed and the user holds. It is never wider than the agent token. Requires `on_behalf_of` to be a signed token that is not delegated.",
        }),
    })
    .meta({
        id: 'AgentTokenRequest',
        required: ['account_id', 'on_behalf_of', 'project_id', 'type'],
        description:
            'Agent token for a service account to act as agent on behalf of a user.\n\nTwo trust paths are supported:\n\n- `user_access_token`: a live signed Vertesia token. STS verifies the user context from that token.\n- `workload_id_token`: a workload acts on behalf of a user. It implies that a full verification   will be performed based on the workload identity.',
    });

export const ServiceAccountTokenRequestSchema = z
    .strictObject({
        type: z.literal('service_account'),
        ...baseTokenRequestShape,
        account_id: z.string().min(1),
        project_id: z.string().min(1),
        roles: z.array(SystemRolesSchema).optional(),
        name: z.string().optional(),
        email: z.string().optional(),
        expires_at: z
            .number()
            .int()
            .positive()
            .optional()
            .meta({
                description:
                    'Latest expiry of the token, in seconds since the epoch. The token expires at this time or at the end ' +
                    'of the default service account token lifetime, whichever comes first.',
            }),
    })
    .meta({ id: 'ServiceAccountTokenRequest', required: ['account_id', 'project_id', 'type'] });

export const IssueTokenRequestSchema = z
    .discriminatedUnion('type', [
        ApiKeyTokenRequestSchema,
        UserTokenRequestSchema,
        ProjectTokenRequestSchema,
        EnvironmentTokenRequestSchema,
        AgentTokenRequestSchema,
        ServiceAccountTokenRequestSchema,
    ])
    .meta({ id: 'IssueTokenRequest' });

export const IssueTokenResponseSchema = z
    .strictObject({
        token: z.string(),
        token_type: z.literal('Bearer'),
        expires_in: z.number().optional(),
    })
    .meta({ id: 'IssueTokenResponse' });

export const TokenUpgradeRequestSchema = z.strictObject({}).meta({
    id: 'TokenUpgradeRequest',
    description:
        "For migrations and JWT feature upgrades only. Optional empty body. The bearer JWT is the token to upgrade; the target is always this STS's current JWT version. This is not lifetime renewal.",
});

export const TokenUpgradeResponseSchema = z
    .strictObject({
        token: z.string().min(1).meta({
            description:
                'The original JWT when already current, or a replacement from a supported converter. Never extends the original expiration.',
        }),
        token_type: z.literal('Bearer'),
        expires_in: z
            .number()
            .int()
            .min(1)
            .meta({ description: 'Remaining lifetime in seconds, not a renewed lifetime.' }),
        jwt_version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).meta({
            description:
                'Current JWT contract. An unchanged legacy token may omit its version claim; omission means 0.',
        }),
    })
    .meta({ id: 'TokenUpgradeResponse' });

export const TokenUpgradeErrorResponseSchema = z
    .strictObject({
        error: z.string(),
        message: z.string(),
        errorCode: z.enum(TOKEN_UPGRADE_ERROR_CODES),
        jwt_version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    })
    .meta({ id: 'TokenUpgradeErrorResponse' });

export const SelectableProjectSchema = z
    .strictObject({ id: z.string(), name: z.string() })
    .meta({ id: 'SelectableProject' });

export const SelectableAccountSchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        projects: z.array(SelectableProjectSchema).meta({
            description: 'The projects of this account the user can open. Empty when the user has none in it.',
        }),
    })
    .meta({ id: 'SelectableAccount' });

export const ProjectSelectionSchema = z
    .strictObject({
        reason: z.enum(['requested_unavailable', 'several_available']).meta({
            description:
                'Why the user has to choose: the requested account or project is not available, or nothing was ' +
                'requested and the user can open several projects, or several accounts and no project.',
        }),
        accounts: z.array(SelectableAccountSchema),
    })
    .meta({
        id: 'ProjectSelection',
        description:
            'The accounts and projects the signed-in user can open. Request the token again with the chosen ' +
            '`project_id`, or with the `account_id` alone for an account without projects.',
    });

export const IssueTokenConflictResponseSchema = z
    .strictObject({
        error: z.string(),
        message: z.string(),
        errorCode: z.literal(PROJECT_SELECTION_REQUIRED_ERROR_CODE).optional(),
        project_selection: ProjectSelectionSchema.optional(),
    })
    .meta({
        id: 'IssueTokenConflictResponse',
        description:
            'The token cannot be issued without a decision. When the user has to choose a project, `errorCode` and ' +
            '`project_selection` are set. Without them, the login identifier matches several users.',
    });

export const IssueTokenForbiddenResponseSchema = z
    .strictObject({
        error: z.string(),
        message: z.string(),
        errorCode: z.enum(ISSUE_TOKEN_FORBIDDEN_ERROR_CODES),
        project_selection: ProjectSelectionSchema.optional(),
    })
    .meta({
        id: 'IssueTokenForbiddenResponse',
        description:
            'A safe, machine-readable denial response. Requested resources are intentionally not identified or confirmed.',
    });

export const IssueTokenUnavailableResponseSchema = z
    .strictObject({ error: z.string(), message: z.string() })
    .meta({ id: 'IssueTokenUnavailableResponse' });

export const AppSessionTokenRequestSchema = z
    .strictObject({
        app_name: z.string().min(1),
        scopes: z.array(z.string()).optional(),
        ttl_seconds: z.number().int().min(1).max(900).optional(),
    })
    .meta({ id: 'AppSessionTokenRequest' });

export const AppSessionTokenResponseSchema = z
    .strictObject({
        token: z.string(),
        token_type: z.literal('Bearer'),
        expires_in: z.number().int(),
    })
    .meta({ id: 'AppSessionTokenResponse' });
