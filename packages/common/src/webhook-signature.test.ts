import { describe, expect, it } from 'vitest';
import {
    buildWebhookKeySigningInput,
    sha256Hex,
    verifyWebhookKeySignature,
    WebhookKeySignatureHeaders,
    withWorkflowNotificationDeliveryId,
    workflowNotificationDeliveryId,
} from './webhook-signature.js';

const ACCOUNT_ID = '652feb8b38902b2e2245a2fb';
const PROJECT_ID = '69dcf023c2a0761b44051f6f';
const KEY_ID = 'staging:3';
const NOW = 1_800_000_000;

function toBase64Url(bytes: ArrayBuffer): string {
    let binary = '';
    for (const byte of new Uint8Array(bytes)) {
        binary += String.fromCharCode(byte);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createKey() {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    return { privateKey: pair.privateKey, jwks: { keys: [{ ...publicJwk, kid: KEY_ID, alg: 'ES256' }] } };
}

async function signedRequest(
    privateKey: CryptoKey,
    body: string,
    overrides: Partial<{ timestamp: number; deliveryId: string; signedProjectId: string }> = {},
) {
    const timestamp = overrides.timestamp ?? NOW;
    const deliveryId = overrides.deliveryId ?? 'run-1:workflow_completed';
    const input = buildWebhookKeySigningInput({
        timestamp,
        delivery_id: deliveryId,
        account_id: ACCOUNT_ID,
        project_id: overrides.signedProjectId ?? PROJECT_ID,
        body_sha256: await sha256Hex(body),
    });
    const signature = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        privateKey,
        new TextEncoder().encode(input),
    );
    return {
        [WebhookKeySignatureHeaders.signature]: `v1a=${toBase64Url(signature)}`,
        [WebhookKeySignatureHeaders.keyId]: KEY_ID,
        [WebhookKeySignatureHeaders.timestamp]: String(timestamp),
        [WebhookKeySignatureHeaders.deliveryId]: deliveryId,
        [WebhookKeySignatureHeaders.accountId]: ACCOUNT_ID,
        [WebhookKeySignatureHeaders.projectId]: PROJECT_ID,
    } as Record<string, string>;
}

describe('verifyWebhookKeySignature', () => {
    it('accepts a request signed by a JWKS key, with headers in any case', async () => {
        const { privateKey, jwks } = await createKey();
        const body = '{"event_name":"workflow_completed"}';
        const headers = await signedRequest(privateKey, body);
        const lowerCased = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));

        await expect(
            verifyWebhookKeySignature({ body, headers: lowerCased, jwks, now: NOW, expectedProjectId: PROJECT_ID }),
        ).resolves.toEqual({
            valid: true,
            delivery_id: 'run-1:workflow_completed',
            account_id: ACCOUNT_ID,
            project_id: PROJECT_ID,
            key_id: KEY_ID,
            timestamp: NOW,
        });
        await expect(
            verifyWebhookKeySignature({ body, headers: new Headers(headers), jwks, now: NOW }),
        ).resolves.toMatchObject({ valid: true });
    });

    it('rejects a modified body', async () => {
        const { privateKey, jwks } = await createKey();
        const headers = await signedRequest(privateKey, '{"a":1}');
        await expect(verifyWebhookKeySignature({ body: '{"a":2}', headers, jwks, now: NOW })).resolves.toEqual({
            valid: false,
            reason: 'invalid_signature',
        });
    });

    it('rejects a project header that differs from the signed one', async () => {
        const { privateKey, jwks } = await createKey();
        const headers = await signedRequest(privateKey, 'x', { signedProjectId: '000000000000000000000000' });
        await expect(verifyWebhookKeySignature({ body: 'x', headers, jwks, now: NOW })).resolves.toEqual({
            valid: false,
            reason: 'invalid_signature',
        });
    });

    it('rejects another project when the receiver names its own', async () => {
        const { privateKey, jwks } = await createKey();
        const headers = await signedRequest(privateKey, 'x');
        await expect(
            verifyWebhookKeySignature({ body: 'x', headers, jwks, now: NOW, expectedProjectId: 'other' }),
        ).resolves.toEqual({ valid: false, reason: 'project_mismatch' });
    });

    it('rejects an old timestamp, an unknown key and a missing header', async () => {
        const { privateKey, jwks } = await createKey();
        const headers = await signedRequest(privateKey, 'x', { timestamp: NOW - 901 });
        await expect(verifyWebhookKeySignature({ body: 'x', headers, jwks, now: NOW })).resolves.toEqual({
            valid: false,
            reason: 'timestamp_out_of_tolerance',
        });

        const fresh = await signedRequest(privateKey, 'x');
        const other = await createKey();
        await expect(
            verifyWebhookKeySignature({ body: 'x', headers: fresh, jwks: { keys: [] }, now: NOW }),
        ).resolves.toEqual({ valid: false, reason: 'unknown_key' });
        await expect(
            verifyWebhookKeySignature({ body: 'x', headers: fresh, jwks: other.jwks, now: NOW }),
        ).resolves.toEqual({ valid: false, reason: 'invalid_signature' });

        const { [WebhookKeySignatureHeaders.keyId]: _dropped, ...withoutKeyId } = fresh;
        await expect(verifyWebhookKeySignature({ body: 'x', headers: withoutKeyId, jwks, now: NOW })).resolves.toEqual({
            valid: false,
            reason: 'missing_header',
        });
    });

    it('rejects the HMAC scheme in the public-key header', async () => {
        const { privateKey, jwks } = await createKey();
        const headers = await signedRequest(privateKey, 'x');
        headers[WebhookKeySignatureHeaders.signature] = 'v1=abcd';
        await expect(verifyWebhookKeySignature({ body: 'x', headers, jwks, now: NOW })).resolves.toEqual({
            valid: false,
            reason: 'unsupported_version',
        });
    });
});

