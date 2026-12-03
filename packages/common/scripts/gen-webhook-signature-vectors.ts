/**
 * Writes `test/webhook-signature-vectors.json`: requests signed the way Vertesia signs its webhooks, with the result
 * a receiver must reach for each. The vectors are shared with the Vertesia SDKs in other languages, which copy the
 * file into their tests, so that every verifier checks the same bytes.
 *
 * Run with `pnpm exec tsx scripts/gen-webhook-signature-vectors.ts`. ECDSA signatures are randomized and the keys
 * are generated on each run, so every run rewrites the whole file: copy the new file into the SDKs after a run.
 *
 * The public-key (`v1a`) requests are signed with `buildWebhookKeySigningInput`. The HMAC (`v1`) requests follow the
 * scheme of per-subscription signing secrets: `v1=<hex HMAC-SHA256(secret, "<timestamp>.<delivery id>.<raw body>")>`,
 * keyed by the UTF-8 bytes of the whole secret as shown, `whsec_` prefix included.
 */
import { createHmac, webcrypto } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    buildWebhookKeySigningInput,
    DEFAULT_WEBHOOK_KEY_SIGNATURE_TOLERANCE_SECONDS,
    sha256Hex,
    WebhookKeySignatureHeaders,
} from '../src/webhook-signature.js';

const subtle = webcrypto.subtle;

const NOW = 1_800_000_000;
const ACCOUNT_ID = '652feb8b38902b2e2245a2fb';
const PROJECT_ID = '69dcf023c2a0761b44051f6f';
const OTHER_ID = '000000000000000000000000';
const KEY_ID = 'test:1';
const ROTATED_KEY_ID = 'test:2';
const RSA_KEY_ID = 'test-rsa:1';
const DELIVERY_ID = '0199c2d4-6b1d-7cf2-a1e5-4cac6778091e:workflow_completed';
const BODY = '{"event_name":"workflow_completed","workflow_run_id":"0199c2d4-6b1d-7cf2-a1e5-4cac6778091e"}';
/**
 * Synthetic secrets in the issued format: `whsec_` and the unpadded base64url of 32 bytes. The bytes are chosen so
 * that the encoding is mostly `-` and `_`: secret scanners match `whsec_` followed by a long alphanumeric run, which
 * a random secret in this format would trip.
 */
function syntheticSecret(byteAt: (index: number) => number): string {
    return `whsec_${Buffer.from(Array.from({ length: 32 }, (_, i) => byteAt(i))).toString('base64url')}`;
}
const HMAC_SECRET = syntheticSecret((i) => [0xfb, 0xff, i][i % 3]);
/** Another secret in the same format. */
const OTHER_HMAC_SECRET = syntheticSecret((i) => [0xff, 0xef, 0x80 + i][i % 3]);
const HMAC_DELIVERY_ID = '6650a1b2c3d4e5f6a7b8c9d0';

type Expected =
    | { valid: true; delivery_id: string; account_id?: string; project_id?: string; key_id?: string; timestamp: number }
    | { valid: false; reason: string };

interface KeySignatureVector {
    name: string;
    description: string;
    body: string;
    headers: Record<string, string>;
    now: number;
    tolerance_seconds?: number;
    expected_project_id?: string;
    expected_account_id?: string;
    expected: Expected;
}

interface HmacSignatureVector {
    name: string;
    description: string;
    secret: string;
    body: string;
    headers: Record<string, string>;
    now: number;
    tolerance_seconds?: number;
    expected: Expected;
}

function toBase64Url(bytes: Uint8Array): string {
    return Buffer.from(bytes).toString('base64url');
}

