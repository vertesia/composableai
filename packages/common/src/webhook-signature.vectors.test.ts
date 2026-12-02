import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    verifyWebhookKeySignature,
    type WebhookKeySignatureFailure,
    type WebhookSigningJwks,
} from './webhook-signature.js';

/**
 * The shared vectors of `test/webhook-signature-vectors.json`, which the Vertesia SDKs in other languages copy into
 * their own tests. Regenerate them with `scripts/gen-webhook-signature-vectors.ts`.
 */
interface Vector {
    name: string;
    body: string;
    headers: Record<string, string>;
    now: number;
    tolerance_seconds?: number;
    expected: Record<string, unknown> & { valid: boolean };
}

interface KeySignatureVector extends Vector {
    expected_project_id?: string;
    expected_account_id?: string;
}

interface HmacSignatureVector extends Vector {
    secret: string;
}

const vectors = JSON.parse(
    readFileSync(new URL('../test/webhook-signature-vectors.json', import.meta.url), 'utf8'),
) as { jwks: WebhookSigningJwks; key_signature: KeySignatureVector[]; hmac_signature: HmacSignatureVector[] };

function header(headers: Record<string, string>, name: string): string | undefined {
    return Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1] || undefined;
}

/** The HMAC scheme of signed event subscriptions, as a receiver checks it. */
function verifyHmac(vector: HmacSignatureVector) {
    const signatureHeader = header(vector.headers, 'X-Vertesia-Signature');
    const timestampHeader = header(vector.headers, 'X-Vertesia-Timestamp');
    const deliveryId = header(vector.headers, 'X-Vertesia-Delivery-Id');
    if (!signatureHeader || !timestampHeader || !deliveryId) return { valid: false, reason: 'missing_header' };
    const separator = signatureHeader.indexOf('=');
    const version = separator > 0 ? signatureHeader.slice(0, separator).trim() : '';
    const signature = separator > 0 ? signatureHeader.slice(separator + 1).trim() : '';
    if (version !== 'v1' || !signature) return { valid: false, reason: 'unsupported_version' };
    if (!/^\d{1,12}$/.test(timestampHeader)) return { valid: false, reason: 'invalid_timestamp' };
    const timestamp = Number(timestampHeader);
    if (Math.abs(vector.now - timestamp) > (vector.tolerance_seconds ?? 900)) {
        return { valid: false, reason: 'timestamp_out_of_tolerance' };
    }
    // A dot would make the boundary between the delivery id and the body ambiguous; delivery ids never hold one.
    if (deliveryId.includes('.')) return { valid: false, reason: 'invalid_signature' };
    // An empty secret is a misconfigured receiver: never verify with an empty key.
    if (!vector.secret) return { valid: false, reason: 'invalid_signature' };
    const expected = createHmac('sha256', Buffer.from(vector.secret, 'utf8'))
        .update(`${timestampHeader}.${deliveryId}.`, 'utf8')
        .update(Buffer.from(vector.body, 'utf8'))
        .digest();
    const provided = /^[0-9a-fA-F]{64}$/.test(signature) ? Buffer.from(signature, 'hex') : Buffer.alloc(0);
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
        return { valid: false, reason: 'invalid_signature' };
    }
    return { valid: true, delivery_id: deliveryId, timestamp };
}

/** Every failure reason, checked against the type: a new reason fails to compile until it is listed here. */
const KEY_SIGNATURE_FAILURES: Record<WebhookKeySignatureFailure, true> = {
    account_mismatch: true,
    invalid_signature: true,
    invalid_timestamp: true,
    missing_header: true,
    project_mismatch: true,
    timestamp_out_of_tolerance: true,
    unknown_key: true,
    unsupported_version: true,
};

describe('shared webhook signature vectors', () => {
    it('cover every failure reason of the public-key scheme', () => {
        const reasons = new Set(vectors.key_signature.map((vector) => vector.expected.reason).filter(Boolean));
        expect([...reasons].sort()).toEqual(Object.keys(KEY_SIGNATURE_FAILURES).sort());
    });

    it.each(vectors.key_signature.map((vector) => [vector.name, vector] as const))(
        'public key: %s',
        async (_name, vector) => {
            await expect(
                verifyWebhookKeySignature({
                    body: new TextEncoder().encode(vector.body),
                    headers: vector.headers,
                    jwks: vectors.jwks,
                    now: vector.now,
                    toleranceSeconds: vector.tolerance_seconds,
                    expectedProjectId: vector.expected_project_id,
                    expectedAccountId: vector.expected_account_id,
                }),
            ).resolves.toEqual(vector.expected);
        },
    );

    it.each(vectors.hmac_signature.map((vector) => [vector.name, vector] as const))('HMAC: %s', (_name, vector) => {
        expect(verifyHmac(vector)).toEqual(vector.expected);
    });
});
