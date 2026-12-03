import { z } from 'zod';

const guid = z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/);
const id = z.string().regex(/^[0-9a-f]{24}$/);
const state = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const SharePointRegionSchema = z
    .strictObject({ region: z.string().min(1).meta({ description: 'Assigned Vertesia region identifier.' }) })
    .meta({ id: 'SharePointRegion' });

export const BeginSharePointOrganizationLinkPayloadSchema = z
    .strictObject({ tenant_id: guid })
    .meta({ id: 'BeginSharePointOrganizationLinkPayload' });

export const SharePointOrganizationLinkAttemptSchema = z
    .strictObject({ state, expires_at: z.iso.datetime() })
    .meta({ id: 'SharePointOrganizationLinkAttempt' });

export const CompleteSharePointOrganizationLinkPayloadSchema = z
    .strictObject({ state })
    .meta({ id: 'CompleteSharePointOrganizationLinkPayload' });

export const ConfigureSharePointOrganizationReaderPayloadSchema = z
    .strictObject({
        client_id: guid.optional(),
        reader_kind: z.enum(['federated', 'managed']).optional().meta({
            description:
                'federated uses a customer-owned single-tenant Entra app with OIDC federation; managed uses Vertesia’s multi-tenant reader app consented once by a Microsoft administrator.',
        }),
    })
    .meta({ id: 'ConfigureSharePointOrganizationReaderPayload' });

export const SharePointOrganizationReaderSchema = z
    .strictObject({
        client_id: guid,
        reader_kind: z.enum(['federated', 'managed']).optional(),
        issuer: z.url().optional(),
        subject: z.string().min(1).optional(),
        audience: z.string().min(1).optional(),
    })
    .meta({ id: 'SharePointOrganizationReader' });

export const SharePointOnboardingCapabilitiesSchema = z
    .strictObject({
        region: z.string().min(1).optional(),
        delegated_trial_available: z.boolean(),
        managed_reader_available: z.boolean(),
        managed_reader_client_id: guid.optional(),
        managed_reader_consent_url: z.url().optional(),
        interactive_link_available: z.boolean(),
        trial_default_sample_percent: z.number().int().min(1).max(100),
        trial_duration_days: z.number().int().min(1).max(365),
        trial_max_libraries: z.number().int().min(1).max(100),
    })
    .meta({ id: 'SharePointOnboardingCapabilities' });

export const SharePointTrialAuthorizeUrlQuerySchema = z
    .strictObject({
        redirect_uri: z.url(),
        purpose: z.enum(['trial', 'interactive_link', 'site_grant']).optional(),
        tenant_id: guid.optional(),
        site_id: z.string().min(1).optional(),
    })
    .meta({ id: 'SharePointTrialAuthorizeUrlQuery' });

export const SharePointTrialAuthorizeUrlResponseSchema = z
    .strictObject({
        authorize_url: z.url(),
        state: z.string().min(16),
    })
    .meta({ id: 'SharePointTrialAuthorizeUrlResponse' });

export const SharePointTrialExchangePayloadSchema = z
    .strictObject({
        code: z.string().min(1),
        state: z.string().min(16),
        redirect_uri: z.url(),
    })
    .meta({ id: 'SharePointTrialExchangePayload' });

export const SharePointTrialSessionSchema = z
    .strictObject({
        session_id: z.string().min(16),
        tenant_id: guid,
        user_email: z.string().optional(),
        user_name: z.string().optional(),
        expires_at: z.iso.datetime(),
    })
    .meta({ id: 'SharePointTrialSession' });

export const SharePointTrialSitesQuerySchema = z
    .strictObject({
        session_id: z.string().min(16),
        search: z.string().max(200).optional(),
    })
    .meta({ id: 'SharePointTrialSitesQuery' });

export const SharePointTrialSiteSchema = z
    .strictObject({
        id: z.string().min(1),
        name: z.string().min(1),
        display_name: z.string().min(1),
        web_url: z.url(),
    })
    .meta({ id: 'SharePointTrialSite' });

export const SharePointTrialSitesResponseSchema = z
    .strictObject({
        sites: z.array(SharePointTrialSiteSchema),
    })
    .meta({ id: 'SharePointTrialSitesResponse' });

