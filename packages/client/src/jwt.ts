import type { AuthTokenPayload } from '@vertesia/common';

export function decodeJWT(jwt: string): AuthTokenPayload {
    // Never echo the token itself in these messages: it is a live credential, and decode failures
    // are routinely logged. The shape of the failure is enough to identify the caller's mistake.
    const segments = typeof jwt === 'string' ? jwt.split('.') : [];
    if (segments.length !== 3 || !segments[1]) {
        throw new Error(
            `Invalid auth token: expected a JWT of three dot-separated segments, got ${segments.length || 'none'}`,
        );
    }

    let decodedJson: string;
    try {
        decodedJson = base64UrlDecode(segments[1]);
    } catch (err) {
        throw new Error(`Invalid auth token: payload segment is not base64url (${(err as Error).message})`);
    }

    // Decoding is not authentication; servers verify the signature and permission contract.
    try {
        return JSON.parse(decodedJson);
    } catch {
        throw new Error('Invalid auth token: payload segment is not JSON');
    }
}

type RuntimeBuffer = {
    from(
        input: string,
        encoding: string,
    ): {
        toString(encoding: string): string;
    };
};

function getRuntimeBuffer() {
    return (globalThis as typeof globalThis & { Buffer?: RuntimeBuffer }).Buffer;
}

function base64UrlDecode(input: string): string {
    // Convert base64url to base64
    const base64 = input
        .replace(/-/g, '+')
        .replace(/_/g, '/')
        // Pad with '=' to make length a multiple of 4
        .padEnd(Math.ceil(input.length / 4) * 4, '=');

    const runtimeBuffer = getRuntimeBuffer();
    if (runtimeBuffer) {
        // Node.js
        return runtimeBuffer.from(base64, 'base64').toString('utf-8');
    } else if (typeof atob !== 'undefined' && typeof TextDecoder !== 'undefined') {
        // Browser
        const binary = atob(base64);
        const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
        // decode to utf8
        return new TextDecoder().decode(bytes);
    } else {
        throw new Error('No base64 decoder available');
    }
}
