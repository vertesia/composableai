import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    CreateOAuthProviderPayload,
    OAuthProvider,
    OAuthProviderAccessTokenResponse,
    OAuthProviderAuthorizeResponse,
    OAuthProviderAuthStatus,
    OAuthProviderGrantQuery,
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
     * other grants. A server older than this option ignores it.
     */
    authorize(id: string, query: OAuthProviderGrantQuery = {}): Promise<OAuthProviderAuthorizeResponse> {
        return this.get(`/${id}/authorize`, grantQuery(query));
    }

    exchange(code: string, state: string): Promise<SuccessResponse> {
        return this.post('/exchange', { payload: { code, state } });
    }

    /** The current user's grant; with `resource`, the grant made for that resource. */
    getStatus(id: string, query: OAuthProviderGrantQuery = {}): Promise<OAuthProviderAuthStatus> {
        return this.get(`/${id}/status`, grantQuery(query));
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
     * Removes the current user's grant; with `resource`, the grant made for that resource only. A server that does not
     * keep grants per resource ignores `resource` and would remove the provider's other grant instead: the grant is
     * looked up first, and the call fails rather than remove a grant that is not bound to `resource`.
     */
    async disconnect(id: string, query: OAuthProviderGrantQuery = {}): Promise<SuccessResponse> {
        if (query.resource !== undefined) {
            const status = await this.getStatus(id, query);
            if (status.authenticated && status.resource !== query.resource) {
                throw new Error(
                    `OAuth provider ${id}: the server did not return a grant for resource ${query.resource}; ` +
                        'it may not support resource-bound grants, so nothing was disconnected',
                );
            }
        }
        return this.del(`/${id}/disconnect`, grantQuery(query));
    }
}

function grantQuery(query: OAuthProviderGrantQuery): { query: { resource: string } } | undefined {
    // An empty resource goes to the server, which rejects it: only an omitted one names the grant bound to none.
    return query.resource !== undefined ? { query: { resource: query.resource } } : undefined;
}
