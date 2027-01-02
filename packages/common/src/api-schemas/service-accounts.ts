import { z } from 'zod';
import { OidcFederationConnectionPayloadSchema } from './oauth-server.js';

const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/);
const timestamp = z.string().meta({ format: 'date-time' });
const connection = OidcFederationConnectionPayloadSchema.shape;

export const ServiceAccountAccessSchema = z
    .enum(['run_operator', 'reader', 'consumer', 'executor', 'developer', 'manager'])
    .meta({
        id: 'ServiceAccountAccess',
        description:
            'What a service account may do in its projects. `run_operator` reads and stops agent runs, private ones included, ' +
            'and nothing else. The others are project roles: it can do what the role allows, except manage API keys, event ' +
            'subscriptions, schedules, content sources and project settings.',
    });

export const CreateServiceAccountPayloadSchema = z
    .strictObject({
        name: z.string().min(1).max(200).regex(/\S/).meta({
            description: 'Shown in the audit trail and in Studio. It can change without changing the identity.',
        }),
        description: z.string().max(1000).optional(),
        all_projects: z.boolean().optional().meta({
            description:
                'Reach all current and future projects of the organization. Defaults to false. When true, project_ids must be empty.',
        }),
        project_ids: z.array(objectId).max(100).meta({
            description: 'The projects it reaches: 1 to 100, unless all_projects is true.',
        }),
        access: ServiceAccountAccessSchema,
    })
    .meta({ id: 'CreateServiceAccountPayload' });

export const UpdateServiceAccountPayloadSchema = CreateServiceAccountPayloadSchema.extend({
    status: z.enum(['active', 'disabled']).meta({
        description:
            'A disabled service account gets no token, and the work it started is stopped. The tokens it has end within 5 minutes.',
    }),
}).meta({ id: 'UpdateServiceAccountPayload', description: 'Replaces the settings of a service account.' });

export const ServiceAccountSchema = UpdateServiceAccountPayloadSchema.extend({
    id: objectId.meta({
        description: 'Permanent and never reused. What it does is recorded as `service_account:<id>`.',
    }),
    account_id: objectId,
    all_projects: z.boolean(),
    permissions: z.array(z.string()).meta({
        description:
            'What it holds in its projects: the permissions of its role when it was last saved. A permission added to the ' +
            'role later needs another save.',
    }),
    created_by: z.string(),
    updated_by: z.string(),
    created_at: timestamp,
    updated_at: timestamp,
}).meta({
    id: 'ServiceAccount',
    description: 'The identity of a service that calls the API as itself, with no user signed in.',
});

export const ServiceAccountArraySchema = z.array(ServiceAccountSchema).meta({ id: 'ServiceAccountArray' });

export const UpdateServiceAccountConnectionPayloadSchema = z
    .strictObject({
        name: connection.name,
        enabled: connection.enabled,
        jwks_uri: connection.jwks_uri,
        allowed_audiences: connection.allowed_audiences,
        allowed_algorithms: connection.allowed_algorithms,
        subject_token_type: connection.subject_token_type,
        required_claims: connection.required_claims,
        max_token_ttl_seconds: connection.max_token_ttl_seconds,
        max_subject_token_age_seconds: connection.max_subject_token_age_seconds,
    })
    .meta({
        id: 'UpdateServiceAccountConnectionPayload',
        description:
            'Replaces the settings of a connection. Its issuer, claim and subject cannot change: create another connection.',
    });

export const CreateServiceAccountConnectionPayloadSchema = UpdateServiceAccountConnectionPayloadSchema.extend({
    issuer: connection.issuer,
    external_id_claim: z.string().min(1).max(256).regex(/\S/).meta({
        description:
            'The top-level claim of the outside token that identifies the service, such as `oid` for Microsoft Entra ID or `sub`.',
    }),
    subject: z.string().min(1).max(1024).regex(/\S/).meta({
        description: 'The exact value of that claim. No wildcard: one connection signs in one service.',
    }),
}).meta({ id: 'CreateServiceAccountConnectionPayload' });

export const ServiceAccountConnectionSchema = CreateServiceAccountConnectionPayloadSchema.extend({
    id: objectId.meta({ description: 'Sent as `federation_connection_id` in the token exchange.' }),
    service_account_id: objectId,
    max_subject_token_age_seconds: z.number().int().min(30).max(86400),
    created_by: z.string(),
    updated_by: z.string(),
    created_at: timestamp,
    updated_at: timestamp,
}).meta({
    id: 'ServiceAccountConnection',
    description:
        'A way for a service account to sign in with the token of its own identity provider, without a secret.',
});

export const ServiceAccountConnectionArraySchema = z
    .array(ServiceAccountConnectionSchema)
    .meta({ id: 'ServiceAccountConnectionArray' });
