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
                    'The JSON-RPC endpoint the card advertises for A2A 1.0. Absent when the card offers none, which ' +
                    'Vertesia cannot call.',
            }),
        protocol_version: z.string().optional(),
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
        authorization_server: z.string().optional().meta({
            description: 'The OAuth authorization server approved with the endpoint, from its RFC 9728 metadata.',
        }),
        approved_at: z.string().optional().meta({ format: 'date-time' }),
        approved_by: z.string().optional(),
        api_key_configured: z.boolean().optional().meta({
            description: 'For an agent that takes an API key: whether one is configured for the installation.',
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
    })
    .meta({ id: 'ApproveA2AConnectionPayload' });

export const ResolveA2AUserCredentialRequestSchema = z
    .strictObject({
        agent: z.string().meta({ description: 'Namespace of the installed A2A collection.' }),
        rpc_url: z.string().meta({
            description:
                'The approved endpoint the caller is about to call. The request fails if the approved endpoint is ' +
                'another one, so the token never follows a moved agent.',
        }),
        process_run_id: z.string().optional().meta({
            description: 'The process run that calls the agent, recorded with the token it was issued.',
        }),
    })
    .meta({ id: 'ResolveA2AUserCredentialRequest' });

export const A2AUserCredentialSchema = z
    .strictObject({
        app_install_id: z.string(),
        collection_id: z.string(),
        namespace: z.string(),
        rpc_url: z.string(),
        protocol_version: z.string().optional(),
        headers: z.record(z.string(), z.string()).meta({
            description: 'Headers that carry the token for `rpc_url`, such as `Authorization`. Never log them.',
        }),
    })
    .meta({
        id: 'A2AUserCredential',
        description:
            "The caller's own OAuth token for the approved endpoint of a remote A2A agent, valid only for that endpoint.",
    });