/** The ASN.1 DER form of a raw `r || s` signature: what Java and OpenSSL produce, and what the scheme rejects. */
function rawToDer(raw: Uint8Array): Uint8Array {
    const integer = (bytes: Uint8Array) => {
        let start = 0;
        while (start < bytes.length - 1 && bytes[start] === 0) start++;
        const trimmed = bytes.slice(start);
        const value = trimmed[0] & 0x80 ? Uint8Array.of(0, ...trimmed) : trimmed;
        return Uint8Array.of(0x02, value.length, ...value);
    };
    const r = integer(raw.slice(0, 32));
    const s = integer(raw.slice(32));
    return Uint8Array.of(0x30, r.length + s.length, ...r, ...s);
}

/** The STS JWKS also lists the RSA keys of its tokens: a verifier skips them. */
async function generateRsaJwk(kid: string) {
    const pair = await subtle.generateKey(
        { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' },
        true,
        ['sign', 'verify'],
    );
    const jwk = await subtle.exportKey('jwk', pair.publicKey);
    return { kty: 'RSA', n: jwk.n, e: jwk.e, kid, alg: 'RS256', use: 'sig' };
}

async function generateKey(kid: string) {
    const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await subtle.exportKey('jwk', pair.publicKey);
    return {
        privateKey: pair.privateKey,
        jwk: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, kid, alg: 'ES256', use: 'sig' },
    };
}

interface SignFields {
    timestamp?: number;
    delivery_id?: string;
    account_id?: string;
    project_id?: string;
    body?: string;
}

async function signRaw(privateKey: webcrypto.CryptoKey, fields: SignFields = {}): Promise<Uint8Array> {
    const input = buildWebhookKeySigningInput({
        timestamp: fields.timestamp ?? NOW,
        delivery_id: fields.delivery_id ?? DELIVERY_ID,
        account_id: fields.account_id ?? ACCOUNT_ID,
        project_id: fields.project_id ?? PROJECT_ID,
        body_sha256: await sha256Hex(fields.body ?? BODY),
    });
    const signature = await subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        privateKey,
        new TextEncoder().encode(input),
    );
    return new Uint8Array(signature);
}

function keyHeaders(signature: string, fields: SignFields & { key_id?: string } = {}): Record<string, string> {
    return {
        [WebhookKeySignatureHeaders.signature]: signature,
        [WebhookKeySignatureHeaders.keyId]: fields.key_id ?? KEY_ID,
        [WebhookKeySignatureHeaders.timestamp]: String(fields.timestamp ?? NOW),
        [WebhookKeySignatureHeaders.deliveryId]: fields.delivery_id ?? DELIVERY_ID,
        [WebhookKeySignatureHeaders.accountId]: fields.account_id ?? ACCOUNT_ID,
        [WebhookKeySignatureHeaders.projectId]: fields.project_id ?? PROJECT_ID,
        'Content-Type': 'application/json',
    };
}

function valid(fields: { key_id?: string; timestamp?: number; delivery_id?: string } = {}): Expected {
    return {
        valid: true,
        delivery_id: fields.delivery_id ?? DELIVERY_ID,
        account_id: ACCOUNT_ID,
        project_id: PROJECT_ID,
        key_id: fields.key_id ?? KEY_ID,
        timestamp: fields.timestamp ?? NOW,
    };
}

function invalid(reason: string): Expected {
    return { valid: false, reason };
}

function hmacHeaders(secret: string | Buffer, body: string, fields: { timestamp?: number; delivery_id?: string } = {}) {
    const timestamp = fields.timestamp ?? NOW;
    const deliveryId = fields.delivery_id ?? HMAC_DELIVERY_ID;
    const signature = createHmac('sha256', typeof secret === 'string' ? Buffer.from(secret, 'utf8') : secret)
        .update(`${timestamp}.${deliveryId}.`, 'utf8')
        .update(Buffer.from(body, 'utf8'))
        .digest('hex');
    return {
        'X-Vertesia-Signature': `v1=${signature}`,
        'X-Vertesia-Timestamp': String(timestamp),
        'X-Vertesia-Delivery-Id': deliveryId,
        'X-Vertesia-Event-Id': '01HF7YAT00ABCDEFGHJKMNPQRS',
        'Content-Type': 'application/json',
    };
}

