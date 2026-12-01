import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    CreateOAuthProviderPayload,
    OAuthProvider,
    OAuthProviderAccessTokenResponse,
    OAuthProviderAuthorizeQuery,
    OAuthProviderAuthorizeResponse,
    OAuthProviderAuthStatus,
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
     * Starts the authorization of the current user. With `resource`, the grant is bound to that RFC 8707 resource, as
     * a remote agent that only accepts tokens issued for its endpoint requires. A server older than this option
     * ignores it.
     */
    authorize(id: string, query: OAuthProviderAuthorizeQuery = {}): Promise<OAuthProviderAuthorizeResponse> {
        return this.get(`/${id}/authorize`, query.resource ? { query: { resource: query.resource } } : undefined);
    }

    exchange(code: string, state: string): Promise<SuccessResponse> {
        return this.post('/exchange', { payload: { code, state } });
    }

    getStatus(id: string): Promise<OAuthProviderAuthStatus> {
        return this.get(`/${id}/status`);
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

    disconnect(id: string): Promise<SuccessResponse> {
        return this.del(`/${id}/disconnect`);
    }
}
