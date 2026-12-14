import { describe, expect, it } from 'vitest';
import {
    executionPayloadForLog,
    isSensitiveQueryParam,
    notifyEndpointsForLog,
    REDACTED_LOG_VALUE,
    redactUrlForLog,
    webhookForLog,
} from './log-redaction.js';

const SECRET = 'not-for-logs-7f3a';

describe('isSensitiveQueryParam', () => {
    it.each([
        'apiKey',
        'api_key',
        'API-KEY',
        'x-api-key',
        'access_token',
        'accessToken',
        'token',
        'client_secret',
        'X-Goog-Signature',
        'X-Amz-Security-Token',
        'sig',
        'password',
        'code',
        'accessKey',
        'secret_key',
        'subscription-key',
        'Ocp-Apim-Subscription-Key',
        'app_key',
        'pwd',
        'jwt',
    ])('treats %s as a credential', (name) => {
        expect(isSensitiveQueryParam(name)).toBe(true);
    });

    it.each(['recordId', 'jobId', 'event', 'mode', 'page', 'keyword', 'sort_key', 'passage'])('keeps %s', (name) => {
        expect(isSensitiveQueryParam(name)).toBe(false);
    });
});

describe('redactUrlForLog', () => {
    it('keeps the identifiers of a callback URL and redacts its key', () => {
        const url = `https://receiver.example.com/hooks/done?recordId=r-1001&jobId=j-7&mode=full&event=&apiKey=${SECRET}`;
        expect(redactUrlForLog(url)).toBe(
            'https://receiver.example.com/hooks/done?recordId=r-1001&jobId=j-7' +
                `&mode=full&event=&apiKey=${REDACTED_LOG_VALUE}`,
        );
    });

    it.each([
        [`https://h.example.com/p?apiKey=${SECRET}`],
        [`https://h.example.com/p?a=1&token=${SECRET}&token=${SECRET}`],
        [`https://h.example.com/p?api%5Fkey=${SECRET}`],
        [`https://h.example.com/p?x-api-key=${encodeURIComponent(`${SECRET}==`)}`],
        [`https://h.example.com/p?sig=${SECRET}=padding==`],
        [`https://user:${SECRET}@h.example.com/p?q=1`],
        [`https://h.example.com/p?q=1#access_token=${SECRET}`],
        [`https://h.example.com/p?X-Amz-Signature=${SECRET}&X-Amz-Date=20261130`],
        [`https://h.example.com/p?subscription-key=${SECRET}`],
        [`https://h.example.com/p?privateKey=${SECRET}`],
        [`https://h.example.com/p?XApiKey=${SECRET}`],
        [`https://h.example.com/p?accesstoken=${SECRET}`],
        [`https://h.example.com/p?clientsecret=${SECRET}`],
        [`https://h.example.com/p?jwt=${SECRET}`],
        [`https://h.example.com/p?pwd=${SECRET}`],
    ])('never returns the secret: %s', (url) => {
        const logged = redactUrlForLog(url);
        expect(logged).not.toContain(SECRET);
        expect(logged.startsWith('https://h.example.com/p')).toBe(true);
    });

    it('keeps a URL without a query as origin and path', () => {
        expect(redactUrlForLog('https://h.example.com/a/b')).toBe('https://h.example.com/a/b');
        expect(redactUrlForLog('https://h.example.com/')).toBe('https://h.example.com');
    });

    it('redacts a part without a name, keeps an empty identifier and redacts an empty credential', () => {
        expect(redactUrlForLog('https://h.example.com/p?flag&eventName=&apiKey=')).toBe(
            `https://h.example.com/p?${REDACTED_LOG_VALUE}&eventName=&apiKey=${REDACTED_LOG_VALUE}`,
        );
    });

    it('does not echo an unparseable URL', () => {
        expect(redactUrlForLog(`not a url ${SECRET}`)).toBe('[invalid URL]');
    });
});

describe('webhookForLog', () => {
    it.each([[null], [undefined], [42]])('does not throw on a malformed entry: %s', (entry) => {
        expect(webhookForLog(entry as unknown as string)).toBe('[invalid webhook]');
    });

    it('redacts a plain URL endpoint', () => {
        expect(webhookForLog(`https://h.example.com/p?id=1&apiKey=${SECRET}`)).toBe(
            `https://h.example.com/p?id=1&apiKey=${REDACTED_LOG_VALUE}`,
        );
    });

    it('keeps only header and data names of a spec', () => {
        const logged = webhookForLog({
            url: `https://h.example.com/p?token=${SECRET}`,
            version: 20250925,
            headers: { Authorization: `Bearer ${SECRET}` },
            data: { customer_secret: SECRET },
        });
        expect(logged).toEqual({
            url: `https://h.example.com/p?token=${REDACTED_LOG_VALUE}`,
            version: 20250925,
            header_names: ['Authorization'],
            data_keys: ['customer_secret'],
        });
        expect(JSON.stringify(logged)).not.toContain(SECRET);
    });
});

