import { z } from 'zod';
import { OPTIONAL_OBJECT_ID_PATTERN } from './schema-primitives.js';

/**
 * The contracts for Vertesia's OWN OAuth server: the clients registered against it and the grants
 * their users have approved. Vertesia acting as a client of someone else's authorization server is
 * `./oauth.js`.
 *
 * This module also owns the token server's public authorize, token, device-code, consent, and
 * discovery wire contracts. Standard OAuth responses remain extensible so clients can ignore
 * additional response parameters as required by OAuth; Vertesia-specific request and response
 * objects are strict.
 */

export const OAuthClientTypeSchema = z.enum(['public', 'confidential']).meta({ id: 'OAuthClientType' });

export const OAuthClientStatusSchema = z.enum(['active', 'disabled']).meta({ id: 'OAuthClientStatus' });

export const OAuthRegistrationSourceSchema = z.enum(['admin', 'dynamic']).meta({ id: 'OAuthRegistrationSource' });

export const OAuthProjectBindingModeSchema = z.enum(['user_select', 'fixed']).meta({ id: 'OAuthProjectBindingMode' });

export const OAuthTokenEndpointAuthMethodSchema = z
    .enum(['none', 'client_secret_post', 'client_secret_basic', 'private_key_jwt'])
    .meta({ id: 'OAuthTokenEndpointAuthMethod' });

export const OAuthGrantTypeSchema = z
    .enum([
        'authorization_code',
        'refresh_token',
        'urn:ietf:params:oauth:grant-type:device_code',
        'urn:ietf:params:oauth:grant-type:token-exchange',
    ])
    .meta({ id: 'OAuthGrantType' });

export const OAuthResponseTypeSchema = z.literal('code').meta({ id: 'OAuthResponseType' });

export const OAuthAuthorizationRequestStatusSchema = z
    .enum(['pending', 'denied', 'consumed'])
    .meta({ id: 'OAuthAuthorizationRequestStatus' });

export const OAuthClientRegistrationModeSchema = z
    .enum(['registered', 'client_id_metadata_document'])
    .meta({ id: 'OAuthClientRegistrationMode' });

export const OAuthGrantStatusSchema = z.enum(['active', 'revoked', 'expired']).meta({ id: 'OAuthGrantStatus' });

export const OAuthGrantSortFieldSchema = z
    .enum(['granted_at', 'client_name', 'user_name', 'resource', 'last_used_at', 'expires_at', 'status'])
    .meta({ id: 'OAuthGrantSortField' });

export const OAuthGrantSortOrderSchema = z.enum(['asc', 'desc']).meta({ id: 'OAuthGrantSortOrder' });

/** RFC 8414 metadata is extensible; parsing keeps the standardized fields and ignores extensions. */
export const OAuthAuthorizationServerMetadataSchema = z
    .object({
        issuer: z.string(),
        authorization_endpoint: z.string(),
        token_endpoint: z.string(),
        jwks_uri: z.string(),
        registration_endpoint: z.string().optional(),
        revocation_endpoint: z.string().optional(),
        response_types_supported: z.array(z.string()),
        grant_types_supported: z.array(z.string()),
        code_challenge_methods_supported: z.array(z.string()),
        token_endpoint_auth_methods_supported: z.array(z.string()),
        token_endpoint_auth_signing_alg_values_supported: z.array(z.string()).optional(),
        scopes_supported: z.array(z.string()),
        client_id_metadata_document_supported: z.boolean().optional(),
        authorization_response_iss_parameter_supported: z.boolean().optional(),
        device_authorization_endpoint: z.string().optional(),
        prompt_values_supported: z.array(z.string()).optional(),
        project_selection_supported: z.boolean().optional().meta({
            description:
                'Whether authorization requests accept `project_selection`. A server that does not say so may refuse the parameter.',
        }),
    })
    .meta({ id: 'OAuthAuthorizationServerMetadata' });

