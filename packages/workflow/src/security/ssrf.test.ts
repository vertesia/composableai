import { afterEach, describe, expect, it } from 'vitest';
import { safeFetch, setOutboundFetch, URLValidationError } from './ssrf.js';

const SECRET = 'redirect-secret-0042';

afterEach(() => {
    setOutboundFetch(undefined);
});

describe('safeFetch', () => {
    it('refuses a redirect without putting the URL credential in the error', async () => {
        setOutboundFetch(
            async () => new Response(null, { status: 302, headers: { location: 'https://elsewhere.test/' } }),
        );

        const error = await safeFetch(`https://receiver.example.com/hooks/done?recordId=r-1&apiKey=${SECRET}`).catch(
            (err: unknown) => err,
        );

        expect(error).toBeInstanceOf(URLValidationError);
        expect((error as Error).message).toBe(
            'Request to https://receiver.example.com/hooks/done?recordId=r-1&apiKey=[redacted] returned a redirect (302), which is not allowed',
        );
        expect((error as Error).message).not.toContain(SECRET);
    });

    it('returns a response that is not a redirect, including a 304 without a location', async () => {
        setOutboundFetch(async () => new Response(null, { status: 304 }));
        const response = await safeFetch('https://receiver.example.com/hooks/done');
        expect(response.status).toBe(304);
    });
});
