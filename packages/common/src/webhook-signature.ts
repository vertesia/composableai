/**
 * The public-key signature Vertesia puts on every outgoing webhook request: workflow notifications
 * (`notify_endpoints`) and event-bus webhook deliveries alike.
 *
 * Vertesia signs with the ES256 key of the region's token server (STS). A receiver verifies the
 * signature with the public keys the same STS publishes at `/.well-known/jwks.json`, picking the key
 * named by the key-id header, so it needs no shared secret. Event-bus subscriptions can additionally
 * carry the per-subscription HMAC signature (`X-Vertesia-Signature: v1=…`), which is unrelated.
 *
 * What is signed, as UTF-8 bytes:
 *
 *     v1a.<timestamp>.<delivery_id>.<account_id>.<project_id>.<sha256 hex of the raw body>
 *
 * The account and project are signed so that a receiver can tell one Vertesia project from another:
 * every project's webhooks are signed by the same regional key, so a valid signature alone only
 * proves the request came from Vertesia. Check `expectedProjectId` (and `expectedAccountId`).
 *
 * This module is browser-safe: it uses Web Crypto only.
 */

/** Version tag of the public-key scheme, the prefix of the signature header value. */
export const WEBHOOK_KEY_SIGNATURE_VERSION = 'v1a';

/** The only algorithm the scheme uses. */
export const WEBHOOK_KEY_SIGNATURE_ALGORITHM = 'ES256';

/** Default accepted clock difference between the signature timestamp and the receiver, in seconds. */
export const DEFAULT_WEBHOOK_KEY_SIGNATURE_TOLERANCE_SECONDS = 900;

/** Headers of the public-key signature. Header names are case-insensitive on the wire. */
export const WebhookKeySignatureHeaders = {
    /** `v1a=<base64url signature>` */
    signature: 'X-Vertesia-Webhook-Signature',
    /** The `kid` of the STS key that signed, as listed in the STS JWKS. */
    keyId: 'X-Vertesia-Webhook-Key-Id',
    /** Unix seconds when the request was signed. */
    timestamp: 'X-Vertesia-Webhook-Timestamp',
    /** Stable across the retries of one delivery: use it to deduplicate. */
    deliveryId: 'X-Vertesia-Delivery-Id',
    accountId: 'X-Vertesia-Account-Id',
    projectId: 'X-Vertesia-Project-Id',
} as const;

/** Characters a delivery id may contain. No `.`, which separates the fields of the signed input. */
export const WEBHOOK_DELIVERY_ID_PATTERN = /^[A-Za-z0-9_:-]{1,256}$/;

export interface WebhookKeySigningInputFields {
    timestamp: number;
    delivery_id: string;
    account_id: string;
    project_id: string;
    /** Lower-case hex SHA-256 of the raw request body. */
    body_sha256: string;
}

/** The exact string that is signed. */
export function buildWebhookKeySigningInput(fields: WebhookKeySigningInputFields): string {
    return [
        WEBHOOK_KEY_SIGNATURE_VERSION,
        String(fields.timestamp),
        fields.delivery_id,
        fields.account_id,
        fields.project_id,
        fields.body_sha256,
    ].join('.');
}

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
    const name = WebhookKeySignatureHeaders.deliveryId.toLowerCase();
    const custom = Object.entries(headers ?? {}).filter(([key]) => key.toLowerCase() === name);
    if (custom.length === 1 && WEBHOOK_DELIVERY_ID_PATTERN.test(custom[0][1])) return headers;
    if (custom.length === 0 && index === 0) return headers;
    const others = Object.entries(headers ?? {}).filter(([key]) => key.toLowerCase() !== name);
    return {
        ...Object.fromEntries(others),
        [WebhookKeySignatureHeaders.deliveryId]: workflowNotificationDeliveryId(workflowRunId, eventName, index),
    };
}

/**
 * A key of the STS JWKS, as far as the verifier reads it. Declared here rather than DOM's `JsonWebKey`, so a
 * Node-only consumer can name it. Other members of the JWK are accepted and ignored.
 */
export interface WebhookSigningJwk {
    kty?: string;
    kid?: string;
    crv?: string;
    x?: string;
    y?: string;
    alg?: string;
    use?: string;
}

export interface WebhookSigningJwks {
    keys: WebhookSigningJwk[];
}

export type WebhookHeadersInput = Headers | Record<string, string | string[] | undefined>;

export interface VerifyWebhookKeySignatureInput {
    /** The raw request body, exactly as received. Never re-serialized JSON. */
    body: string | Uint8Array;
    headers: WebhookHeadersInput;
    /** The STS JWKS (`https://sts.<region domain>/.well-known/jwks.json`), fetched by the receiver. */
    jwks: WebhookSigningJwks;
    /** Reject a request signed for another project. Strongly recommended. */
    expectedProjectId?: string;
    /** Reject a request signed for another account. */
    expectedAccountId?: string;
    /** Unix seconds; defaults to now. */
    now?: number;
    toleranceSeconds?: number;
}

