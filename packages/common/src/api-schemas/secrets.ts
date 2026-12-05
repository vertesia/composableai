// Runtime schemas for the secrets API domain.
import { z } from 'zod';
import { TOOL_SECRET_MIN_LENGTH, TOOL_SECRET_NAME_PATTERN } from '../secrets.js';

export const WebsiteCredentialTotpAlgorithmSchema = z
    .enum(['SHA1', 'SHA256', 'SHA512'])
    .meta({ id: 'WebsiteCredentialTotpAlgorithm' });

export const WebsiteCredentialTotpMetadataSchema = z
    .strictObject({
        algorithm: WebsiteCredentialTotpAlgorithmSchema.optional(),
        digits: z
            .union([z.literal(6), z.literal(8)])
            .meta({ anyOf: undefined, type: 'number', enum: [6, 8] })
            .optional(),
        period: z.number().optional(),
        issuer: z.string().optional(),
        account: z.string().optional(),
    })
    .meta({ id: 'WebsiteCredentialTotpMetadata' });

export const WebsiteCredentialSecretInputSchema = z
    .strictObject({
        username: z
            .string()
            .meta({
                description:
                    'Optional encrypted username. Prefer metadata.username unless the username itself is sensitive.',
            })
            .optional(),
        password: z.string().optional(),
        totp: z
            .strictObject({
                // Base32 once whitespace, `=` and `-` are dropped; the server refuses anything else with a 400.
                seed: z
                    .string()
                    .regex(/^[\sA-Za-z2-7=-]*[A-Za-z2-7][\sA-Za-z2-7=-]*$/)
                    .meta({
                        description:
                            'The base32 TOTP seed (`A`-`Z`, `2`-`7`, any case). Whitespace, `=` and `-` are ignored.',
                    }),
                algorithm: WebsiteCredentialTotpAlgorithmSchema.optional(),
                digits: z
                    .union([z.literal(6), z.literal(8)])
                    .meta({ anyOf: undefined, type: 'number', enum: [6, 8] })
                    .optional(),
                period: z.number().optional(),
                issuer: z.string().optional(),
                account: z.string().optional(),
            })
            .optional(),
        oauth: z
            .strictObject({
                provider_id: z.string().optional(),
                token_owner: z.enum(['user', 'project']).optional(),
                token_ref: z.string().optional(),
            })
            .meta({
                description: 'Future OAuth materialization hook. The token itself remains in the OAuth secret store.',
            })
            .optional(),
    })
    .meta({ id: 'WebsiteCredentialSecretInput' });

export const WebsiteCredentialCapabilitySchema = z
    .enum(['password', 'totp', 'oauth'])
    .meta({ id: 'WebsiteCredentialCapability' });

export const WebsiteCredentialWebsiteSchema = z
    .strictObject({
        // The server refuses a blank host with a 400, and stores hosts normalized, so a read never returns one.
        host: z
            .string()
            .regex(/\S/)
            .meta({
                description:
                    'Hostname this credential is allowed on, or a URL to take it from. Subdomains match. A value no ' +
                    'hostname can be read from is refused.',
            }),
        login_url: z.string().meta({ description: 'Optional login URL used by agents as a hint.' }).optional(),
        allowed_origins: z
            .array(z.string())
            .meta({ description: 'Optional narrower origin allowlist for this credential.' })
            .optional(),
    })
    .meta({ id: 'WebsiteCredentialWebsite' });

export const SecretKindSchema = z.enum(['website_credential', 'tool_secret']).meta({
    id: 'SecretKind',
    description:
        'website_credential: a login a browser-use agent fills into a page. tool_secret: an opaque value the ' +
        'platform delivers to the tools of the allowed apps when an agent calls them; nobody can read it back.',
});

/** A tool secret's name: the key a tool reads it under, so it never changes once created. */
export const ToolSecretNameSchema = z.string().regex(TOOL_SECRET_NAME_PATTERN).meta({
    id: 'ToolSecretName',
    description:
        'Lowercase snake_case, unique in the project, fixed once created. Tools read the value under this name.',
});

export const ToolSecretApprovalTargetSchema = z
    .strictObject({
        app_id: z.string(),
        installation_ids: z.array(z.string()),
        hosts: z.array(z.string()),
    })
    .meta({ id: 'ToolSecretApprovalTarget' });

export const ToolSecretApprovalTargetsResponseSchema = z
    .strictObject({ targets: z.array(ToolSecretApprovalTargetSchema) })
    .meta({ id: 'ToolSecretApprovalTargetsResponse' });

const expectedTargets = z.array(ToolSecretApprovalTargetSchema).optional().meta({
    description: 'The current destinations reviewed for newly approved apps. A changed destination returns 409.',
});

