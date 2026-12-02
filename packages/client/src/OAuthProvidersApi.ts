import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    CreateOAuthProviderPayload,
    OAuthProvider,
    OAuthProviderAccessTokenResponse,
    OAuthProviderAuthorizeResponse,
    OAuthProviderAuthStatus,
    OAuthProviderGrantQuery,
    OAuthProviderResourceGrantQuery,
    OAuthProviderTokenRequest,
    SuccessResponse,
    UpdateOAuthProviderPayload,
} from '@vertesia/common';

export default class OAuthProvidersApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/oauth-providers');
    }

    list(): Promise<OAuthProvider[]> {
        return this.get('/');
    }

    retrieve(id: string): Promise<OAuthProvider> {
        return this.get(`/${id}`);
    }

    create(payload: CreateOAuthProviderPayload): Promise<OAuthProvider> {
        return this.post('/', { payload });
    }

    update(id: string, payload: UpdateOAuthProviderPayload): Promise<OAuthProvider> {
        return this.put(`/${id}`, { payload });
    }

    /**
     * `SuccessResponse`, not `void`: the endpoint has always returned `{ success: true }` and the
     * document has always published it. Typing it as `void` meant a caller could not read the one
     * field it sends without casting.
     */
    remove(id: string): Promise<SuccessResponse> {
        return this.del(`/${id}`);
    }

    /**
     * Starts the authorization of the current user. With `resource`, the grant is made for that RFC 8707 resource, as
     * a remote agent that only accepts tokens issued for its endpoint requires, and kept apart from the provider's
     * other grants.
     *
     * A server older than this option ignores it and starts a flow for the provider's grant bound to no resource,
     * which completing would replace. Such a server does not echo the resource back, so this throws before the caller
     * sends anyone to the authorization URL.
     */
    async authorize(id: string, query: OAuthProviderGrantQuery = {}): Promise<OAuthProviderAuthorizeResponse> {
        const response: OAuthProviderAuthorizeResponse = await this.get(`/${id}/authorize`, grantQuery(query));
        if (query.resource !== undefined && response.resource !== query.resource) {
            throw new Error(
                'The server cannot authorize a grant for a single resource; update it before connecting this account',
            );
        }
        return response;
    }

    exchange(code: string, state: string): Promise<SuccessResponse> {
        return this.post('/exchange', { payload: { code, state } });
    }

    /** The current user's grant; with `resource`, the grant made for that resource. */
    async getStatus(id: string, query: OAuthProviderGrantQuery = {}): Promise<OAuthProviderAuthStatus> {
        const status: OAuthProviderAuthStatus = await this.get(`/${id}/status`, grantQuery(query));
        // A server older than `resource` answers for the provider's other grant: that one is not the one asked for.
        if (query.resource && status.authenticated && status.resource !== query.resource) {
            return {
                oauth_provider_id: status.oauth_provider_id,
                oauth_provider_name: status.oauth_provider_name,
                authenticated: false,
            };
        }
        return status;
    }

    connect(id: string): Promise<SuccessResponse> {
        return this.post(`/${id}/connect`, { payload: {} });
    }

    /**
     * Get an access token from the provider. With `scope`, asks for those scopes instead of the provider's default
     * scopes; each must be in the provider's `default_scopes` or `allowed_scopes` (client_credentials providers only).
     */
    getToken(id: string, request: OAuthProviderTokenRequest = {}): Promise<OAuthProviderAccessTokenResponse> {
        return this.post(`/${id}/token`, { payload: request });
    }

    /**
     * Removes the current user's grant; with `resource`, the grant made for that resource only. A resource grant has a
     * route of its own, which a server that does not keep grants per resource does not have: it answers 404 rather than
     * remove the provider's other grant.
     */
    disconnect(id: string, query: OAuthProviderGrantQuery = {}): Promise<SuccessResponse> {
        if (query.resource !== undefined) {
            const resourceQuery: OAuthProviderResourceGrantQuery = { resource: query.resource };
            return this.del(`/${id}/resource-grant`, { query: resourceQuery });
        }
        return this.del(`/${id}/disconnect`);
    }
}

function grantQuery(query: OAuthProviderGrantQuery): { query: { resource: string } } | undefined {
    // An empty resource goes to the server, which rejects it: only an omitted one names the grant bound to none.
    return query.resource !== undefined ? { query: { resource: query.resource } } : undefined;
}