export const OAuthClientDisplayMetadataSchema = z
    .strictObject({
        client_uri: z.string().optional(),
        logo_uri: z.string().optional(),
        tos_uri: z.string().optional(),
        policy_uri: z.string().optional(),
    })
    .meta({ id: 'OAuthClientDisplayMetadata' });

const oauthAuthorizeQueryFields = {
    response_type: OAuthResponseTypeSchema,
    client_id: z.string(),
    redirect_uri: z.string(),
    resource: z.string().optional(),
    scope: z.string().optional(),
    state: z.string().optional(),
    code_challenge: z.string(),
    code_challenge_method: z.literal('S256'),
    account_id: z.string().optional(),
    project_id: z.string().optional(),
    prompt: z.string().optional().meta({
        description:
            'OpenID Connect prompt: a space-separated list of none, login, consent and select_account. none cannot be combined with another value.',
    }),
    project_selection: z.literal('true').optional().meta({
        description:
            'The first-party client can ask the user to choose a project. When the requested account or project is not available, or several projects are and none was requested, the token endpoint then refuses the authorization code with `requested_scope_unavailable` or `project_selection_required`, and returns the choices in `project_selection`, instead of opening another project.',
    }),
};

export const OAuthAuthorizeQuerySchema = z.strictObject(oauthAuthorizeQueryFields).meta({ id: 'OAuthAuthorizeQuery' });

export const CreateOAuthAuthorizationRequestPayloadSchema = z
    .strictObject(oauthAuthorizeQueryFields)
    .meta({ id: 'CreateOAuthAuthorizationRequestPayload' });

export const OAuthAuthorizationRequestGeneratedAppSchema = z
    .strictObject({
        tenant_id: z.string(),
        app_name: z.string(),
        version_id: z.string().optional(),
        deployment_alias: z.string().optional(),
    })
    .meta({ id: 'OAuthAuthorizationRequestGeneratedApp' });

export const OAuthAutoApprovalSchema = z
    .strictObject({
        project_id: z.string(),
        granted_scopes: z.array(z.string()).meta({
            description:
                'The scopes to approve: those requested that the user may grant on this project, never an optional one.',
        }),
    })
    .meta({ id: 'OAuthAutoApproval' });

export const OAuthAuthorizationRequestSchema = z
    .strictObject({
        request_id: z.string(),
        user_code: z.string().optional().meta({
            description:
                'User-visible device code to compare with the terminal before approving. Never the secret device_code.',
        }),
        client_id: z.string(),
        client_name: z.string(),
        app_id: z.string().optional(),
        client_metadata: OAuthClientDisplayMetadataSchema.optional(),
        client_registration_mode: OAuthClientRegistrationModeSchema.optional(),
        redirect_uri: z.string(),
        redirect_origin: z.string(),
        resource: z.string().optional(),
        requested_scopes: z.array(z.string()),
        optional_scopes: z.array(z.string()).optional(),
        requested_account_id: z.string().optional(),
        requested_project_id: z.string().optional(),
        generated_app: OAuthAuthorizationRequestGeneratedAppSchema.optional(),
        project_binding_mode: OAuthProjectBindingModeSchema,
        fixed_project_id: z.string().optional(),
        restrict_to_owner_account: z.boolean().optional().meta({
            description:
                'When true, consent must be limited to projects in the OAuth client owning account. False allows any project the approving user can access.',
        }),
        owner_account_id: z
            .string()
            .optional()
            .meta({ description: 'Owning account enforced when restrict_to_owner_account is true.' }),
        consent_required: z.boolean().optional().meta({
            description:
                'False when the authorization server has determined this client may be approved without showing a consent screen. Absent or true means consent must be collected from the user. Granted scopes are clamped to the user permissions by the server in either case, so this controls only whether the user is prompted.',
        }),
        auto_approve: OAuthAutoApprovalSchema.nullable().optional().meta({
            description:
                'The decision of the authorization server for the signed-in user, on an authenticated lookup. An object: the consent page approves the request on this project with these scopes without showing anything. null: the user decides on the consent screen. Absent: the server does not decide (an unauthenticated lookup, or a server that predates this field).',
        }),
        status: OAuthAuthorizationRequestStatusSchema,
        created_at: z.string(),
        expires_at: z.string(),
    })
    .meta({ id: 'OAuthAuthorizationRequest' });

