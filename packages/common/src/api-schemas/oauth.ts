import { z } from 'zod';
import { conditional } from './schema-primitives.js';

/**
 * The OAuth *provider* contracts: Vertesia acting as an OAuth CLIENT against a third-party
 * authorization server.
 *
 * The other direction — clients registered against Vertesia's own OAuth server, and the grants they
 * hold — is `./oauth-server.js`. The split mirrors the one the TypeScript declarations already had,
 * so each schema sits in the module its type came from and the canonical-alias map stays readable.
 */

/**
 * The success acknowledgement four provider endpoints and the client delete return.
 *
 * Here rather than in a module of its own because these five slots are its only callers, which is
 * the same reason `DeleteOperationResult` lives in `./apikey.js`. `common.ts` aliases the type so
 * `SuccessResponse` keeps being imported from where it always was.
 *
 * `z.boolean()`, not `z.literal(true)`, and that is what the document has always published: the
 * scanner widened the declared `success: true` to `type: boolean` on the way out. Publishing the
 * literal would newly forbid `{ success: false }` for every existing client, while the handlers
 * return `true` either way.
 */
export const SuccessResponseSchema = z
    .strictObject({
        success: z.boolean(),
    })
    .meta({ id: 'SuccessResponse' });

/**
 * Extra parameters for the client_credentials token request, such as Box's `box_subject_type` and
 * `box_subject_id`. One schema for the read and the write shapes: they are not secret, so they come back
 * as they were sent. The limits in the description are enforced by the server, which answers a 400.
 */
const oauthProviderTokenParamsSchema = z.record(z.string(), z.string()).meta({
    description:
        "Extra parameters added to the URL-encoded body of every client_credentials token request for this provider, after the standard ones (e.g. Box's box_subject_type and box_subject_id). Only used for the client_credentials grant. At most 10 entries; keys match ^[A-Za-z][A-Za-z0-9_.-]{0,63}$; values are at most 512 characters; grant_type, client_id, client_secret, scope, client_assertion and client_assertion_type are reserved. Not secret: returned as stored. On update, an empty object clears them.",
});

/**
 * How Vertesia authenticates to the provider's token endpoint, named as in RFC 7591 §2.
 *
 * - `client_secret_post`: `client_secret` in the request body (the default).
 * - `private_key_jwt`: a JWT signed with the provider's private key, sent as `client_assertion` (RFC 7523 §2.2,
 *   OpenID Connect Core §9). Supported for the client_credentials grant.
 */
const tokenEndpointAuthMethodSchema = z.enum(['client_secret_post', 'private_key_jwt']).meta({
    description:
        "How Vertesia authenticates to the token endpoint (RFC 7591 names).\n- 'client_secret_post': the client_secret in the request body (default).\n- 'private_key_jwt': a JWT client assertion signed with the private key (RFC 7523). client_credentials grant only.",
});

/** The JWS algorithm of the client assertion. RS256 and PS256 need an RSA key, ES256 a P-256 key. */
const tokenEndpointAuthSigningAlgSchema = z.enum(['RS256', 'PS256', 'ES256']).meta({
    description:
        'The JWS algorithm that signs the client assertion of private_key_jwt. Defaults to RS256 for an RSA key and ES256 for a P-256 key. Microsoft Entra ID recommends PS256.',
});

/**
 * The scopes a token request may name besides `default_scopes`, set by the admin who configures the provider. One
 * provider (one client, one key) can then serve several resources: Entra ID issues each token for one resource, so a
 * caller asks for, say, `https://contoso.sharepoint.com/.default` instead of the Graph default. The list plays the
 * part of the registered `scope` of RFC 7591 §2: the caller chooses within it, never beyond it.
 */
const oauthProviderAllowedScopesSchema = z.array(z.string().min(1)).meta({
    description:
        'Scopes a token request may ask for instead of default_scopes (POST /oauth-providers/{id}/token with a scope), in addition to default_scopes, which are always allowed. Only used for the client_credentials grant. Set by the provider admin: a caller cannot request a scope outside this list and default_scopes. On update, an empty array clears it.',
});

/**
 * A provider's stored configuration, without its id.
 *
 * Split from {@link OAuthProviderSchema} because `OAuthProvider extends OAuthProviderData` in the
 * published types and both names are exported from the package. It carries no `id` in its meta, so
 * it is never a component of its own: the document has only ever published `OAuthProvider`, with
 * these properties inline and `id` last.
 */