describe('redactUrlForLog on credential names a receiver chooses', () => {
    const stems = [
        'api key',
        'access token',
        'subscription key',
        'private key',
        'client secret',
        'signature',
        'password',
    ];
    const spellings = (stem: string): string[] => {
        const words = stem.split(' ');
        const camel = words.map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join('');
        return [
            camel,
            words.join('_'),
            words.join('-'),
            words.join('').toUpperCase(),
            `X-${words.join('-')}`,
            `${camel}2`,
            `${words.join('_')}_1`,
        ];
    };
    const names = stems.flatMap(spellings).concat(['jwt', 'JWT', 'pwd', 'passwd']);

    it.each(names)('redacts %s wherever it sits in the query', (name) => {
        for (const url of [
            `https://h.example.com/p?${name}=${SECRET}`,
            `https://h.example.com/p?recordId=r-1&${name}=${SECRET}&page=2`,
            `https://h.example.com/p?recordId=r-1&${encodeURIComponent(name)}=${SECRET}`,
        ]) {
            const logged = redactUrlForLog(url);
            expect(logged).not.toContain(SECRET);
            expect(logged).toContain(`${REDACTED_LOG_VALUE}`);
        }
    });

    it.each(['recordId', 'jobId', 'page', 'event', 'mode', 'customer_id', 'document-uuid', 'objectIds', 'Type'])(
        'keeps the identifier %s',
        (name) => {
            expect(redactUrlForLog(`https://h.example.com/p?${name}=v-1`)).toBe(`https://h.example.com/p?${name}=v-1`);
        },
    );
});

describe('redactUrlForLog fails closed', () => {
    it.each([
        // Credential names no list anticipates, plurals, numbering and suffixed forms
        'credential',
        'hmac',
        'auth_code',
        'authCode',
        'session',
        'sid',
        'sessionId',
        'ticket',
        'otp',
        'hash',
        'bearer',
        'pw',
        'tokens',
        'secrets',
        'token_v2',
        'tokenValue',
        'key_value',
        'X-Amz-Credential',
        'accesskeyid',
        'tok%C3%A9n',
        // Ordinary names that are not plainly identifiers
        'keyword',
        'note',
    ])('redacts the value of %s', (name) => {
        const logged = redactUrlForLog(`https://h.example.com/p?recordId=r-1&${name}=${SECRET}`);
        expect(logged).not.toContain(SECRET);
        expect(logged).toBe(`https://h.example.com/p?recordId=r-1&${name}=${REDACTED_LOG_VALUE}`);
    });

    it.each([
        [`https://h.example.com/p?${SECRET}`],
        [`https://h.example.com/p?=${SECRET}`],
        [`https://h.example.com/p?ret=https://x.example.com/?token=${SECRET}`],
        [`https://h.example.com/p?returnId=${encodeURIComponent(`https://x.example.com/?token=${SECRET}`)}`],
        [`https://h.example.com/p?id=1;apiKey=${SECRET}`],
        [`https://h.example.com/p?recordId=${SECRET}%20x`],
    ])('never returns the secret hidden in %s', (url) => {
        expect(redactUrlForLog(url)).not.toContain(SECRET);
    });

    it('keeps an identifier with plain characters, including uuids and colons', () => {
        const url = 'https://h.example.com/p?documentId=db0e1c2f-6891-4336-ace1-14a9f7ea897f&ref=a&jobId=urn:job:7';
        expect(redactUrlForLog(url)).toBe(
            `https://h.example.com/p?documentId=db0e1c2f-6891-4336-ace1-14a9f7ea897f&ref=${REDACTED_LOG_VALUE}&jobId=urn:job:7`,
        );
    });
});

describe('executionPayloadForLog', () => {
    const callback = `https://receiver.example.com/hooks/done?recordId=r-1&apiKey=${SECRET}`;
    const redacted = `https://receiver.example.com/hooks/done?recordId=r-1&apiKey=${REDACTED_LOG_VALUE}`;

    it('drops the auth token and redacts every callback, wherever it sits', () => {
        const payload = {
            account_id: 'a',
            auth_token: `token-${SECRET}`,
            notify_endpoints: [callback, { url: callback, headers: { Authorization: SECRET } }],
            vars: { interaction: 'i', notify_endpoints: [callback] },
            params: { webhook: callback, headers: { 'X-Api-Key': SECRET }, method: 'POST' },
        };
        const before = JSON.stringify(payload);
        const logged = executionPayloadForLog(payload);

        expect(JSON.stringify(logged)).not.toContain(SECRET);
        expect(JSON.stringify(payload)).toBe(before);
        expect(logged).toEqual({
            account_id: 'a',
            notify_endpoints: [redacted, { url: redacted, header_names: ['Authorization'] }],
            vars: { interaction: 'i', notify_endpoints: [redacted] },
            params: { webhook: redacted, method: 'POST', header_names: ['X-Api-Key'] },
        });
    });

    it.each([
        ['a single URL', callback],
        ['an object', { url: callback, headers: { Authorization: SECRET } }],
        ['a number', 42],
        ['an array of junk', [null, 7, { url: callback }]],
    ])('never throws or leaks when notify_endpoints is %s', (_label, endpoints) => {
        const logged = executionPayloadForLog({ notify_endpoints: endpoints, vars: { notify_endpoints: endpoints } });
        expect(JSON.stringify(logged)).not.toContain(SECRET);
    });

    it.each([undefined, null, 'text', 3])('returns %s unchanged', (payload) => {
        expect(executionPayloadForLog(payload)).toBe(payload);
    });

    it('leaves a missing notify_endpoints missing', () => {
        expect(notifyEndpointsForLog(undefined)).toBeUndefined();
        expect(executionPayloadForLog({ vars: {} })).toEqual({ vars: {} });
    });
});