export const ApproveOAuthAuthorizationRequestPayloadSchema = z
    .strictObject({
        project_id: z.string().optional(),
        granted_scopes: z.array(z.string()),
    })
    .meta({ id: 'ApproveOAuthAuthorizationRequestPayload' });

export const OAuthGrantableScopesResponseSchema = z
    .strictObject({
        project_id: z.string(),
        requested_permission_scopes: z.array(z.string()),
        grantable_permission_scopes: z.array(z.string()),
        unavailable_permission_scopes: z.array(z.string()),
        optional_permission_scopes: z.array(z.string()).optional().meta({
            description:
                'Permissions the client did not request but may be granted, which the user holds in this project. A consent screen offers them unselected; a grant made without one never includes them.',
        }),
        default_permission_scopes: z.array(z.string()).optional().meta({
            description:
                'Requested permissions, among the grantable ones, that a consent screen selects by default. Absent or empty: it selects none.',
        }),
    })
    .meta({ id: 'OAuthGrantableScopesResponse' });

export const OAuthAuthorizationDecisionResponseSchema = z
    .strictObject({
        redirect_url: z.string(),
    })
    .meta({ id: 'OAuthAuthorizationDecisionResponse' });

export const OAuthDeviceAuthorizationRequestSchema = z
    .strictObject({
        client_id: z.string(),
        resource: z.string().optional(),
        scope: z.string().optional(),
        project_id: z.string().optional(),
    })
    .meta({ id: 'OAuthDeviceAuthorizationRequest' });

/** RFC 8628 responses can gain extension parameters; consumers parse the standardized fields. */
export const OAuthDeviceAuthorizationResponseSchema = z
    .object({
        device_code: z.string(),
        user_code: z.string(),
        verification_uri: z.string(),
        verification_uri_complete: z.string(),
        expires_in: z.number(),
        interval: z.number(),
    })
    .meta({ id: 'OAuthDeviceAuthorizationResponse' });

/** RFC 6749 requires clients to ignore unrecognized token response parameters. */
export const OAuthTokenResponseSchema = z
    .object({
        access_token: z.string(),
        token_type: z.string().regex(/^bearer$/i),
        expires_in: z.number(),
        scope: z.string().optional(),
        refresh_token: z.string().optional(),
        /**
         * Lifetime in seconds of `refresh_token`, from the moment this response was issued.
         *
         * Not an RFC 6749 parameter — refresh tokens there are opaque and undated — but clients that
         * persist the token need it to report when the stored credential dies. Every refresh token
         * this server returns is newly minted (the refresh grant rotates), so this is always the full
         * lifetime and never a remaining one.
         */
        refresh_token_expires_in: z.number().optional(),
        id_token: z.string().optional(),
    })
    .meta({ id: 'OAuthTokenResponse' });

/**
 * A client's registration, without its issued id.
 *
 * Split from {@link OAuthClientSchema} because `OAuthClient extends OAuthClientData` in the published
 * types and both names are exported. No `id` in its meta, so it is never a component: the document
 * publishes these properties inline under `OAuthClient`, with `client_id` last.
 */
