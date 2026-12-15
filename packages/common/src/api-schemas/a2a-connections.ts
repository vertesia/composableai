import { z } from 'zod';

/**
 * Remote A2A agents declared by an app manifest (`type: 'a2a'` tool collections). An installation approves one
 * JSON-RPC endpoint per agent; credentials are only ever issued for that endpoint.
 */

export const A2AAgentSkillSummarySchema = z
    .strictObject({
        id: z.string(),
        name: z.string(),
        description: z.string().optional(),
        tags: z.array(z.string()).optional(),
        examples: z.array(z.string()).optional(),
    })
    .meta({ id: 'A2AAgentSkillSummary', description: 'A skill an A2A agent card advertises.' });

export const A2AAgentCardSummarySchema = z
    .strictObject({
        name: z.string(),
        description: z.string().optional(),
        version: z.string().optional(),
        documentation_url: z.string().optional(),
        rpc_url: z
            .string()
            .optional()
            .meta({
                description:
                    'The JSON-RPC endpoint the card advertises for A2A 1.0 or 0.3. Absent when the card offers none, which ' +
                    'Vertesia cannot call.',
            }),
        protocol_version: z.string().optional(),
        rpc_tenant: z.string().optional().meta({
            description: 'The tenant the card names for `rpc_url`, sent with every request to it. Absent when none.',
        }),
        streaming: z.boolean(),
        push_notifications: z.boolean(),
        extended_card: z.boolean().meta({
            description: 'Whether the agent serves a fuller card to an authenticated caller.',
        }),
        security_schemes: z.array(z.string()).meta({
            description: 'Kinds of the security schemes the card declares, such as `http`, `oauth2` or `apiKey`.',
        }),
        default_input_modes: z.array(z.string()),
        default_output_modes: z.array(z.string()),
        skills: z.array(A2AAgentSkillSummarySchema),
    })
    .meta({ id: 'A2AAgentCardSummary', description: 'What an A2A agent card says about the agent.' });

export const FetchA2AAgentCardPayloadSchema = z
    .strictObject({
        url: z.string().meta({
            description:
                'The agent card URL, or the base URL the card is served under at `/.well-known/agent-card.json`.',
        }),
    })
    .meta({ id: 'FetchA2AAgentCardPayload' });

export const A2AConnectionStatusSchema = z.enum(['not_approved', 'approved']).meta({
    id: 'A2AConnectionStatus',
    description:
        '`approved` once a manager approved the JSON-RPC endpoint the card advertised; credentials are issued only ' +
        'for that endpoint. A card that later advertises another endpoint needs a new approval.',
});

export const A2AConnectionSchema = z
    .strictObject({
        app_install_id: z.string(),
        collection_id: z.string(),
        namespace: z.string(),
        status: A2AConnectionStatusSchema,
        card_url: z.string(),
        rpc_url: z.string().optional().meta({ description: 'The approved JSON-RPC endpoint.' }),
        protocol_version: z.string().optional(),
        rpc_tenant: z.string().optional().meta({
            description: 'The tenant approved with the endpoint, sent with every request to it.',
        }),
        authorization_server: z.string().optional().meta({
            description: 'The OAuth authorization server approved with the endpoint, from its RFC 9728 metadata.',
        }),
        oauth_resource: z
            .string()
            .optional()
            .meta({
                description:
                    "For an agent that takes OAuth tokens: the RFC 8707 resource they are requested for, which a person's " +
                    'grant must name. The endpoint itself, or the path above it on its origin that its metadata names.',
            }),
        contested: z
            .boolean()
            .optional()
            .meta({
                description:
                    'True when the installation holds an approval for the endpoint that runs cannot use, because another ' +
                    "installation's approval claims the same namespace. The status is then 'not_approved'; withdrawing " +
                    'one of the two approvals settles it.',
            }),
        approved_at: z.string().optional().meta({ format: 'date-time' }),
        approved_by: z.string().optional(),
        api_key_configured: z.boolean().optional().meta({
            description: 'For an agent that takes an API key: whether one is configured for the installation.',
        }),
        oauth_provider_id: z
            .string()
            .optional()
            .meta({
                description:
                    'For an agent that takes OAuth tokens: the provider approved with the endpoint. When it takes the ' +
                    "grant of the person running a process, that person connects to it for the endpoint's resource.",
            }),
        oauth_grant: z
            .enum(['shared', 'per_user'])
            .optional()
            .meta({
                description:
                    "For an agent that takes OAuth tokens: 'per_user' when each person running a process connects " +
                    "their own account for the endpoint's resource, 'shared' when the installation's client " +
                    'credentials are used.',
            }),
        card: A2AAgentCardSummarySchema.optional().meta({
            description:
                "The agent's card as read at approval, with the installation's credential when the agent serves an " +
                'extended card. Shown only to members of the project.',
        }),
    })
    .meta({ id: 'A2AConnection', description: "An installation's connection to one remote A2A agent." });

