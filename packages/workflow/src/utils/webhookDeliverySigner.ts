import {
    StandardWebhookHeaders,
    WEBHOOK_DELIVERY_ID_PATTERN,
    WebhookDeliveryHeaders,
    workflowNotificationDeliveryId,
} from '@vertesia/common';

/**
 * The secret generations of a signed event-bus subscription, named by the sender. A notification has none: the
 * signer finds the registered endpoint of its URL.
 */
export interface WebhookSigningReference {
    /** The subscription id. */
    owner_id: string;
    incarnation: string;
    /** The generations to sign with: the current one first, then the one it replaces during a rotation. */
    slots: string[];
    /** The grant the sender obtained for this delivery's exact body; the platform signs nothing without it. */
    grant?: string;
}

export interface WebhookDeliverySignRequest {
    account_id: string;
    project_id: string;
    /** The platform API the run was started from (`config.studio_url` of its payload), when known. */
    studio_url?: string;
    /** The receiver URL. Without `signing`, the signer signs only for a URL registered as a notification endpoint. */
    url: string;
    /** The Standard Webhooks `webhook-id`: the delivery id, the same on every retry. */
    webhook_id: string;
    /** Unix seconds of this attempt. */
    timestamp: number;
    /** The exact body that will be sent; empty for a request without one. */
    body: string;
    /** Set for a signed event-bus subscription, which must not go out unsigned. */
    signing?: WebhookSigningReference;
}

/**
 * Signs one attempt of a webhook delivery: returns the Standard Webhooks headers (`webhook-id`, `webhook-timestamp`,
 * `webhook-signature`), or undefined when the URL has no secret and the request goes out unsigned. Throws to have the
 * activity retry; it never returns undefined for a request with `signing`.
 */
export type WebhookDeliverySigner = (
    request: WebhookDeliverySignRequest,
) => Promise<Record<string, string> | undefined>;

// On globalThis, like the outbound fetch: a worker can load this module more than once, and every copy must
// see the signer the host installed.
const WEBHOOK_DELIVERY_SIGNER = Symbol.for('vertesia.workflow.webhookDeliverySigner');

type SignerHolder = { [WEBHOOK_DELIVERY_SIGNER]?: WebhookDeliverySigner };

/**
 * Installs the signer {@link notifyWebhook} signs every request with, or removes it with `undefined`.
 * The Vertesia worker installs one that asks the platform; without one, notifications are sent unsigned and a
 * signed event-bus delivery fails.
 */
export function setWebhookDeliverySigner(signer: WebhookDeliverySigner | undefined): void {
    (globalThis as SignerHolder)[WEBHOOK_DELIVERY_SIGNER] = signer;
}

export function getWebhookDeliverySigner(): WebhookDeliverySigner | undefined {
    return (globalThis as SignerHolder)[WEBHOOK_DELIVERY_SIGNER];
}

/** Raised when a delivery that must be signed has no signer: retried, in case a worker that has one picks it up. */
export class WebhookSignerUnavailableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'WebhookSignerUnavailableError';
    }
}

const RESERVED_HEADERS: ReadonlySet<string> = new Set(Object.values(StandardWebhookHeaders));

/**
 * Dropped from every request: the signature headers only the signer sets, and the endpoint-verification challenge,
 * which a receiver answers instead of processing the event, and which only the dedicated verification request sends.
 */
const STRIPPED_HEADERS: ReadonlySet<string> = new Set([...RESERVED_HEADERS, 'webhook-challenge']);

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
    signer: WebhookDeliverySigner | undefined;
    /** Request headers, completed in place. */
    headers: Record<string, string>;
    url: string;
    /** The exact body that will be sent; empty for a request without one. */
    body: string;
    account_id: string;
    project_id: string;
    studio_url?: string;
    workflow_run_id: string;
    event_name: string;
    signing?: WebhookSigningReference;
    /**
     * Never signed by the signer: an event-bus delivery of an unsigned subscription, which must not be signed with a
     * notification endpoint's secret even when its URL is registered.
     */
    unsigned?: boolean;
    /** Unix seconds of this attempt; now by default. */
    timestamp?: number;
}

/**
 * Sets the delivery and routing headers of a webhook request and, when it can be signed, the Standard Webhooks
 * headers of this attempt. The delivery id is the one the caller already set (the event bus sets
 * `X-Vertesia-Delivery-Id` for its deliveries), else one per workflow run and event. A `webhook-*` header that came
 * with the request is dropped: only the signer sets them.
 *
 * @returns whether the request was signed.
 */
export async function signWebhookRequest(input: SignWebhookRequestInput): Promise<boolean> {
    const { headers } = input;
    for (const key of Object.keys(headers)) {
        if (STRIPPED_HEADERS.has(key.toLowerCase())) {
            delete headers[key];
        }
    }
    const existingDeliveryId = findHeader(headers, WebhookDeliveryHeaders.deliveryId);
    const deliveryId =
        existingDeliveryId && WEBHOOK_DELIVERY_ID_PATTERN.test(existingDeliveryId)
            ? existingDeliveryId
            : workflowNotificationDeliveryId(input.workflow_run_id, input.event_name);
    replaceHeader(headers, WebhookDeliveryHeaders.deliveryId, deliveryId);
    if (input.account_id) replaceHeader(headers, WebhookDeliveryHeaders.accountId, input.account_id);
    if (input.project_id) replaceHeader(headers, WebhookDeliveryHeaders.projectId, input.project_id);

    if (input.unsigned && !input.signing) {
        return false;
    }
    if (!input.signer) {
        if (input.signing) {
            throw new WebhookSignerUnavailableError('This delivery must be signed, and this worker has no signer');
        }
        return false;
    }
    const signed = await input.signer({
        account_id: input.account_id,
        project_id: input.project_id,
        ...(input.studio_url ? { studio_url: input.studio_url } : {}),
        url: input.url,
        webhook_id: deliveryId,
        timestamp: input.timestamp ?? Math.floor(Date.now() / 1000),
        body: input.body,
        ...(input.signing ? { signing: input.signing } : {}),
    });
    if (!signed) {
        if (input.signing) {
            throw new WebhookSignerUnavailableError('The signer returned no signature for a signed subscription');
        }
        return false;
    }
    for (const name of RESERVED_HEADERS) {
        const value = findHeader(signed, name);
        if (value !== undefined) headers[name] = value;
    }
    return true;
}