export const OAuthClientDataSchema = z.strictObject({
    app_id: z.string().optional().meta({
        description:
            'App managing this client. Generic updates and deletion are prohibited; configure it through the app. Authorization requires a current installation and user app access.',
    }),
    client_name: z.string(),
    client_type: OAuthClientTypeSchema,
    redirect_uris: z.array(z.string()),
    grant_types: z.array(OAuthGrantTypeSchema),
    response_types: z.array(OAuthResponseTypeSchema),
    token_endpoint_auth_method: OAuthTokenEndpointAuthMethodSchema,
    jwks_uri: z.string().url().optional(),
    allowed_scopes: z.array(z.string()),
    default_scopes: z.array(z.string()).optional(),
    registration_source: OAuthRegistrationSourceSchema,
    status: OAuthClientStatusSchema,
    project_binding_mode: OAuthProjectBindingModeSchema,
    fixed_project_id: z.string().optional(),
    restrict_to_owner_account: z
        .boolean()
        .meta({
            description:
                'When true (the default for new clients), the client may only be authorized for projects in its owning account/organization. Set to false to allow authorization for any project the approving user can access, regardless of account — required for OAuth/MCP clients used across organizations. The owning account itself is internal and not exposed here.',
        })
        .optional(),
    metadata: z.looseObject({}).optional(),
    created_by: z.string().optional(),
    client_secret_configured: z.boolean().optional(),
    created_at: z.string(),
    updated_at: z.string(),
});

export const OAuthClientSchema = OAuthClientDataSchema.extend({
    client_id: z.string(),
}).meta({ id: 'OAuthClient' });

export const OAuthClientArraySchema = z.array(OAuthClientSchema).meta({ id: 'OAuthClientArray' });

/**
 * The create response, which is the read shape plus the one field that is never readable again.
 *
 * `client_secret` is returned exactly once, by the call that generates it; every later read of the
 * same client publishes `client_secret_configured` instead. Two components rather than one optional
 * field on `OAuthClient` is what keeps that one-time disclosure visible in the document.
 */
export const OAuthClientCreateResponseSchema = OAuthClientSchema.extend({
    client_secret: z.string().optional(),
}).meta({ id: 'OAuthClientCreateResponse' });

export const OAuthClientScopeMetadataSchema = z
    .strictObject({
        supported_scopes: z.array(z.string()),
    })
    .meta({ id: 'OAuthClientScopeMetadata' });

/**
 * A redirect URI a client registers. The server parses it as a URL and applies RFC 8252: `https`, `http` on a
 * loopback host only, or a reverse-domain private-use scheme (`com.example.app:/callback`), with no fragment. Only the
 * wildcard ban is a pattern: the rest depends on how a URL parser reads the value, which no pattern states exactly.
 */
const RedirectUriSchema = z
    .string()
    .regex(/^[^*]*$/)
    .meta({
        description:
            'An absolute URI: `https`, `http` on `localhost`, `127.0.0.1` or `[::1]` only, or a reverse-domain ' +
            'private-use scheme such as `com.example.app:/callback`. Wildcards (`*`) and fragments are refused.',
    });

export const CreateOAuthClientPayloadSchema = z
    .strictObject({
        client_name: z.string(),
        client_type: OAuthClientTypeSchema.optional(),
        // Every client registers at least one redirect URI, which the server checks on create and on update.
        redirect_uris: z.array(RedirectUriSchema).min(1),
        grant_types: z.array(OAuthGrantTypeSchema).optional(),
        response_types: z.array(OAuthResponseTypeSchema).optional(),
        token_endpoint_auth_method: OAuthTokenEndpointAuthMethodSchema.optional(),
        jwks_uri: z.string().url().optional(),
        allowed_scopes: z.array(z.string()).optional(),
        default_scopes: z.array(z.string()).optional(),
        project_binding_mode: OAuthProjectBindingModeSchema.optional(),
        fixed_project_id: z.string().optional(),
        restrict_to_owner_account: z.boolean().optional(),
        client_secret: z.string().optional(),
        metadata: z.looseObject({}).optional(),
    })
    .meta({ id: 'CreateOAuthClientPayload' });

/**
 * Not `.partial()` of the create payload, and the difference is deliberate rather than an oversight
 * to tidy up: an update accepts `status`, which a create does not (a new client is always `active`),
 * and cannot accept `client_type`, which is fixed at registration because the auth method and secret
 * are decided from it. Deriving one from the other would publish both of those wrong.
 */