function lowerCaseKeys(headers: Record<string, string>): Record<string, string> {
    return Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
}

function without(headers: Record<string, string>, name: string): Record<string, string> {
    return Object.fromEntries(Object.entries(headers).filter(([key]) => key !== name));
}

async function main() {
    const key = await generateKey(KEY_ID);
    const rotated = await generateKey(ROTATED_KEY_ID);
    // Same kid as the published key, but not the key the JWKS lists: a forged signature.
    const impostor = await generateKey(KEY_ID);
    const rsa = await generateRsaJwk(RSA_KEY_ID);

    const signature = await signRaw(key.privateKey);
    const v1a = `v1a=${toBase64Url(signature)}`;
    const headers = keyHeaders(v1a);
    const nonAsciiBody = '{"title":"Café ☕ 🚀","note":"line\\nbreak"}';
    const tolerance = DEFAULT_WEBHOOK_KEY_SIGNATURE_TOLERANCE_SECONDS;

    const keySignature: KeySignatureVector[] = [
        {
            name: 'valid',
            description: 'A request signed by a key of the JWKS, checked against the receiver project.',
            body: BODY,
            headers,
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: valid(),
        },
        {
            name: 'valid_lower_case_headers',
            description: 'Header names are case-insensitive.',
            body: BODY,
            headers: lowerCaseKeys(headers),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: valid(),
        },
        {
            name: 'valid_expected_account',
            description: 'The receiver also names its account.',
            body: BODY,
            headers,
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected_account_id: ACCOUNT_ID,
            expected: valid(),
        },
        {
            name: 'valid_without_expectations',
            description: 'No expected project or account: the signature alone is checked.',
            body: BODY,
            headers,
            now: NOW,
            expected: valid(),
        },
        {
            name: 'valid_non_ascii_body',
            description: 'The body hash is over the UTF-8 bytes of the body, not its characters.',
            body: nonAsciiBody,
            headers: keyHeaders(`v1a=${toBase64Url(await signRaw(key.privateKey, { body: nonAsciiBody }))}`),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: valid(),
        },
        {
            name: 'valid_empty_body',
            description: 'An empty body hashes to the SHA-256 of no bytes.',
            body: '',
            headers: keyHeaders(`v1a=${toBase64Url(await signRaw(key.privateKey, { body: '' }))}`),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: valid(),
        },
        {
            name: 'valid_rotated_key',
            description: 'Signed by the second key of the JWKS, picked by its kid.',
            body: BODY,
            headers: keyHeaders(`v1a=${toBase64Url(await signRaw(rotated.privateKey))}`, { key_id: ROTATED_KEY_ID }),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: valid({ key_id: ROTATED_KEY_ID }),
        },
        {
            name: 'valid_padded_signature',
            description: 'Base64url padding on the signature is accepted.',
            body: BODY,
            headers: keyHeaders(`v1a=${toBase64Url(signature)}==`),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: valid(),
        },
        {
            name: 'valid_oldest_timestamp',
            description: 'A timestamp exactly the tolerance away from now is accepted.',
            body: BODY,
            headers: keyHeaders(`v1a=${toBase64Url(await signRaw(key.privateKey, { timestamp: NOW - tolerance }))}`, {
                timestamp: NOW - tolerance,
            }),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: valid({ timestamp: NOW - tolerance }),
        },
        {
            name: 'tampered_body',
            description: 'The body differs from the signed one.',
            body: BODY.replace('workflow_completed', 'workflow_failed'),
            headers,
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('invalid_signature'),
        },
        {
            name: 're_serialized_body',
            description: 'The same JSON with other whitespace: verify the raw bytes, never re-serialized JSON.',
            body: JSON.stringify(JSON.parse(BODY), null, 2),
            headers,
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'wrong_project',
            description: 'Correctly signed for another project than the receiver one.',
            body: BODY,
            headers,
            now: NOW,
            expected_project_id: OTHER_ID,
            expected: invalid('project_mismatch'),
        },
        {
            name: 'wrong_account',
            description: 'Correctly signed for another account than the receiver one.',
            body: BODY,
            headers,
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected_account_id: OTHER_ID,
            expected: invalid('account_mismatch'),
        },
        {
            name: 'project_header_replaced',
            description: 'The project header differs from the signed project.',
            body: BODY,
            headers: keyHeaders(v1a, { project_id: OTHER_ID }),
            now: NOW,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'account_header_replaced',
            description: 'The account header differs from the signed account.',
            body: BODY,
            headers: keyHeaders(v1a, { account_id: OTHER_ID }),
            now: NOW,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'delivery_id_header_replaced',
            description: 'The delivery id header differs from the signed delivery id.',
            body: BODY,
            headers: keyHeaders(v1a, { delivery_id: 'another-delivery' }),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'timestamp_header_replaced',
            description: 'The timestamp header differs from the signed timestamp.',
            body: BODY,
            headers: keyHeaders(v1a, { timestamp: NOW + 1 }),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'stale_timestamp',
            description: 'Signed one second more than the tolerance ago.',
            body: BODY,
            headers: keyHeaders(
                `v1a=${toBase64Url(await signRaw(key.privateKey, { timestamp: NOW - tolerance - 1 }))}`,
                { timestamp: NOW - tolerance - 1 },
            ),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('timestamp_out_of_tolerance'),
        },
        {
            name: 'future_timestamp',
            description: 'Signed one second more than the tolerance in the future.',
            body: BODY,
            headers: keyHeaders(
                `v1a=${toBase64Url(await signRaw(key.privateKey, { timestamp: NOW + tolerance + 1 }))}`,
                { timestamp: NOW + tolerance + 1 },
            ),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('timestamp_out_of_tolerance'),
        },
        {
            name: 'custom_tolerance',
            description: 'The receiver narrows the tolerance to 60 seconds.',
            body: BODY,
            headers: keyHeaders(`v1a=${toBase64Url(await signRaw(key.privateKey, { timestamp: NOW - 61 }))}`, {
                timestamp: NOW - 61,
            }),
            now: NOW,
            tolerance_seconds: 60,
            expected_project_id: PROJECT_ID,
            expected: invalid('timestamp_out_of_tolerance'),
        },
        {
            name: 'non_numeric_timestamp',
            description: 'The timestamp is not a decimal integer.',
            body: BODY,
            headers: { ...headers, [WebhookKeySignatureHeaders.timestamp]: '1.8e9' },
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('invalid_timestamp'),
        },
        {
            name: 'negative_timestamp',
            description: 'The timestamp is negative.',
            body: BODY,
            headers: { ...headers, [WebhookKeySignatureHeaders.timestamp]: `-${NOW}` },
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('invalid_timestamp'),
        },
        {
            name: 'unknown_key',
            description: 'The key id is not in the JWKS: refetch the JWKS once before rejecting.',
            body: BODY,
            headers: { ...headers, [WebhookKeySignatureHeaders.keyId]: 'test:unknown' },
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('unknown_key'),
        },
        {
            name: 'rsa_key',
            description: 'The key id names an RSA key of the JWKS: only P-256 EC keys sign webhooks.',
            body: BODY,
            headers: { ...headers, [WebhookKeySignatureHeaders.keyId]: RSA_KEY_ID },
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('unknown_key'),
        },
        {
            name: 'impostor_key',
            description: 'Signed by another key that claims the kid of a published key.',
            body: BODY,
            headers: keyHeaders(`v1a=${toBase64Url(await signRaw(impostor.privateKey))}`),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'signed_by_another_published_key',
            description:
                'Signed by the second published key but naming the first: only the named key may verify, never ' +
                'another key of the JWKS.',
            body: BODY,
            headers: keyHeaders(`v1a=${toBase64Url(await signRaw(rotated.privateKey))}`),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'der_encoded_signature',
            description: 'The signature is ASN.1 DER instead of the 64-byte r || s form.',
            body: BODY,
            headers: keyHeaders(`v1a=${toBase64Url(rawToDer(signature))}`),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'truncated_signature',
            description: 'The signature is 63 bytes long.',
            body: BODY,
            headers: keyHeaders(`v1a=${toBase64Url(signature.slice(0, 63))}`),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'not_base64url_signature',
            description: 'The signature is not base64url.',
            body: BODY,
            headers: keyHeaders('v1a=***'),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'hmac_scheme_in_key_header',
            description: 'The HMAC scheme in the public-key signature header.',
            body: BODY,
            headers: keyHeaders('v1=abcd'),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('unsupported_version'),
        },
        {
            name: 'empty_signature',
            description: 'The version tag without a signature.',
            body: BODY,
            headers: keyHeaders('v1a='),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('unsupported_version'),
        },
        {
            name: 'missing_signature_header',
            description: 'No signature header.',
            body: BODY,
            headers: without(headers, WebhookKeySignatureHeaders.signature),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('missing_header'),
        },
        {
            name: 'missing_project_header',
            description: 'No project header.',
            body: BODY,
            headers: without(headers, WebhookKeySignatureHeaders.projectId),
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('missing_header'),
        },
        {
            name: 'empty_key_id_header',
            description: 'An empty header counts as missing.',
            body: BODY,
            headers: { ...headers, [WebhookKeySignatureHeaders.keyId]: '' },
            now: NOW,
            expected_project_id: PROJECT_ID,
            expected: invalid('missing_header'),
        },
    ];

    const hmac = hmacHeaders(HMAC_SECRET, BODY);
    const dottedBody = '{"event_name":"content.created","id":"1"}';
    const dotted = hmacHeaders(HMAC_SECRET, dottedBody);
    const hmacSignature: HmacSignatureVector[] = [
        {
            name: 'valid',
            description: 'A request signed with the subscription secret.',
            secret: HMAC_SECRET,
            body: BODY,
            headers: hmac,
            now: NOW,
            expected: { valid: true, delivery_id: HMAC_DELIVERY_ID, timestamp: NOW },
        },
        {
            name: 'valid_lower_case_headers',
            description: 'Header names are case-insensitive.',
            secret: HMAC_SECRET,
            body: BODY,
            headers: lowerCaseKeys(hmac),
            now: NOW,
            expected: { valid: true, delivery_id: HMAC_DELIVERY_ID, timestamp: NOW },
        },
        {
            name: 'valid_non_ascii_body',
            description: 'The HMAC is over the UTF-8 bytes of the body.',
            secret: HMAC_SECRET,
            body: nonAsciiBody,
            headers: hmacHeaders(HMAC_SECRET, nonAsciiBody),
            now: NOW,
            expected: { valid: true, delivery_id: HMAC_DELIVERY_ID, timestamp: NOW },
        },
        {
            name: 'valid_body_holds_separator',
            description:
                'A body holding a dot verifies: only a delivery id holding one is rejected (see ' +
                'delivery_id_holds_separator, which has the same HMAC).',
            secret: HMAC_SECRET,
            body: dottedBody,
            headers: dotted,
            now: NOW,
            expected: { valid: true, delivery_id: HMAC_DELIVERY_ID, timestamp: NOW },
        },
        {
            name: 'valid_clock_skew',
            description: 'Signed ten minutes before the receiver clock, within the tolerance.',
            secret: HMAC_SECRET,
            body: BODY,
            headers: hmacHeaders(HMAC_SECRET, BODY, { timestamp: NOW - 600 }),
            now: NOW,
            expected: { valid: true, delivery_id: HMAC_DELIVERY_ID, timestamp: NOW - 600 },
        },
        {
            name: 'future_timestamp',
            description: 'Signed one second more than the tolerance in the future.',
            secret: HMAC_SECRET,
            body: BODY,
            headers: hmacHeaders(HMAC_SECRET, BODY, { timestamp: NOW + tolerance + 1 }),
            now: NOW,
            expected: invalid('timestamp_out_of_tolerance'),
        },
        {
            name: 'tampered_body',
            description: 'The body differs from the signed one.',
            secret: HMAC_SECRET,
            body: BODY.replace('workflow_completed', 'workflow_failed'),
            headers: hmac,
            now: NOW,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'wrong_secret',
            description: 'Verified with another secret.',
            secret: OTHER_HMAC_SECRET,
            body: BODY,
            headers: hmac,
            now: NOW,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'decoded_secret',
            description:
                'Signed with the base64url-decoded secret: the key is the whole secret string, not its decoded bytes.',
            secret: HMAC_SECRET,
            body: BODY,
            headers: hmacHeaders(Buffer.from(HMAC_SECRET.slice('whsec_'.length), 'base64url'), BODY),
            now: NOW,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'delivery_id_header_replaced',
            description: 'The delivery id header differs from the signed one.',
            secret: HMAC_SECRET,
            body: BODY,
            headers: { ...hmac, 'X-Vertesia-Delivery-Id': 'another-delivery' },
            now: NOW,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'delivery_id_holds_separator',
            description:
                'The boundary between the delivery id and the body moved: the same HMAC covers a delivery id holding ' +
                'a dot and the rest of the body. Delivery ids never hold a dot, so reject one that does.',
            secret: HMAC_SECRET,
            body: dottedBody.slice(dottedBody.indexOf('.') + 1),
            headers: {
                ...dotted,
                'X-Vertesia-Delivery-Id': `${HMAC_DELIVERY_ID}.${dottedBody.slice(0, dottedBody.indexOf('.'))}`,
            },
            now: NOW,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'stale_timestamp',
            description: 'Signed one second more than the tolerance ago.',
            secret: HMAC_SECRET,
            body: BODY,
            headers: hmacHeaders(HMAC_SECRET, BODY, { timestamp: NOW - tolerance - 1 }),
            now: NOW,
            expected: invalid('timestamp_out_of_tolerance'),
        },
        {
            name: 'non_numeric_timestamp',
            description: 'The timestamp is not a decimal integer.',
            secret: HMAC_SECRET,
            body: BODY,
            headers: { ...hmac, 'X-Vertesia-Timestamp': 'yesterday' },
            now: NOW,
            expected: invalid('invalid_timestamp'),
        },
        {
            name: 'not_hex_signature',
            description: 'The signature is not hex.',
            secret: HMAC_SECRET,
            body: BODY,
            headers: { ...hmac, 'X-Vertesia-Signature': 'v1=zz' },
            now: NOW,
            expected: invalid('invalid_signature'),
        },
        {
            name: 'public_key_scheme_in_hmac_header',
            description: 'Another scheme in the HMAC signature header.',
            secret: HMAC_SECRET,
            body: BODY,
            headers: { ...hmac, 'X-Vertesia-Signature': 'v1a=abcd' },
            now: NOW,
            expected: invalid('unsupported_version'),
        },
        {
            name: 'missing_signature_header',
            description: 'No signature header: the subscription is not signed with HMAC.',
            secret: HMAC_SECRET,
            body: BODY,
            headers: without(hmac, 'X-Vertesia-Signature'),
            now: NOW,
            expected: invalid('missing_header'),
        },
    ];

    const vectors = {
        description:
            'Webhook signature test vectors. Generated by packages/common/scripts/gen-webhook-signature-vectors.ts; ' +
            'do not edit by hand. Bodies are UTF-8 strings: verify their UTF-8 bytes. A vector without ' +
            'tolerance_seconds uses the default tolerance of 900 seconds.',
        jwks: { keys: [rsa, key.jwk, rotated.jwk] },
        key_signature: keySignature,
        hmac_signature: hmacSignature,
    };
    const target = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'webhook-signature-vectors.json');
    writeFileSync(target, `${JSON.stringify(vectors, null, 4)}\n`);
    console.log(`Wrote ${keySignature.length + hmacSignature.length} vectors to ${target}`);
}

await main();