export const SharePointTrialLibrariesQuerySchema = z
    .strictObject({
        session_id: z.string().min(16),
        site_id: z.string().min(1),
    })
    .meta({ id: 'SharePointTrialLibrariesQuery' });

export const SharePointTrialLibrarySchema = z
    .strictObject({
        id: z.string().min(1),
        drive_id: z.string().min(1),
        list_id: z.string().min(1).optional(),
        name: z.string().min(1),
        web_url: z.url(),
    })
    .meta({ id: 'SharePointTrialLibrary' });

export const SharePointTrialLibrariesResponseSchema = z
    .strictObject({
        libraries: z.array(SharePointTrialLibrarySchema),
    })
    .meta({ id: 'SharePointTrialLibrariesResponse' });

export const SharePointTrialBootstrapPayloadSchema = z
    .strictObject({
        session_id: z.string().min(16),
        site_hostname: z
            .string()
            .max(253)
            .regex(/^[a-zA-Z0-9][a-zA-Z0-9-]*\.sharepoint\.com$/)
            .optional(),
        site_collection_id: guid.optional(),
        web_id: guid.optional(),
        list_id: guid.optional(),
        site_id: z.string().min(1).optional(),
        drive_id: z.string().min(1).optional(),
        site_url: z.url().optional(),
        library_url: z.url().optional(),
        library_name: z.string().min(1).max(200).optional(),
        project_name: z.string().min(1).max(128).optional(),
        sample_percent: z.number().int().min(1).max(100).optional(),
        start_sample: z.boolean().optional(),
    })
    .meta({ id: 'SharePointTrialBootstrapPayload' });

export const SharePointTrialBootstrapResponseSchema = z
    .strictObject({
        account_id: id,
        project_id: id,
        binding_id: id,
        source_id: id,
        library_name: z.string().min(1),
        site_url: z.url(),
        library_url: z.url(),
        reader_mode: z.enum(['organization', 'delegated']),
        trial_expires_at: z.iso.datetime(),
        sample_percent: z.number().int().min(1).max(100),
        sample_started: z.boolean(),
        managed_llm_configured: z.boolean(),
    })
    .meta({ id: 'SharePointTrialBootstrapResponse' });

export const SharePointDiscoveredTypeCountSchema = z
    .strictObject({
        id: z.string().min(1),
        name: z.string().min(1),
        count: z.number().int().min(0),
    })
    .meta({ id: 'SharePointDiscoveredTypeCount' });

export const SharePointEntryLibraryStatusSchema = z
    .strictObject({
        mode: z.enum(['organization', 'trial']),
        binding_id: id,
        project_id: id.optional(),
        source_id: id.optional(),
        library_name: z.string().min(1),
        site_url: z.url(),
        library_url: z.url(),
        stage: z.enum([
            'pending_approval',
            'provisioning_project',
            'configure_reader',
            'ready',
            'disconnecting',
            'disconnected',
        ]),
        sync_state: z.string().optional(),
        last_sync_at: z.iso.datetime().optional(),
        document_count: z.number().int().min(0),
        types_discovered: z.array(SharePointDiscoveredTypeCountSchema),
        trial_expires_at: z.iso.datetime().optional(),
        sample_percent: z.number().int().min(1).max(100).optional(),
    })
    .meta({ id: 'SharePointEntryLibraryStatus' });

export const SharePointLibraryQuickSearchPayloadSchema = z
    .strictObject({
        site_hostname: z
            .string()
            .max(253)
            .regex(/^[a-zA-Z0-9][a-zA-Z0-9-]*\.sharepoint\.com$/),
        site_collection_id: guid,
        web_id: guid,
        list_id: guid,
        query: z.string().min(1).max(500),
        limit: z.number().int().min(1).max(20).optional(),
    })
    .meta({ id: 'SharePointLibraryQuickSearchPayload' });

export const SharePointLibraryQuickSearchHitSchema = z
    .strictObject({
        id: z.string().min(1),
        name: z.string().min(1),
        type_name: z.string().optional(),
        location: z.string().optional(),
        web_url: z.url().optional(),
        snippet: z.string().optional(),
        properties: z.record(z.string(), z.unknown()).optional(),
    })
    .meta({ id: 'SharePointLibraryQuickSearchHit' });