export const OAuthProviderDataSchema = z.strictObject({
    name: z.string().meta({ description: 'Unique name within the project (kebab-case identifier).' }),
    display_name: z.string().meta({ description: 'Human-readable display name.' }),
    project: z.string().meta({ description: 'The project this OAuth provider belongs to.' }),
    grant_type: z
        .enum(['authorization_code', 'client_credentials'])
        .meta({
            description:
                "The OAuth 2.0 grant type to use.\n- 'authorization_code': 3-legged flow requiring user authorization (default).\n- 'client_credentials': 2-legged server-to-server flow using client_id + client_secret.",
        })
        .optional(),
    authorization_endpoint: z
        .string()
        .meta({
            description:
                'The OAuth 2.0 authorization endpoint URL. Only used for authorization_code flow. Optional when endpoints are discovered via .well-known (e.g. MCP servers).',
        })
        .optional(),
    token_endpoint: z
        .string()
        .meta({
            description:
                'The OAuth 2.0 token endpoint URL. Optional when endpoints are discovered via .well-known (e.g. MCP servers).',
        })
        .optional(),
    client_id: z.string().meta({ description: 'The OAuth client ID (always required).' }),
    has_client_secret: z
        .boolean()
        .meta({ description: 'Whether a client_secret is configured (never exposes the actual secret).' })
        .optional(),
    token_endpoint_auth_method: tokenEndpointAuthMethodSchema.optional(),
    token_endpoint_auth_signing_alg: tokenEndpointAuthSigningAlgSchema.optional(),
    has_private_key: z
        .boolean()
        .meta({ description: 'Whether a private key for private_key_jwt is configured (never exposes the key).' })
        .optional(),
    certificate: z
        .string()
        .meta({
            description:
                'The PEM X.509 certificate of the private key. Public. When set, the client assertion names it with an x5t#S256 header (RFC 7515 §4.1.8).',
        })
        .optional(),
    default_scopes: z
        .array(z.string())
        .meta({ description: 'Default scopes to request during authorization.' })
        .optional(),
    allowed_scopes: oauthProviderAllowedScopesSchema.optional(),
    use_pkce: z.boolean().meta({
        description:
            'Whether to use PKCE (Proof Key for Code Exchange) in the authorization flow. Only applies to authorization_code flow. Defaults to true.',
    }),
    revocation_endpoint: z.string().meta({ description: 'Optional OAuth 2.0 revocation endpoint URL.' }).optional(),
    token_params: oauthProviderTokenParamsSchema.optional(),
    created_at: z.string(),
    updated_at: z.string(),
});

export const OAuthProviderSchema = OAuthProviderDataSchema.extend({
    id: z.string(),
}).meta({ id: 'OAuthProvider', description: 'OAuth Provider as returned by the API (with id).' });

export const OAuthProviderArraySchema = z.array(OAuthProviderSchema).meta({ id: 'OAuthProviderArray' });

/**
 * What a create accepts, which is deliberately not what a read returns.
 *
 * `client_secret` goes IN and never comes back out: the read shape carries `has_client_secret`
 * instead. That request/response split is the rule for any component holding a credential, and
 * keeping the two schemas separate is what makes it structural rather than a convention the next
 * handler has to remember.
 */
const oauthProviderPayloadSchema = z.strictObject({
    name: z.string(),
    display_name: z.string(),
    grant_type: z.enum(['authorization_code', 'client_credentials']).optional(),
    authorization_endpoint: z.string().optional(),
    token_endpoint: z.string().optional(),
    client_id: z.string(),
    client_secret: z
        .string()
        .meta({
            description:
                'Optional client secret for confidential clients. Will be encrypted at rest and never returned in API responses.',
        })
        .optional(),
    token_endpoint_auth_method: tokenEndpointAuthMethodSchema.optional(),
    token_endpoint_auth_signing_alg: tokenEndpointAuthSigningAlgSchema.optional(),
    private_key: z
        .string()
        .meta({
            description:
                'PEM private key (PKCS#8 or PKCS#1) that signs the client assertion of private_key_jwt: RSA of 2048 bits or more, or EC P-256. Encrypted at rest and never returned in API responses.',
        })
        .optional(),
    certificate: z
        .string()
        .meta({
            description:
                'PEM X.509 certificate of the private key, as uploaded to the provider (for example a Microsoft Entra app registration). Its public key must match the private key.',
        })
        .optional(),
    default_scopes: z.array(z.string()).optional(),
    allowed_scopes: oauthProviderAllowedScopesSchema.optional(),
    use_pkce: z.boolean().optional(),
    revocation_endpoint: z.string().optional(),
    token_params: oauthProviderTokenParamsSchema.optional(),
});

/**
 * A provider is created with a kebab-case name and a display name and client id that are not empty, as the server
 * already requires. The update payload keeps the same bounds on the fields it carries.
 */
export const CreateOAuthProviderPayloadSchema = oauthProviderPayloadSchema
    .extend({
        name: z.string().regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/),
        display_name: z.string().min(1),
        client_id: z.string().min(1),
    })
    .meta({
        id: 'CreateOAuthProviderPayload',
        description:
            'Payload for creating an OAuth Provider. The client_secret is accepted as plaintext on create and stored ' +
            'encrypted. `private_key_jwt` and a non-empty `allowed_scopes` require the `client_credentials` grant; ' +
            'the grant defaults to `authorization_code`.',
        // The create defaults the grant to authorization_code, and refuses either setting on any grant but
        // client_credentials. The update reads the stored grant, so the rule is the create's alone.
        ...conditional(
            { not: { required: ['grant_type'], properties: { grant_type: { const: 'client_credentials' } } } },
            {
                properties: {
                    token_endpoint_auth_method: { not: { const: 'private_key_jwt' } },
                    allowed_scopes: { maxItems: 0 },
                },
            },
        ),
    });