export const ToolSecretDetailsSchema = z
    .strictObject({
        description: z.string().optional(),
        revision: z.string().nullable().optional().meta({ description: 'Opaque revision for concurrent edits.' }),
        allowed_app_ids: z.array(z.string()).meta({
            description:
                'IDs of the apps whose tools may receive this secret, each for the installations and tool hosts it ' +
                'had when the grant was saved. Empty means no app receives it.',
        }),
        reapproval_required_app_ids: z
            .array(z.string())
            .meta({
                description:
                    'Allowed apps installed again, or whose tools moved to another host, since the grant was saved. ' +
                    'The new installation or host receives nothing until an admin approves the app again.',
            })
            .optional(),
        has_value: z.boolean(),
        value_hint: z
            .string()
            .meta({ description: 'The last character of the value, for recognition. Never more.' })
            .optional(),
    })
    .meta({ id: 'ToolSecretDetails' });

export const CreateToolSecretSchema = z
    .strictObject({
        name: ToolSecretNameSchema,
        description: z.string().optional(),
        allowed_app_ids: z.array(z.string()).meta({ description: 'IDs of the apps whose tools receive this secret.' }),
        expected_targets: expectedTargets,
        enabled: z.boolean().optional(),
        value: z
            .string()
            .min(TOOL_SECRET_MIN_LENGTH)
            .meta({ description: 'The secret value. Write-only: it is never returned.' }),
    })
    .meta({ id: 'CreateToolSecret' });

export const UpdateToolSecretSchema = z
    .strictObject({
        description: z.string().optional(),
        expected_revision: z.string().nullable().optional().meta({
            description: 'The revision read before editing. A concurrent change returns 409.',
        }),
        allowed_app_ids: z
            .array(z.string())
            .meta({
                description:
                    'Replaces the allowed apps. An app already allowed keeps what it was approved for; an added app ' +
                    'is approved for the installations and tool hosts it has now. Interactive user sessions only.',
            })
            .optional(),
        reapprove_app_ids: z
            .array(z.string())
            .meta({
                description:
                    'Allowed apps to approve again for the installations and tool hosts they have now, such as ' +
                    'those in reapproval_required_app_ids. Sent with allowed_app_ids. Interactive user sessions only.',
            })
            .optional(),
        expected_targets: expectedTargets,
        enabled: z.boolean().optional().meta({
            description: 'Enabling a secret takes an interactive user session; an API key may disable it.',
        }),
        value: z
            .string()
            .min(TOOL_SECRET_MIN_LENGTH)
            .meta({
                description:
                    'Replaces the secret value. Write-only: it is never returned. Interactive user sessions only.',
            })
            .optional(),
    })
    .meta({ id: 'UpdateToolSecret' });

export const SecretProjectQuerySchema = z
    .object({
        project_id: z
            .string()
            .meta({
                description: 'Project scope for top-level secret APIs. Must match the authenticated project context.',
            })
            .optional(),
    })
    .meta({ id: 'SecretProjectQuery' });

export const ListSecretsQuerySchema = SecretProjectQuerySchema.extend({
    kind: SecretKindSchema.optional().meta({
        description: 'The kind to list; website_credential when omitted. tool_secret is listed to project admins only.',
    }),
    host: z.string().optional(),
    enabled: z.boolean().optional(),
}).meta({ id: 'ListSecretsQuery' });

export const SecretLookupQuerySchema = SecretProjectQuerySchema.extend({
    kind: SecretKindSchema.optional(),
}).meta({ id: 'SecretLookupQuery' });

export const WebsiteCredentialRecordSchema = z
    .strictObject({
        id: z.string(),
        credential_ref: z.string(),
        project: z.string(),
        name: z.string(),
        websites: z.array(WebsiteCredentialWebsiteSchema),
        username: z.string().optional(),
        username_hint: z.string().optional(),
        username_secret_enabled: z.boolean(),
        properties: z.looseObject({}).optional(),
        tags: z.array(z.string()).optional(),
        enabled: z.boolean().optional(),
        capabilities: z.array(WebsiteCredentialCapabilitySchema).optional(),
        notes: z.string().optional(),
        totp_metadata: WebsiteCredentialTotpMetadataSchema.optional(),
        expires_at: z
            .string()
            .meta({
                description:
                    'Optional ISO timestamp after which the credential is no longer usable. Expired credentials are hidden from lookup and cannot be filled.',
            })
            .optional(),
        created_at: z.string().optional(),
        updated_at: z.string().optional(),
        has_username_secret: z.boolean(),
        has_password: z.boolean(),
        has_totp: z.boolean(),
        has_oauth: z.boolean(),
        password_hint: z.string().optional(),
    })
    .meta({ id: 'WebsiteCredentialRecord' });

