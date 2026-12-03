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

    /** Registers a receiver and returns its secret, once. Notifications to its URL are signed from then on. */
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

    /**
     * Runs the Standard Webhooks endpoint verification: the receiver must answer the `webhook-challenge` header with
     * the `webhook-challenge-response` of its secret. Records `verified_at`, or fails with 422.
     */
    verify(id: string): Promise<NotificationEndpoint> {
        return this.post(`/${encodeURIComponent(id)}/verify`);
    }

    delete(id: string): Promise<{ id: string }> {
        return this.del(`/${encodeURIComponent(id)}`);
    }
}
