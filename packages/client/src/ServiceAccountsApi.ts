import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    CreateServiceAccountConnectionPayload,
    CreateServiceAccountPayload,
    ServiceAccount,
    ServiceAccountConnection,
    SuccessResponse,
    UpdateServiceAccountConnectionPayload,
    UpdateServiceAccountPayload,
} from '@vertesia/common';

const connections = (id: string) => `/${encodeURIComponent(id)}/connections`;

/**
 * The service accounts of the organization. An organization administrator reads them; only one who is signed in to Studio
 * creates, changes or deletes them and their connections.
 */
export default class ServiceAccountsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/service-accounts');
    }
    list(): Promise<ServiceAccount[]> {
        return this.get('/');
    }
    retrieve(id: string): Promise<ServiceAccount> {
        return this.get(`/${encodeURIComponent(id)}`);
    }
    create(payload: CreateServiceAccountPayload): Promise<ServiceAccount> {
        return this.post('/', { payload });
    }
    update(id: string, payload: UpdateServiceAccountPayload): Promise<ServiceAccount> {
        return this.put(`/${encodeURIComponent(id)}`, { payload });
    }
    /** Deletes the service account and its connections. Its ID is never used again. */
    remove(id: string): Promise<SuccessResponse> {
        return this.del(`/${encodeURIComponent(id)}`);
    }
    listConnections(id: string): Promise<ServiceAccountConnection[]> {
        return this.get(connections(id));
    }
    createConnection(id: string, payload: CreateServiceAccountConnectionPayload): Promise<ServiceAccountConnection> {
        return this.post(connections(id), { payload });
    }
    updateConnection(
        id: string,
        connectionId: string,
        payload: UpdateServiceAccountConnectionPayload,
    ): Promise<ServiceAccountConnection> {
        return this.put(`${connections(id)}/${encodeURIComponent(connectionId)}`, { payload });
    }
    removeConnection(id: string, connectionId: string): Promise<SuccessResponse> {
        return this.del(`${connections(id)}/${encodeURIComponent(connectionId)}`);
    }
}