/**
 * The update contract shares the create fields but makes each optional; the handler writes only the
 * fields present in the request. A field it writes keeps the create bounds: the server refuses a name
 * that is not kebab-case, and the model an empty display name or client id, each with a 400.
 */
export const UpdateOAuthProviderPayloadSchema = oauthProviderPayloadSchema
    .extend({
        name: CreateOAuthProviderPayloadSchema.shape.name,
        display_name: CreateOAuthProviderPayloadSchema.shape.display_name,
        client_id: CreateOAuthProviderPayloadSchema.shape.client_id,
    })
    .partial()
    .meta({
        id: 'UpdateOAuthProviderPayload',
        description:
            'Payload for updating an OAuth Provider. All fields are optional — only provided fields are updated. To clear the client_secret, private_key or certificate, set it to an empty string.',
    });

export const OAuthProviderAuthStatusSchema = z
    .strictObject({
        oauth_provider_id: z.string(),
        oauth_provider_name: z.string(),
        authenticated: z.boolean(),
        expires_at: z.string().optional(),
        scope: z.string().optional(),
        resource: z.string().optional().meta({
            description: 'The RFC 8707 resource the grant was bound to when it was made, if any.',
        }),
    })
    .meta({
        id: 'OAuthProviderAuthStatus',
        description: 'OAuth authentication status for a user against an OAuth Provider.',
    });

export const OAuthProviderGrantQuerySchema = z
    .strictObject({
        resource: z
            .string()
            .optional()
            .meta({
                format: 'uri',
                description:
                    'The RFC 8707 resource of the grant, such as the endpoint of a remote agent that only accepts ' +
                    "tokens issued for it. A grant made for a resource is kept apart from the provider's other " +
                    'grants: authorizing makes it, and the status and disconnect of the same resource read and ' +
                    "remove it. Without it, the provider's shared grant.",
            }),
    })
    .meta({ id: 'OAuthProviderGrantQuery' });

export const OAuthProviderResourceGrantQuerySchema = z
    .strictObject({
        resource: z.string().meta({
            format: 'uri',
            description: "The RFC 8707 resource whose grant is removed, leaving the provider's other grants.",
        }),
    })
    .meta({ id: 'OAuthProviderResourceGrantQuery' });

export const OAuthProviderAuthorizeResponseSchema = z
    .strictObject({
        authorization_url: z.string().optional(),
        state: z.string().optional(),
        connected: z.boolean().optional(),
        resource: z
            .string()
            .meta({
                description:
                    'The RFC 8707 resource the grant is made for, echoed when one was requested. A server that does not bind grants to a resource omits it: a client that asked for one must then not start the flow.',
            })
            .optional(),
    })
    .meta({
        id: 'OAuthProviderAuthorizeResponse',
        description:
            'Response from the OAuth authorize endpoint. For authorization_code flow: contains authorization_url and state for browser redirect. For client_credentials flow: contains connected=true (token was fetched server-side, no redirect needed).',
    });

export const OAuthProviderTokenRequestSchema = z
    .strictObject({
        scope: z
            .string()
            .regex(/\S/)
            .meta({
                description:
                    "Space-separated scopes to request instead of default_scopes (RFC 6749 §3.3), for example a second resource of the same client. Each scope must be in the provider's default_scopes or allowed_scopes, otherwise the request fails with 400. client_credentials providers only. Omit it for the default scopes.",
            })
            .optional(),
    })
    .meta({
        id: 'OAuthProviderTokenRequest',
        description: 'Optional body of the provider token request.',
    });

export const OAuthProviderAccessTokenResponseSchema = z
    .strictObject({
        access_token: z.string(),
    })
    .meta({ id: 'OAuthProviderAccessTokenResponse' });

export const OAuthProviderExchangePayloadSchema = z
    .strictObject({
        code: z.string(),
        state: z.string(),
    })
    .meta({ id: 'OAuthProviderExchangePayload' });

/** Exact production web callback; no userinfo, fragments, wildcards, or whitespace. */
export const McpOAuthRedirectUriSchema = z
    .string()
    .max(2048)
    .regex(/^https:\/\/(?:[^\s/:@?#*\\[\]]+|\[[0-9a-fA-F:.]+\])(?::[0-9]+)?(?:[/?][^\s#*\\]*)?(?![\s\S])/)
    .check(z.url())
    .meta({ format: 'uri', description: 'An exact HTTPS callback URL without credentials, fragments, or wildcards.' });

export const McpOAuthRedirectUrisSchema = z.array(McpOAuthRedirectUriSchema).max(20).meta({
    description:
        'Project-admin registered MCP OAuth callbacks for this installation. Exact matches only. An empty array disables external callbacks.',
});