export const UpdateOAuthClientPayloadSchema = z
    .strictObject({
        client_name: z.string().optional(),
        redirect_uris: z.array(RedirectUriSchema).min(1).optional(),
        grant_types: z.array(OAuthGrantTypeSchema).optional(),
        response_types: z.array(OAuthResponseTypeSchema).optional(),
        token_endpoint_auth_method: OAuthTokenEndpointAuthMethodSchema.optional(),
        jwks_uri: z.string().url().optional(),
        allowed_scopes: z.array(z.string()).optional(),
        default_scopes: z.array(z.string()).optional(),
        status: OAuthClientStatusSchema.optional(),
        revoke_previous_client_secret: z.boolean().optional().meta({
            description: 'Immediately revoke the previous rotation secret while retaining the current secret.',
        }),
        project_binding_mode: OAuthProjectBindingModeSchema.optional(),
        fixed_project_id: z.string().optional(),
        restrict_to_owner_account: z.boolean().optional(),
        client_secret: z.string().optional(),
        metadata: z.looseObject({}).optional(),
    })
    .meta({ id: 'UpdateOAuthClientPayload' });

export const UpdateOAuthClientStatusPayloadSchema = z
    .strictObject({
        status: OAuthClientStatusSchema,
    })
    .meta({ id: 'UpdateOAuthClientStatusPayload' });

export const OAuthGrantSchema = z
    .strictObject({
        grant_id: z.string(),
        client_id: z.string(),
        client_name: z.string(),
        user_id: z.string(),
        user_name: z.string().optional(),
        user_email: z.string().optional(),
        account_id: z.string(),
        project_id: z.string(),
        resource: z.string(),
        scope: z.array(z.string()),
        status: OAuthGrantStatusSchema,
        token_count: z.number(),
        granted_at: z.string(),
        created_at: z.string(),
        last_used_at: z.string().optional(),
        expires_at: z.string().optional(),
    })
    .meta({ id: 'OAuthGrant' });

/**
 * What `?status=` accepts: every {@link OAuthGrantStatusSchema} member, plus `all` for "do not filter".
 *
 * Written out rather than composed from the status enum, because the two are published differently
 * and have to be: a query parameter is expanded inline, so a union would reach the document as an
 * `anyOf` of a `$ref` and a `const` — a shape no generator turns into a usable enum, and one this
 * parameter has never had. `oauth-grant-status-filter.test.ts` pins the members to the status enum
 * plus the sentinel so the two cannot drift apart silently.
 */
const OAuthGrantStatusFilterSchema = z.enum(['active', 'revoked', 'expired', 'all']);

/**
 * The listing filters, shared with the bulk revoke body because `BulkRevokeOAuthGrantsPayload
 * extends ListOAuthGrantsQuery` — selecting grants to revoke is selecting grants to list, and two
 * copies of ten filters would be two chances for the selection to mean something different from the
 * preview the caller looked at.
 */
const oauthGrantFilterFields = {
    // Each ID is cast to an ObjectId, so any other value is refused with a 400; an empty one is no filter.
    account_id: z.string().regex(OPTIONAL_OBJECT_ID_PATTERN).optional(),
    project_id: z.string().regex(OPTIONAL_OBJECT_ID_PATTERN).optional(),
    user_id: z.string().regex(OPTIONAL_OBJECT_ID_PATTERN).optional(),
    client_id: z.string().optional(),
    resource: z.string().optional(),
    status: OAuthGrantStatusFilterSchema.optional(),
    limit: z.number().optional(),
    offset: z.number().optional(),
    sort_by: OAuthGrantSortFieldSchema.optional(),
    sort_order: OAuthGrantSortOrderSchema.optional(),
};

