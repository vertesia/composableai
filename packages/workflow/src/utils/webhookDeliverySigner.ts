import {
    sha256Hex,
    WEBHOOK_DELIVERY_ID_PATTERN,
    WEBHOOK_KEY_SIGNATURE_VERSION,
    WebhookKeySignatureHeaders,
    workflowNotificationDeliveryId,
} from '@vertesia/common';

export interface WebhookDeliverySignatureRequest {
    account_id: string;
    project_id: string;
    delivery_id: string;
    /** Lower-case hex SHA-256 of the exact request body. */
    body_sha256: string;
}

export interface WebhookDeliverySignature {
    /** base64url ES256 signature, the value after `v1a=`. */
    signature: string;
    key_id: string;
    /** Unix seconds signed into the request. */
    timestamp: number;
}

/**
 * Signs one webhook delivery with the region's STS key. Returns undefined when signing is not available
 * (an STS that predates the endpoint), in which case the request goes out unsigned. Throws to have the
 * activity retry.
 */
export type WebhookDeliverySigner = (
    request: WebhookDeliverySignatureRequest,
) => Promise<WebhookDeliverySignature | undefined>;

// On globalThis, like the outbound fetch: a worker can load this module more than once, and every copy must
// see the signer the host installed.
const WEBHOOK_DELIVERY_SIGNER = Symbol.for('vertesia.workflow.webhookDeliverySigner');

type SignerHolder = { [WEBHOOK_DELIVERY_SIGNER]?: WebhookDeliverySigner };

/**
 * Installs the signer {@link notifyWebhook} signs every request with, or removes it with `undefined`.
 * The Vertesia worker installs one that asks its STS; without one, webhooks are sent unsigned.
 */
export function setWebhookDeliverySigner(signer: WebhookDeliverySigner | undefined): void {
    (globalThis as SignerHolder)[WEBHOOK_DELIVERY_SIGNER] = signer;
}

export function getWebhookDeliverySigner(): WebhookDeliverySigner | undefined {
    return (globalThis as SignerHolder)[WEBHOOK_DELIVERY_SIGNER];
}

function findHeader(headers: Record<string, string>, name: string): string | undefined {
    const lower = name.toLowerCase();
    const key = Object.keys(headers).find((header) => header.toLowerCase() === lower);
    return key === undefined ? undefined : headers[key];
}

function replaceHeader(headers: Record<string, string>, name: string, value: string): void {
    const lower = name.toLowerCase();
    for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === lower) {
            delete headers[key];
        }
    }
    headers[name] = value;
}

export interface SignWebhookRequestInput {
    signer: WebhookDeliverySigner;
    /** Request headers, completed in place. */
    headers: Record<string, string>;
    /** The exact body that will be sent; empty for a request without one. */
    body: string;
    account_id: string;
    project_id: string;
    workflow_run_id: string;
    event_name: string;
}

/**
 * Adds the public-key signature headers to a webhook request. The delivery id is the one the caller already
 * set (the event bus sets `X-Vertesia-Delivery-Id` for its deliveries), else one per workflow run and event.
 *
 * @returns whether the request was signed.
 */
export async function signWebhookRequest(input: SignWebhookRequestInput): Promise<boolean> {
    const { headers } = input;
    const existingDeliveryId = findHeader(headers, WebhookKeySignatureHeaders.deliveryId);
    const deliveryId =
        existingDeliveryId && WEBHOOK_DELIVERY_ID_PATTERN.test(existingDeliveryId)
            ? existingDeliveryId
            : workflowNotificationDeliveryId(input.workflow_run_id, input.event_name);

    const signed = await input.signer({
        account_id: input.account_id,
        project_id: input.project_id,
        delivery_id: deliveryId,
        body_sha256: await sha256Hex(input.body),
    });
    if (!signed) {
        return false;
    }

    replaceHeader(headers, WebhookKeySignatureHeaders.deliveryId, deliveryId);
    replaceHeader(headers, WebhookKeySignatureHeaders.accountId, input.account_id);
    replaceHeader(headers, WebhookKeySignatureHeaders.projectId, input.project_id);
    replaceHeader(headers, WebhookKeySignatureHeaders.timestamp, String(signed.timestamp));
    replaceHeader(headers, WebhookKeySignatureHeaders.keyId, signed.key_id);
    replaceHeader(
        headers,
        WebhookKeySignatureHeaders.signature,
        `${WEBHOOK_KEY_SIGNATURE_VERSION}=${signed.signature}`,
    );
    return true;
}
