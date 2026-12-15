import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    BeginSharePointOrganizationLinkPayload,
    CompleteInteractiveSharePointLinkPayload,
    ConfigureSharePointOrganizationReaderPayload,
    SharePointGrantSiteAccessPayload,
    SharePointGrantSiteAccessResponse,
    SharePointLibraryRequest,
    SharePointLibraryRequests,
    SharePointLibraryRequestsQuery,
    SharePointOnboardingCapabilities,
    SharePointOrganization,
    SharePointOrganizationLinkAttempt,
    SharePointOrganizations,
    SharePointRequestProject,
    SharePointSiteGrantCommands,
    SharePointSiteGrantCommandsQuery,
    SharePointTrialAuthorizeUrlQuery,
    SharePointTrialAuthorizeUrlResponse,
    SharePointTrialBootstrapPayload,
    SharePointTrialBootstrapResponse,
    SharePointTrialExchangePayload,
    SharePointTrialLibrariesQuery,
    SharePointTrialLibrariesResponse,
    SharePointTrialSession,
    SharePointTrialSitesQuery,
    SharePointTrialSitesResponse,
} from '@vertesia/common';

export default class SharePointOnboardingApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/sharepoint-onboarding');
    }

    getCapabilities(): Promise<SharePointOnboardingCapabilities> {
        return this.get('/capabilities');
    }

    getTrialAuthorizeUrl(query: SharePointTrialAuthorizeUrlQuery): Promise<SharePointTrialAuthorizeUrlResponse> {
        return this.get('/trial/authorize-url', { query });
    }

    exchangeTrialCode(payload: SharePointTrialExchangePayload): Promise<SharePointTrialSession> {
        return this.post('/trial/exchange', { payload });
    }

    listTrialSites(query: SharePointTrialSitesQuery): Promise<SharePointTrialSitesResponse> {
        return this.get('/trial/sites', { query });
    }

    listTrialLibraries(query: SharePointTrialLibrariesQuery): Promise<SharePointTrialLibrariesResponse> {
        return this.get('/trial/libraries', { query });
    }

    bootstrapTrial(payload: SharePointTrialBootstrapPayload): Promise<SharePointTrialBootstrapResponse> {
        return this.post('/trial/bootstrap', { payload });
    }

    beginOrganizationLink(payload: BeginSharePointOrganizationLinkPayload): Promise<SharePointOrganizationLinkAttempt> {
        return this.post('/organization/link-attempts', { payload });
    }

    completeInteractiveOrganizationLink(
        payload: CompleteInteractiveSharePointLinkPayload,
    ): Promise<SharePointOrganization> {
        return this.post('/organization/link-interactive', { payload });
    }

    getSiteGrantCommands(query: SharePointSiteGrantCommandsQuery): Promise<SharePointSiteGrantCommands> {
        return this.get('/organization/site-grant-commands', { query });
    }

    grantSiteAccess(payload: SharePointGrantSiteAccessPayload): Promise<SharePointGrantSiteAccessResponse> {
        return this.post('/organization/grant-site-access', { payload });
    }

    listOrganizations(): Promise<SharePointOrganizations> {
        return this.get('/organization');
    }

    getOrganization(tenantId: string): Promise<SharePointOrganization> {
        return this.get(`/organization/${encodeURIComponent(tenantId)}`);
    }

    configureOrganizationReader(
        tenantId: string,
        payload: ConfigureSharePointOrganizationReaderPayload,
    ): Promise<SharePointOrganization> {
        return this.put(`/organization/${encodeURIComponent(tenantId)}/reader`, { payload });
    }

    removeOrganizationReader(tenantId: string): Promise<SharePointOrganization> {
        return this.del(`/organization/${encodeURIComponent(tenantId)}/reader`);
    }

    listLibraryRequests(query?: SharePointLibraryRequestsQuery): Promise<SharePointLibraryRequests> {
        return this.get('/library-requests', { query });
    }

    getLibraryRequest(id: string): Promise<SharePointLibraryRequest> {
        return this.get(`/library-requests/${encodeURIComponent(id)}`);
    }

    refreshLibraryRequest(id: string): Promise<SharePointLibraryRequest> {
        return this.post(`/library-requests/${encodeURIComponent(id)}/refresh`);
    }

    resolveRequestProject(id: string): Promise<SharePointRequestProject> {
        return this.get(`/library-requests/${encodeURIComponent(id)}/project`);
    }
}