// The listing refuses a negative page. Its cap on `limit` is a clamp, not a refusal, so it is not published. The bulk
// revoke payload shares the filter fields but ignores the page, so the bound is the listing's alone.
export const ListOAuthGrantsQuerySchema = z
    .strictObject({
        ...oauthGrantFilterFields,
        limit: z.number().min(0).optional(),
        offset: z.number().min(0).optional(),
    })
    .meta({ id: 'ListOAuthGrantsQuery' });

export const RevokeOAuthGrantQuerySchema = z
    .strictObject({
        include_consent: z.boolean().optional(),
    })
    .meta({ id: 'RevokeOAuthGrantQuery' });

export const BulkRevokeOAuthGrantsPayloadSchema = z
    .strictObject({
        ...oauthGrantFilterFields,
        grant_ids: z.array(z.string()).optional(),
        include_consent: z.boolean().optional(),
    })
    .meta({ id: 'BulkRevokeOAuthGrantsPayload' });

export const OAuthGrantListResponseSchema = z
    .strictObject({
        grants: z.array(OAuthGrantSchema),
        total_count: z.number(),
        limit: z.number(),
        offset: z.number(),
    })
    .meta({ id: 'OAuthGrantListResponse' });

export const OAuthGrantRevokeResponseSchema = z
    .strictObject({
        revoked_tokens: z.number(),
        revoked_consents: z.number(),
    })
    .meta({ id: 'OAuthGrantRevokeResponse' });

export const OAuthLoginPayloadSchema = z
    .strictObject({
        id_token: z.string().min(1),
        account_id: z.string().optional(),
        project_id: z.string().optional(),
    })
    .meta({ id: 'OAuthLoginPayload' });
export const OAuthLoginDecisionResponseSchema = z
    .strictObject({
        redirect_url: z.string().optional(),
        consent_url: z.string().optional(),
    })
    .meta({ id: 'OAuthLoginDecisionResponse' });

export const OAuthLoginUserNotFoundResponseSchema = z
    .strictObject({
        error: z.literal('user_not_found'),
        ensure_user_url: z.string(),
    })
    .meta({ id: 'OAuthLoginUserNotFoundResponse' });

export const OAuthLoginRequestNotFoundResponseSchema = z
    .strictObject({
        error: z.literal('not_found'),
        message: z.string(),
    })
    .meta({
        id: 'OAuthLoginRequestNotFoundResponse',
        description:
            'The authorization request, or the client it was issued for, does not exist or is no longer available.',
    });

export const OAuthLoginNotFoundResponseSchema = z
    .discriminatedUnion('error', [OAuthLoginUserNotFoundResponseSchema, OAuthLoginRequestNotFoundResponseSchema])
    .meta({
        id: 'OAuthLoginNotFoundResponse',
        description:
            'Why a login could not complete: `user_not_found` when the user must be provisioned before retrying, `not_found` when the authorization request cannot be completed.',
    });

