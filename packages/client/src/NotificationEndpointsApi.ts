import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    CreateNotificationEndpointPayload,
    NotificationEndpoint,
    NotificationEndpointMutationResponse,
    UpdateNotificationEndpointPayload,
} from '@vertesia/common';

/**
 * The registered receivers of workflow notifications. A notification sent to a registered URL is signed with the
 * Standard Webhooks `v1` scheme and the endpoint's `whsec_` secret, which is returned once on creation and rotation.
 */
export default class NotificationEndpointsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/notification-endpoints');
    }

    list(): Promise<NotificationEndpoint[]> {
        return this.get('/');
    }

    retrieve(id: string): Promise<NotificationEndpoint> {
        return this.get(`/${encodeURIComponent(id)}`);
    }

    /** Sends the receiver a signed verification challenge, then registers it and returns its secret. */
    create(payload: CreateNotificationEndpointPayload): Promise<NotificationEndpointMutationResponse> {
        return this.post('/', { payload });
    }

    update(id: string, payload: UpdateNotificationEndpointPayload): Promise<NotificationEndpoint> {
        return this.put(`/${encodeURIComponent(id)}`, { payload });
    }

    /** Creates a new secret; the previous one keeps signing for a day beside it. */
    rotateSecret(id: string): Promise<NotificationEndpointMutationResponse> {
        return this.post(`/${encodeURIComponent(id)}/rotate-secret`);
    }

    delete(id: string): Promise<{ id: string }> {
        return this.del(`/${encodeURIComponent(id)}`);
    }
}
