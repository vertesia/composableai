import { z } from 'zod';

/**
 * A registered receiver of workflow notifications (`notify_endpoints`). Vertesia signs the notifications it sends to a
 * registered URL with the Standard Webhooks `v1` scheme and the endpoint's own `whsec_` secret; a URL that is not
 * registered receives them unsigned.
 */
export const NotificationEndpointSchema = z
    .strictObject({
        id: z.string(),
        name: z.string().optional(),
        url: z.string().meta({
            description: 'The receiver URL. Notifications whose `notify_endpoints` URL is exactly this one are signed.',
        }),
        secret_label: z
            .string()
            .meta({ description: 'Server-managed: the last characters of the current signing secret.' }),
        previous_secret_until: z
            .string()
            .meta({
                format: 'date-time',
                description:
                    'Server-managed: after a rotation, the previous secret also signs until this time, so the ' +
                    'receiver can switch without missing a notification.',
            })
            .optional(),
        verified_at: z
            .string()
            .meta({
                format: 'date-time',
                description:
                    'Server-managed: when the receiver last passed the Standard Webhooks endpoint verification. ' +
                    'Absent until it does; verification does not change what is signed.',
            })
            .optional(),
        created_by: z.string().optional(),
        updated_by: z.string().optional(),
        created_at: z.string().meta({ format: 'date-time' }),
        updated_at: z.string().meta({ format: 'date-time' }),
    })
    .meta({ id: 'NotificationEndpoint' });

export const NotificationEndpointArraySchema = z
    .array(NotificationEndpointSchema)
    .meta({ id: 'NotificationEndpointArray' });

export const NotificationEndpointMutationResponseSchema = z
    .strictObject({
        endpoint: NotificationEndpointSchema,
        secret: z
            .string()
            .meta({
                description:
                    'The new `whsec_` signing secret, returned once on creation or rotation; it cannot be retrieved ' +
                    "later. Give it to the receiver's Standard Webhooks library.",
            })
            .optional(),
    })
    .meta({ id: 'NotificationEndpointMutationResponse' });

export const CreateNotificationEndpointPayloadSchema = z
    .strictObject({
        url: z
            .string()
            .min(1)
            .max(2048)
            .meta({
                description:
                    'An https URL. Notifications to it are signed once it is registered; verify the receiver ' +
                    'afterwards, when it holds the secret.',
            }),
        name: z.string().max(256).optional(),
    })
    .meta({ id: 'CreateNotificationEndpointPayload' });

export const UpdateNotificationEndpointPayloadSchema = z
    .strictObject({
        name: z.string().max(256).optional(),
    })
    .meta({ id: 'UpdateNotificationEndpointPayload' });
