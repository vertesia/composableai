import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type { NotificationSigning, NotificationSigningMutationResponse } from '@vertesia/common';

/**
 * How the project signs its workflow notifications (`notify_endpoints`). With signing on, every notification carries
 * Standard Webhooks `v1` headers made with the project's `whsec_` secret, which is returned once on each rotation.
 */
export default class NotificationSigningApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/notification-signing');
    }

    retrieve(): Promise<NotificationSigning> {
        return this.get('/');
    }

    /**
     * Creates a new secret and returns it, once. Turns signing on when it is off; after a rotation, the previous secret
     * keeps signing beside the new one for a day.
     */
    rotateSecret(): Promise<NotificationSigningMutationResponse> {
        return this.post('/rotate-secret');
    }

    /** Stops signing: the project's notification secrets are deleted, and notifications go out unsigned. */
    disable(): Promise<NotificationSigning> {
        return this.del('/');
    }
}
