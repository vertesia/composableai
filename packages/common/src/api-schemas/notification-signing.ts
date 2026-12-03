import { z } from 'zod';

/**
 * How a project signs its workflow notifications (`notify_endpoints`). With signing on, every notification of the
 * project carries Standard Webhooks `v1` headers made with the project's `whsec_` notification secret; with signing
 * off, notifications go out unsigned.
 */
export const NotificationSigningSchema = z
    .strictObject({
        enabled: z.boolean().meta({ description: "Whether the project's workflow notifications are signed." }),
        secret_label: z
            .string()
            .meta({ description: 'Server-managed: the last characters of the current signing secret.' })
            .optional(),
        previous_secret_until: z
            .string()
            .meta({
                format: 'date-time',
                description:
                    'Server-managed: after a rotation, the previous secret also signs until this time, so receivers ' +
                    'can switch without missing a notification.',
            })
            .optional(),
        updated_by: z.string().optional(),
        updated_at: z.string().meta({ format: 'date-time' }).optional(),
    })
    .meta({ id: 'NotificationSigning' });

export const NotificationSigningMutationResponseSchema = z
    .strictObject({
        signing: NotificationSigningSchema,
        secret: z.string().meta({
            description:
                'The new `whsec_` signing secret, returned once; it cannot be retrieved later. Give it to every ' +
                "receiver's Standard Webhooks library.",
        }),
    })
    .meta({ id: 'NotificationSigningMutationResponse' });