export const WebsiteCredentialFillResponseSchema = z
    .strictObject({
        ok: z.boolean(),
        credential_ref: z.string(),
        url: z.string(),
        title: z.string(),
        filled: z.strictObject({
            username: z.boolean(),
            password: z.boolean(),
            totp: z.boolean(),
            submitted: z.boolean(),
        }),
    })
    .meta({ id: 'WebsiteCredentialFillResponse' });

export const WebsiteCredentialFillRequestSchema = z
    .strictObject({
        username_target_id: z.string().optional(),
        password_target_id: z.string().optional(),
        totp_target_id: z.string().optional(),
        submit_target_id: z.string().optional(),
        browser_workflow_id: z.string().meta({
            description:
                'Browser-use parent workflow id. The API resolves the Daytona sandbox and observes the current page server-side before decrypting the credential.',
        }),
    })
    .meta({ id: 'WebsiteCredentialFillRequest' });

export const DeleteSecretResponseSchema = z
    .strictObject({
        ok: z.boolean(),
    })
    .meta({ id: 'DeleteSecretResponse' });

export const WebsiteCredentialMetadataSchema = z
    .strictObject({
        // The server trims the name and refuses a blank one, and needs at least one website.
        name: z.string().regex(/\S/),
        websites: z.array(WebsiteCredentialWebsiteSchema).min(1),
        username: z.string().optional(),
        username_hint: z.string().optional(),
        username_secret: z.boolean().optional(),
        properties: z.looseObject({}).optional(),
        tags: z.array(z.string()).optional(),
        enabled: z.boolean().optional(),
        capabilities: z.array(WebsiteCredentialCapabilitySchema).optional(),
        notes: z.string().optional(),
        totp: WebsiteCredentialTotpMetadataSchema.optional(),
        expires_at: z
            .string()
            .meta({
                description:
                    'Optional ISO timestamp after which the credential is no longer usable. Expired credentials are hidden from lookup and cannot be filled.',
            })
            .optional(),
    })
    .meta({ id: 'WebsiteCredentialMetadata' });

export const WebsiteCredentialMetadataUpdateSchema = z
    .strictObject({
        // As on create: the server trims the name and refuses a blank one.
        name: z.string().regex(/\S/).optional(),
        websites: z.array(WebsiteCredentialWebsiteSchema).min(1).optional(),
        username: z.string().optional(),
        username_hint: z.string().optional(),
        username_secret: z.boolean().optional(),
        properties: z.looseObject({}).optional(),
        tags: z.array(z.string()).optional(),
        enabled: z.boolean().optional(),
        capabilities: z.array(WebsiteCredentialCapabilitySchema).optional(),
        notes: z.string().optional(),
        totp: WebsiteCredentialTotpMetadataSchema.optional(),
        expires_at: z
            .string()
            .meta({
                description:
                    'Optional ISO timestamp after which the credential is no longer usable. Expired credentials are hidden from lookup and cannot be filled.',
            })
            .optional(),
    })
    .meta({ id: 'WebsiteCredentialMetadataUpdate' });

export const SecretRecordSchema = z
    .strictObject({
        id: z.string(),
        secret_ref: z.string(),
        kind: SecretKindSchema,
        project: z.string(),
        name: z.string(),
        enabled: z.boolean().optional(),
        tags: z.array(z.string()).optional(),
        properties: z.looseObject({}).optional(),
        created_at: z.string().optional(),
        updated_at: z.string().optional(),
        details: WebsiteCredentialRecordSchema.optional(),
        tool_secret: ToolSecretDetailsSchema.optional(),
    })
    .meta({ id: 'SecretRecord' });

export const CreateSecretRequestSchema = z
    .strictObject({
        kind: SecretKindSchema,
        metadata: WebsiteCredentialMetadataSchema.meta({
            description: 'Required for website_credential, refused for tool_secret.',
        }).optional(),
        secret: WebsiteCredentialSecretInputSchema.optional(),
        tool_secret: CreateToolSecretSchema.meta({
            description: 'Required for tool_secret, refused for website_credential.',
        }).optional(),
    })
    .meta({ id: 'CreateSecretRequest' });

export const UpdateSecretRequestSchema = z
    .strictObject({
        kind: SecretKindSchema.optional(),
        metadata: WebsiteCredentialMetadataUpdateSchema.optional(),
        secret: WebsiteCredentialSecretInputSchema.optional(),
        clear_username_secret: z.boolean().optional(),
        clear_password: z.boolean().optional(),
        clear_totp: z.boolean().optional(),
        clear_oauth: z.boolean().optional(),
        tool_secret: UpdateToolSecretSchema.meta({
            description: 'Changes to a tool_secret. The website_credential fields are refused for one.',
        }).optional(),
    })
    .meta({ id: 'UpdateSecretRequest' });

export const ListSecretsResponseSchema = z
    .strictObject({
        secrets: z.array(SecretRecordSchema),
    })
    .meta({ id: 'ListSecretsResponse' });