export const A2AConnectionArraySchema = z.array(A2AConnectionSchema).meta({ id: 'A2AConnectionArray' });

export const ApproveA2AConnectionPayloadSchema = z
    .strictObject({
        rpc_url: z.string().meta({
            description:
                'The JSON-RPC endpoint the manager reviewed. Approval fails if the card now advertises another one.',
        }),
        rpc_tenant: z.string().meta({
            description:
                'The tenant the manager reviewed with the endpoint, or an empty string when the card named none. ' +
                'Approval fails if the card now names another one.',
        }),
    })
    .meta({ id: 'ApproveA2AConnectionPayload' });

export const ResolveA2AConnectionRequestSchema = z
    .strictObject({
        agent: z.string().meta({ description: 'Namespace of the installed A2A collection.' }),
        rpc_url: z
            .string()
            .optional()
            .meta({
                description:
                    'The approved endpoint the caller already calls. The request fails if the approved endpoint is now ' +
                    'another one, so a credential never follows a moved agent.',
            }),
        app_install_id: z.string().optional().meta({
            description:
                'The app installation the caller already calls. The request fails if the agent now resolves to another.',
        }),
        collection_id: z.string().optional().meta({
            description:
                'The A2A collection the caller already calls. The request fails if the agent now resolves to another.',
        }),
        rpc_tenant: z
            .string()
            .optional()
            .meta({
                description:
                    'The tenant the caller already sends, empty for none. The request fails if the approval now names ' +
                    'another, so a reply or a cancellation never reaches another tenant.',
            }),
        process_run_id: z.string().optional().meta({
            description: 'The process run that calls the agent, recorded with the credential it was issued.',
        }),
        scheduled: z.boolean().optional().meta({
            description: "Whether the run was started by a schedule, which cannot use a person's OAuth grant.",
        }),
    })
    .meta({ id: 'ResolveA2AConnectionRequest' });

export const A2ACredentialKindSchema = z.enum(['shared', 'per_user']).meta({
    id: 'A2ACredentialKind',
    description:
        '`per_user` when the agent takes the OAuth grant of the caller, whose token comes with the answer; `shared` ' +
        "when it takes the installation's own credential, which only Vertesia's services can read.",
});

export const A2AResolvedConnectionSchema = z
    .strictObject({
        credential: A2ACredentialKindSchema,
        app_install_id: z.string(),
        collection_id: z.string(),
        namespace: z.string(),
        rpc_url: z.string(),
        protocol_version: z.string().optional(),
        rpc_tenant: z.string().optional(),
        headers: z
            .record(z.string(), z.string())
            .optional()
            .meta({
                description:
                    "For `per_user`: headers that carry the caller's token for `rpc_url`, such as `Authorization`. " +
                    'Never log them.',
            }),
    })
    .meta({
        id: 'A2AResolvedConnection',
        description:
            'The approved endpoint of a remote A2A agent the caller may use, with its own OAuth token when the agent ' +
            'takes it. The token is valid only for that endpoint.',
    });
