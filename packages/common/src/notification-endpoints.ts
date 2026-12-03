import type * as Wire from './wire-types.generated.js';

/** A registered receiver of workflow notifications, whose notifications are signed with its own secret. */
export type NotificationEndpoint = Wire.NotificationEndpoint;
/** The endpoint, and its new signing secret once on creation or rotation. */
export type NotificationEndpointMutationResponse = Wire.NotificationEndpointMutationResponse;
export type CreateNotificationEndpointPayload = Wire.CreateNotificationEndpointPayload;
export type UpdateNotificationEndpointPayload = Wire.UpdateNotificationEndpointPayload;