const federationId = z.string().regex(/^[a-fA-F0-9]{24}$/);
export const OidcFederationConnectionPayloadSchema = z
    .strictObject({
        name: z.string().min(1).max(200),
        issuer: z.string().url(),
        jwks_uri: z.string().url().optional(),
        external_id_claim: z.string().min(1).max(256).regex(/\S/).meta({
            description:
                'Exact top-level verified token claim matched to SCIM externalId within the owning provisioning account.',
        }),
        allowed_audiences: z.array(z.string().min(1)).min(1).max(20),
        allowed_algorithms: z
            .array(z.enum(['RS256', 'ES256']))
            .min(1)
            .max(2),
        subject_token_type: z.enum([
            'urn:ietf:params:oauth:token-type:jwt',
            'urn:ietf:params:oauth:token-type:id_token',
            'urn:ietf:params:oauth:token-type:access_token',
        ]),
        required_claims: z.record(z.string(), z.string()).optional().meta({
            description: 'Exact string matches against verified top-level IdP claims, such as tenant or azp.',
        }),
        all_projects: z.boolean().optional().meta({
            description:
                'Explicitly allow all current and future projects in the owning organization, subject to the user’s current access. Defaults to false for existing allowlists. When true, allowed_project_ids must be empty.',
        }),
        allowed_project_ids: z.array(federationId).max(100).meta({
            description: 'Explicit project allowlist. Must contain 1–100 projects unless all_projects is true.',
        }),
        allowed_client_ids: z.array(z.string().min(1).max(256)).min(1).max(20).optional().meta({
            description:
                'When set, require authentication by one of these account-owned confidential OAuth clients. Omit to allow exchanges without separate client authentication.',
        }),
        allowed_scopes: z.array(z.string().min(1)).min(1).max(100).optional().meta({
            description:
                'Optional restriction on delegable Vertesia permissions. Omit to use the user’s current permissions, including account:admin at the level the user holds it: on the organization for an organization administrator, on the selected project for a project administrator. A connection bound to an app delegates account:admin to organization administrators only. An explicit list further restricts the grant, and delegates account:admin only when it names it.',
        }),
        app_name: z.string().min(1).max(200).nullable().optional().meta({
            description:
                'Bind the connection to one app installed in this organization. Exchanged tokens are then entitled to this app only, and users who cannot use the app are refused. On create, omit it or send null for a connection that is not bound to an app. On update, null removes the binding and an omitted field keeps the current one.',
        }),
        max_token_ttl_seconds: z.number().int().min(30).max(300),
        max_subject_token_age_seconds: z.number().int().min(30).max(86400).optional().meta({
            description:
                'Maximum age since the signed iat claim. Defaults to 3600 seconds; 60 seconds of clock tolerance applies.',
        }),
        enabled: z.boolean(),
    })
    .meta({ id: 'OidcFederationConnectionPayload' });
export const OidcFederationConnectionSchema = OidcFederationConnectionPayloadSchema.extend({
    app_name: z.string().min(1).max(200).optional().meta({
        description:
            'The one app this connection is bound to: exchanged tokens are entitled to this app only, and users who cannot use the app are refused. Absent for a connection that is not bound to an app.',
    }),
    id: federationId,
    account_id: federationId,
    max_subject_token_age_seconds: z.number().int().min(30).max(86400),
}).meta({ id: 'OidcFederationConnection' });
export const OidcFederationConnectionArraySchema = z
    .array(OidcFederationConnectionSchema)
    .meta({ id: 'OidcFederationConnectionArray' });
export const OAuthTokenExchangeRequestSchema = z
    .strictObject({
        grant_type: z.literal('urn:ietf:params:oauth:grant-type:token-exchange'),
        subject_token: z.string().min(1).max(65536),
        subject_token_type: OidcFederationConnectionPayloadSchema.shape.subject_token_type,
        requested_token_type: z.literal('urn:ietf:params:oauth:token-type:access_token').optional(),
        federation_connection_id: federationId,
        client_id: z.string().min(1).max(256).optional(),
        client_secret: z.string().min(1).max(4096).optional(),
        client_assertion: z.string().min(1).max(16384).optional(),
        client_assertion_type: z.literal('urn:ietf:params:oauth:client-assertion-type:jwt-bearer').optional(),
        project_id: federationId,
        resource: z.string().min(1).optional().meta({
            description:
                "Target OAuth resource. Defaults to the deployment's API base URL or the OAuth tenant's resource.",
        }),
        scope: z.string().min(1).max(4096).optional().meta({
            description:
                'Optional space-separated permission subset. Omit to use current user permissions within the connection policy. Refused on the connection of a service account, whose access is fixed.',
        }),
    })
    .meta({ id: 'OAuthTokenExchangeRequest' });
export const OAuthTokenExchangeResponseSchema = OAuthTokenResponseSchema.omit({
    refresh_token: true,
    refresh_token_expires_in: true,
    id_token: true,
})
    .extend({
        token_type: z.literal('Bearer'),
        issued_token_type: z.literal('urn:ietf:params:oauth:token-type:access_token'),
    })
    .meta({ id: 'OAuthTokenExchangeResponse' });