describe('signing input', () => {
    it('joins the fields with dots after the version', () => {
        expect(
            buildWebhookKeySigningInput({
                timestamp: 1,
                delivery_id: 'd',
                account_id: 'a',
                project_id: 'p',
                body_sha256: 'h',
            }),
        ).toBe('v1a.1.d.a.p.h');
    });

    it('never starts like a JWS header, so a signature cannot be replayed as a token', () => {
        // A JWT's signed input starts with base64url('{"'), i.e. "eyJ".
        expect(
            buildWebhookKeySigningInput({
                timestamp: 1,
                delivery_id: 'd',
                account_id: 'a',
                project_id: 'p',
                body_sha256: 'h',
            }),
        ).not.toMatch(/^eyJ/);
    });

    it('builds delivery ids without the field separator', () => {
        expect(workflowNotificationDeliveryId('3f2a-run.1', 'workflow completed')).toBe(
            '3f2a-run_1:workflow_completed',
        );
    });

    it('adds the position of a later notification of the same run and event', () => {
        expect(workflowNotificationDeliveryId('run-1', 'workflow_completed', 0)).toBe('run-1:workflow_completed');
        expect(workflowNotificationDeliveryId('run-1', 'workflow_completed', 2)).toBe('run-1:workflow_completed:2');
        expect(workflowNotificationDeliveryId('r'.repeat(300), 'e', 3)).toMatch(/^r{254}:3$/);
    });

    it('keeps a valid delivery id the caller set and replaces any other', () => {
        expect(withWorkflowNotificationDeliveryId(undefined, 'run-1', 'done', 0)).toBeUndefined();
        expect(withWorkflowNotificationDeliveryId({ a: 'b' }, 'run-1', 'done', 0)).toEqual({ a: 'b' });
        expect(withWorkflowNotificationDeliveryId(undefined, 'run-1', 'done', 2)).toEqual({
            'X-Vertesia-Delivery-Id': 'run-1:done:2',
        });
        expect(
            withWorkflowNotificationDeliveryId({ 'x-vertesia-delivery-id': 'intent-1' }, 'run-1', 'done', 1),
        ).toEqual({ 'x-vertesia-delivery-id': 'intent-1' });
        // Not signable: the activity would fall back to the id of the first notification.
        expect(
            withWorkflowNotificationDeliveryId({ 'x-vertesia-delivery-id': 'bad.id', a: 'b' }, 'run-1', 'done', 1),
        ).toEqual({ a: 'b', 'X-Vertesia-Delivery-Id': 'run-1:done:1' });
    });

    it('hashes bodies as lower-case hex', async () => {
        await expect(sha256Hex('')).resolves.toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    });
});