export type WebhookKeySignatureFailure =
    | 'missing_header'
    | 'unsupported_version'
    | 'invalid_timestamp'
    | 'timestamp_out_of_tolerance'
    | 'unknown_key'
    | 'project_mismatch'
    | 'account_mismatch'
    | 'invalid_signature';

export type VerifyWebhookKeySignatureResult =
    | { valid: true; delivery_id: string; account_id: string; project_id: string; key_id: string; timestamp: number }
    | { valid: false; reason: WebhookKeySignatureFailure };

function readHeader(headers: WebhookHeadersInput, name: string): string | undefined {
    if (typeof Headers !== 'undefined' && headers instanceof Headers) {
        return headers.get(name) ?? undefined;
    }
    const record = headers as Record<string, string | string[] | undefined>;
    const lower = name.toLowerCase();
    for (const [key, value] of Object.entries(record)) {
        if (key.toLowerCase() === lower) {
            return Array.isArray(value) ? value[0] : value;
        }
    }
    return undefined;
}

function base64UrlToBytes(value: string): Uint8Array {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
}

/** Lower-case hex SHA-256 of a body, as the signed input carries it. */
export async function sha256Hex(body: string | Uint8Array): Promise<string> {
    const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
    const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(bytes));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Verify the public-key signature of a webhook request received from Vertesia.
 *
 * Returns the signed delivery, account and project ids on success, or the reason of the failure.
 */
export async function verifyWebhookKeySignature(
    input: VerifyWebhookKeySignatureInput,
): Promise<VerifyWebhookKeySignatureResult> {
    const signatureHeader = readHeader(input.headers, WebhookKeySignatureHeaders.signature);
    const keyId = readHeader(input.headers, WebhookKeySignatureHeaders.keyId);
    const timestampHeader = readHeader(input.headers, WebhookKeySignatureHeaders.timestamp);
    const deliveryId = readHeader(input.headers, WebhookKeySignatureHeaders.deliveryId);
    const accountId = readHeader(input.headers, WebhookKeySignatureHeaders.accountId);
    const projectId = readHeader(input.headers, WebhookKeySignatureHeaders.projectId);
    if (!signatureHeader || !keyId || !timestampHeader || !deliveryId || !accountId || !projectId) {
        return { valid: false, reason: 'missing_header' };
    }

    const separator = signatureHeader.indexOf('=');
    const version = separator > 0 ? signatureHeader.slice(0, separator).trim() : '';
    const signature = separator > 0 ? signatureHeader.slice(separator + 1).trim() : '';
    if (version !== WEBHOOK_KEY_SIGNATURE_VERSION || !signature) {
        return { valid: false, reason: 'unsupported_version' };
    }

    if (!/^\d{1,12}$/.test(timestampHeader)) {
        return { valid: false, reason: 'invalid_timestamp' };
    }
    const timestamp = Number(timestampHeader);
    const now = input.now ?? Math.floor(Date.now() / 1000);
    const tolerance = input.toleranceSeconds ?? DEFAULT_WEBHOOK_KEY_SIGNATURE_TOLERANCE_SECONDS;
    if (Math.abs(now - timestamp) > tolerance) {
        return { valid: false, reason: 'timestamp_out_of_tolerance' };
    }

    if (input.expectedProjectId !== undefined && input.expectedProjectId !== projectId) {
        return { valid: false, reason: 'project_mismatch' };
    }
    if (input.expectedAccountId !== undefined && input.expectedAccountId !== accountId) {
        return { valid: false, reason: 'account_mismatch' };
    }

    const jwk = input.jwks.keys.find((key) => key.kid === keyId && key.kty === 'EC' && key.crv === 'P-256');
    if (!jwk) {
        return { valid: false, reason: 'unknown_key' };
    }

    let verified = false;
    try {
        const publicKey = await crypto.subtle.importKey(
            'jwk',
            { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true },
            { name: 'ECDSA', namedCurve: 'P-256' },
            false,
            ['verify'],
        );
        const signedInput = buildWebhookKeySigningInput({
            timestamp,
            delivery_id: deliveryId,
            account_id: accountId,
            project_id: projectId,
            body_sha256: await sha256Hex(input.body),
        });
        verified = await crypto.subtle.verify(
            { name: 'ECDSA', hash: 'SHA-256' },
            publicKey,
            toArrayBuffer(base64UrlToBytes(signature)),
            toArrayBuffer(new TextEncoder().encode(signedInput)),
        );
    } catch {
        verified = false;
    }
    if (!verified) {
        return { valid: false, reason: 'invalid_signature' };
    }
    return {
        valid: true,
        delivery_id: deliveryId,
        account_id: accountId,
        project_id: projectId,
        key_id: keyId,
        timestamp,
    };
}
