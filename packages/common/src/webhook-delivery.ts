/**
 * Identifiers and headers of the webhooks Vertesia sends: event-bus deliveries and workflow notifications
 * (`notify_endpoints`).
 *
 * A signed webhook carries the Standard Webhooks headers (https://www.standardwebhooks.com): `webhook-id`,
 * `webhook-timestamp` and `webhook-signature: v1,<base64 HMAC-SHA256>`. Verify them with the Standard Webhooks
 * library of your language and the endpoint's `whsec_` secret. `webhook-id` is the delivery id below: it is the
 * same on every retry of one delivery, so a receiver deduplicates on it.
 *
 * This module is browser-safe.
 */

/** The Standard Webhooks headers. Only the sender sets them: a custom header of any case never overrides them. */
export const StandardWebhookHeaders = {
    id: 'webhook-id',
    timestamp: 'webhook-timestamp',
    signature: 'webhook-signature',
} as const;

/** Routing headers of a Vertesia webhook. They are not signed. */
export const WebhookDeliveryHeaders = {
    /** Stable across the retries of one delivery, signed or not: the value of `webhook-id` when signed. */
    deliveryId: 'X-Vertesia-Delivery-Id',
    accountId: 'X-Vertesia-Account-Id',
    projectId: 'X-Vertesia-Project-Id',
} as const;

/** Characters a delivery id may contain: no `.` or space, which Standard Webhooks reserves in the signed content. */
export const WEBHOOK_DELIVERY_ID_PATTERN = /^[A-Za-z0-9_:-]{1,256}$/;

/**
 * A delivery id for a workflow notification: one per run and event, so retries keep it. When one run sends several
 * notifications for an event, the second and later ones pass their position, so a receiver does not take them for
 * retries of the first.
 */
export function workflowNotificationDeliveryId(workflowRunId: string, eventName: string, index = 0): string {
    const suffix = index > 0 ? `:${index}` : '';
    return `${workflowRunId}:${eventName}`.replace(/[^A-Za-z0-9_:-]/g, '_').slice(0, 256 - suffix.length) + suffix;
}

/**
 * The headers of the `index`-th notification of a run and event, with its delivery id: a valid one the caller set is
 * kept, and anything else is replaced, so that two notifications never share an id a receiver deduplicates on.
 */
export function withWorkflowNotificationDeliveryId(
    headers: Record<string, string> | undefined,
    workflowRunId: string,
    eventName: string,
    index: number,
): Record<string, string> | undefined {
    const name = WebhookDeliveryHeaders.deliveryId.toLowerCase();
    const custom = Object.entries(headers ?? {}).filter(([key]) => key.toLowerCase() === name);
    if (custom.length === 1 && WEBHOOK_DELIVERY_ID_PATTERN.test(custom[0][1])) return headers;
    if (custom.length === 0 && index === 0) return headers;
    const others = Object.entries(headers ?? {}).filter(([key]) => key.toLowerCase() !== name);
    return {
        ...Object.fromEntries(others),
        [WebhookDeliveryHeaders.deliveryId]: workflowNotificationDeliveryId(workflowRunId, eventName, index),
    };
}