export const SharePointLibraryQuickSearchResponseSchema = z
    .strictObject({
        binding_id: id,
        total: z.number().int().min(0),
        results: z.array(SharePointLibraryQuickSearchHitSchema),
    })
    .meta({ id: 'SharePointLibraryQuickSearchResponse' });

export const CompleteInteractiveSharePointLinkPayloadSchema = z
    .strictObject({
        code: z.string().min(1),
        state: z.string().min(16),
        redirect_uri: z.url(),
    })
    .meta({ id: 'CompleteInteractiveSharePointLinkPayload' });

export const SharePointSiteGrantCommandsQuerySchema = z
    .strictObject({
        tenant_id: guid,
        site_id: z.string().min(1).optional(),
        site_hostname: z
            .string()
            .max(253)
            .regex(/^[a-zA-Z0-9][a-zA-Z0-9-]*\.sharepoint\.com$/)
            .optional(),
        site_collection_id: guid.optional(),
        web_id: guid.optional(),
    })
    .meta({ id: 'SharePointSiteGrantCommandsQuery' });

export const SharePointSiteGrantCommandsSchema = z
    .strictObject({
        tenant_id: guid,
        site_id: z.string().min(1),
        reader_client_id: guid,
        powershell_command: z.string().min(1),
        graph_cli_command: z.string().min(1),
        graph_explorer_url: z.url(),
        can_grant_directly: z.boolean(),
    })
    .meta({ id: 'SharePointSiteGrantCommands' });

export const SharePointGrantSiteAccessPayloadSchema = z
    .strictObject({
        code: z.string().min(1),
        state: z.string().min(16),
        redirect_uri: z.url(),
        tenant_id: guid,
        site_id: z.string().min(1),
    })
    .meta({ id: 'SharePointGrantSiteAccessPayload' });

export const SharePointGrantSiteAccessResponseSchema = z
    .strictObject({
        tenant_id: guid,
        site_id: z.string().min(1),
        reader_client_id: guid,
        granted: z.boolean(),
    })
    .meta({ id: 'SharePointGrantSiteAccessResponse' });

export const SharePointOrganizationSchema = z
    .strictObject({
        tenant_id: guid,
        linked_at: z.iso.datetime(),
        reader: SharePointOrganizationReaderSchema.optional(),
    })
    .meta({ id: 'SharePointOrganization' });

export const SharePointOrganizationsSchema = z
    .strictObject({ organizations: z.array(SharePointOrganizationSchema) })
    .meta({ id: 'SharePointOrganizations' });

const libraryContext = {
    site_hostname: z
        .string()
        .max(253)
        .regex(/^[a-zA-Z0-9][a-zA-Z0-9-]*\.sharepoint\.com$/),
    site_collection_id: guid,
    web_id: guid,
    list_id: guid,
};

export const SharePointLibraryContextSchema = z.strictObject(libraryContext).meta({ id: 'SharePointLibraryContext' });

const status = z.enum([
    'pending_resolution',
    'awaiting_site_grant',
    'library_unavailable',
    'awaiting_approval',
    'approved',
    'connected',
    'disconnected',
]);

export const SharePointLibraryReceiptSchema = z.strictObject({ id, status }).meta({ id: 'SharePointLibraryReceipt' });

export const SharePointLibraryRequestSchema = z
    .strictObject({
        ...libraryContext,
        id,
        tenant_id: guid,
        binding_id: id.optional(),
        site_url: z.url().optional(),
        library_url: z.url().optional(),
        library_name: z.string().min(1).optional(),
        status,
        created_at: z.iso.datetime(),
    })
    .meta({ id: 'SharePointLibraryRequest' });

export const SharePointLibraryRequestsSchema = z
    .strictObject({ requests: z.array(SharePointLibraryRequestSchema), next_cursor: id.optional() })
    .meta({ id: 'SharePointLibraryRequests' });

export const SharePointLibraryRequestsQuerySchema = z
    .strictObject({ cursor: id.optional() })
    .meta({ id: 'SharePointLibraryRequestsQuery' });

export const SharePointRequestProjectSchema = z
    .strictObject({ project_id: id, binding_id: id.optional(), source_id: z.string().min(1).optional() })
    .meta({ id: 'SharePointRequestProject' });
