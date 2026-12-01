import assert from 'node:assert';
import { mock } from 'node:test';
import { KoaServer } from '@koa-stack/server';
import {
    AuthorizationChangedError,
    ConnectionError,
    FetchClient,
    generateIdempotencyKey,
    RequestError,
    ResponseReadError,
    ServerError,
} from '../src/index.js';
import Endpoints from './endpoints.js';

const HOST = '127.0.0.1';
const server = new KoaServer();

function captureRetryDelays() {
    const delays: number[] = [];
    const original = globalThis.setTimeout;
    const timer = mock.method(globalThis, 'setTimeout', (callback: () => void, delay = 0) => {
        delays.push(delay);
        return original(callback, 0);
    });
    return { delays, restore: () => timer.mock.restore() };
}

server.mount('/api/v1', Endpoints);

let client: FetchClient;

before(async () => {
    await server.start(0, { host: HOST });
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Unable to resolve test server address');
    }
    client = new FetchClient(`http://${HOST}:${address.port}/api/v1`).withHeaders({
        authorization: 'Bearer 1234',
    });
});

after(() => server.stop());

describe('Test requests', () => {
    it('keeps request headers out of serialized request errors', () => {
        const request = new Request('https://example.test/private', {
            headers: { authorization: 'Bearer secret-token' },
        });
        const error = new RequestError('Request failed', request, 500, {});

        assert.equal(error.request, request);
        assert.equal(Object.prototype.propertyIsEnumerable.call(error, 'request'), false);
        assert(!JSON.stringify(error).includes('secret-token'));
    });

    it('get method works', (done) => {
        client
            .get('/')
            .then((payload) => {
                assert((payload as { message: string }).message === 'Hello World!');
                done();
            })
            .catch(done);
    });
    it('withHeaders works', (done) => {
        client
            .get('/token')
            .then((payload) => {
                assert((payload as { token: string }).token === '1234');
                done();
            })
            .catch(done);
    });
    it('rejects a successful non-JSON response, keeping its status and text on the error', async () => {
        await assert.rejects(client.get('/html'), (err: unknown) => {
            if (!(err instanceof ResponseReadError)) return false;
            assert.equal(err.status, 0);
            assert.equal(err.responseStatus, 200);
            assert.equal((err.payload as { text?: string }).text, '<html><body>Hello!</body></html>');
            return true;
        });
    });
    it('does not relay a non-JSON success from upstream as a 2xx answer', async () => {
        const original = console.error;
        console.error = () => {};
        try {
            await assert.rejects(client.get('/relay-html'), (err: unknown) => {
                if (!(err instanceof ServerError)) return false;
                assert.equal(err.status, 500);
                return true;
            });
        } finally {
            console.error = original;
        }
    });
    it('handles errors in incorrect content type', (done) => {
        type FetchErr = {
            payload: { text: string };
            status: number;
            original_message: string;
            message: string;
        };
        client
            .get('/html-error')
            .catch((err: unknown) => {
                const e = err as FetchErr;
                assert(e.payload.text === '<html><body>Error!</body></html>');
                assert(e.status === 401);
                assert(e.original_message.startsWith('Server Error: 401'));
                assert(e.original_message.includes('non-JSON response'));
                assert(!e.message.includes('Unexpected token'));
                done();
            })
            .catch(done);
    });
    it('handles no content', (done) => {
        client
            .get('/no-content')
            .then((payload) => {
                assert(payload === undefined);
                assert(client.response?.status === 204);
                done();
            })
            .catch(done);
    });
    it('does not retry by default', async () => {
        let attempts = 0;
        const noRetryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            return new Response(JSON.stringify({ message: 'unavailable' }), {
                status: 503,
                headers: { 'content-type': 'application/json' },
            });
        });

        let error: unknown;
        try {
            await noRetryClient.get('/unstable');
        } catch (err: unknown) {
            error = err;
        }

        assert.equal(attempts, 1);
        assert.equal((error as { status?: number }).status, 503);
    });
    it('does not type an unknown 429 as a generic API rate-limit response', async () => {
        const unknownClient = new FetchClient(
            'http://example.test',
            async () =>
                new Response(JSON.stringify({ message: 'provider overloaded' }), {
                    status: 429,
                    headers: { 'content-type': 'application/json', 'retry-after': '1' },
                }),
        );

        let error: unknown;
        try {
            await unknownClient.get('/execute');
        } catch (err: unknown) {
            error = err;
        }

        assert.equal((error as { status?: number }).status, 429);
        assert.equal((error as { rateLimit?: unknown }).rateLimit, undefined);
        assert.equal((error as { retryAfterMs?: number }).retryAfterMs, 1_000);
    });
    it('uses the larger generic retry floor without typing it as an API quota response', async () => {
        const unknownClient = new FetchClient(
            'http://example.test',
            async () =>
                new Response(JSON.stringify({ message: 'provider overloaded' }), {
                    status: 429,
                    headers: {
                        'content-type': 'application/json',
                        'retry-after': '2',
                        'x-retry-after-ms': '1234',
                    },
                }),
        );

        await assert.rejects(unknownClient.get('/execute'), (error: unknown) => {
            assert.equal((error as { rateLimit?: unknown }).rateLimit, undefined);
            assert.equal((error as { retryAfterMs?: number }).retryAfterMs, 2_000);
            return true;
        });
    });
    it('does not shorten a server retry floor through jitter or a client cap', async () => {
        let attempts = 0;
        const startedAt = Date.now();
        const originalRandom = Math.random;
        Math.random = () => 0;
        try {
            const retryClient = new FetchClient('http://example.test', async () => {
                attempts++;
                return new Response(JSON.stringify({ attempts }), {
                    status: attempts === 1 ? 503 : 200,
                    headers: { 'content-type': 'application/json', 'retry-after': '0.05' },
                });
            }).withRetryPolicy({ attempts: 2, jitter: true, baseDelayMs: 0, maxDelayMs: 1 });
            await retryClient.get('/unstable');
            assert.equal(attempts, 2);
            assert.ok(Date.now() - startedAt >= 50);
        } finally {
            Math.random = originalRandom;
        }
    });

    it('adds bounded nonnegative jitter above transient server floors only when enabled', async () => {
        const random = mock.method(Math, 'random', () => 0.5);
        try {
            for (const status of [502, 503, 504]) {
                for (const jitter of [false, true]) {
                    const captured = captureRetryDelays();
                    try {
                        let attempts = 0;
                        const retryClient = new FetchClient('http://example.test', async () => {
                            attempts++;
                            return new Response('{}', {
                                status: attempts === 1 ? status : 200,
                                headers: { 'content-type': 'application/json', 'retry-after': '5' },
                            });
                        }).withRetryPolicy({ attempts: 2, jitter, maxDelayMs: 1 });
                        await retryClient.get('/unstable');
                        assert.equal(attempts, 2);
                        assert.deepEqual(captured.delays, [jitter ? 5_250 : 5_000]);
                    } finally {
                        captured.restore();
                    }
                }
            }
        } finally {
            random.mock.restore();
        }
    });

    it('preserves valid millisecond and HTTP-date floors while ignoring malformed hints', async () => {
        const originalNow = Date.now;
        Date.now = () => 1_000_000;
        try {
            for (const [headers, expected] of [
                [{ 'retry-after': new Date(1_005_000).toUTCString(), 'x-retry-after-ms': '1234' }, 5_000],
                [{ 'retry-after': 'invalid', 'x-retry-after-ms': '1234' }, 1_234],
                [{ 'retry-after': '1', 'x-ratelimit-retry-ms': '1500' }, 1_500],
            ] as const) {
                const retryClient = new FetchClient(
                    'http://example.test',
                    async () =>
                        new Response(JSON.stringify({ message: 'busy' }), {
                            status: 429,
                            headers: { 'content-type': 'application/json', ...headers },
                        }),
                );
                await assert.rejects(retryClient.get('/busy'), (error: unknown) => {
                    assert.equal((error as { retryAfterMs?: number }).retryAfterMs, expected);
                    return true;
                });
            }
        } finally {
            Date.now = originalNow;
        }
    });

    it('returns a refusal whose retry floor exceeds timer capacity instead of retrying early', async () => {
        let attempts = 0;
        const retryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            return new Response(JSON.stringify({ message: 'busy' }), {
                status: 503,
                headers: { 'content-type': 'application/json', 'retry-after': '2147484' },
            });
        }).withRetryPolicy({ attempts: 2 });
        await assert.rejects(retryClient.get('/busy'), (error: unknown) => {
            assert.equal((error as { retryAfterMs?: number }).retryAfterMs, 2_147_484_000);
            return true;
        });
        assert.equal(attempts, 1);
    });

    it('retries opted-in transient responses for idempotent methods', async () => {
        let attempts = 0;
        const retryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            return new Response(JSON.stringify({ attempts }), {
                status: attempts === 1 ? 503 : 200,
                headers: { 'content-type': 'application/json' },
            });
        }).withRetryPolicy({
            attempts: 2,
            baseDelayMs: 0,
            jitter: false,
        });

        const payload = (await retryClient.get('/unstable')) as { attempts: number };

        assert.equal(attempts, 2);
        assert.equal(payload.attempts, 2);
    });
    it('preserves the exact server pacing hint and jitter despite a rounded Retry-After', async () => {
        let attempts = 0;
        const captured = captureRetryDelays();
        const pacingClient = new FetchClient('http://example.test', async () => {
            attempts++;
            if (attempts === 1) {
                return new Response(JSON.stringify({ error: 'rate_limited_pacing' }), {
                    status: 429,
                    headers: {
                        'content-type': 'application/json',
                        'retry-after': '1',
                        'x-ratelimit-reason': 'pacing',
                        'x-ratelimit-retry-ms': '60',
                    },
                });
            }
            return new Response(JSON.stringify({ attempts }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            });
        });

        try {
            const payload = (await pacingClient.post('/objects', {
                payload: { name: 'x' },
                pacingRetry: { maxWaitMs: 100 },
            })) as { attempts: number };
            assert.equal(attempts, 2);
            assert.equal(payload.attempts, 2);
            assert.deepEqual(captured.delays, [60]);
        } finally {
            captured.restore();
        }
    });

    it('falls back to standard retry timing when the pacing millisecond hint is missing or invalid', async () => {
        for (const hint of [undefined, '', ' ', '-1', 'invalid', 'Infinity']) {
            const captured = captureRetryDelays();
            try {
                let attempts = 0;
                const pacingClient = new FetchClient('http://example.test', async () => {
                    attempts++;
                    const headers = new Headers({
                        'content-type': 'application/json',
                        'retry-after': '1',
                        'x-ratelimit-reason': 'pacing',
                    });
                    if (hint !== undefined) headers.set('x-ratelimit-retry-ms', hint);
                    return new Response('{}', { status: attempts === 1 ? 429 : 200, headers });
                });
                await pacingClient.get('/objects');
                assert.equal(attempts, 2);
                assert.deepEqual(captured.delays, [1000]);
            } finally {
                captured.restore();
            }
        }
    });

    it('reports the canonical pacing delay consistently when automatic pacing is disabled', async () => {
        for (const hint of [0, 60, 999]) {
            const pacingClient = new FetchClient(
                'http://example.test',
                async () =>
                    new Response('{}', {
                        status: 429,
                        headers: {
                            'content-type': 'application/json',
                            'retry-after': '1',
                            'x-ratelimit-reason': 'pacing',
                            'x-ratelimit-retry-ms': String(hint),
                        },
                    }),
            );
            await assert.rejects(pacingClient.get('/objects', { pacingRetry: false }), (error: unknown) => {
                assert.equal((error as RequestError).rateLimit?.retryAfterMs, hint);
                assert.equal((error as RequestError).retryAfterMs, hint);
                return true;
            });
        }
    });
    it('never auto-retries quota 429s and respects the pacing budget and maxWaitMs', async () => {
        let attempts = 0;
        const quotaClient = new FetchClient('http://example.test', async () => {
            attempts++;
            return new Response(JSON.stringify({ error: 'quota_exceeded' }), {
                status: 429,
                headers: {
                    'content-type': 'application/json',
                    'retry-after': '3600',
                    'x-ratelimit-reason': 'quota',
                    'x-ratelimit-resource': 'content_read',
                    'x-ratelimit-window': 'quota',
                },
            });
        });
        let error: unknown;
        try {
            await quotaClient.get('/objects');
        } catch (err: unknown) {
            error = err;
        }
        assert.equal(attempts, 1);
        assert.equal((error as { status?: number }).status, 429);
        assert.deepEqual((error as { rateLimit?: unknown }).rateLimit, {
            reason: 'quota',
            retryAfterMs: 3_600_000,
            resource: 'content_read',
            window: 'quota',
        });

        // A pacing hint above maxWaitMs surfaces the 429 instead of waiting.
        let slowAttempts = 0;
        const slowClient = new FetchClient('http://example.test', async () => {
            slowAttempts++;
            return new Response(JSON.stringify({ error: 'rate_limited_pacing' }), {
                status: 429,
                headers: {
                    'content-type': 'application/json',
                    'x-ratelimit-reason': 'pacing',
                    'x-ratelimit-retry-ms': '60000',
                },
            });
        });
        let slowError: unknown;
        try {
            await slowClient.get('/objects');
        } catch (err: unknown) {
            slowError = err;
        }
        assert.equal(slowAttempts, 1);
        assert.equal((slowError as { status?: number }).status, 429);
        assert.deepEqual((slowError as { rateLimit?: unknown }).rateLimit, {
            reason: 'pacing',
            retryAfterMs: 60_000,
            resource: undefined,
            window: undefined,
        });

        // Persistent pacing exhausts its independent budget (default 2 retries = 3 attempts max).
        let stubbornAttempts = 0;
        const stubbornClient = new FetchClient('http://example.test', async () => {
            stubbornAttempts++;
            return new Response(JSON.stringify({ error: 'rate_limited_pacing' }), {
                status: 429,
                headers: {
                    'content-type': 'application/json',
                    'x-ratelimit-reason': 'pacing',
                    'x-ratelimit-retry-ms': '10',
                },
            });
        });
        let stubbornError: unknown;
        try {
            await stubbornClient.get('/objects');
        } catch (err: unknown) {
            stubbornError = err;
        }
        assert.equal(stubbornAttempts, 3);
        assert.equal((stubbornError as { status?: number }).status, 429);
    });
    it('falls back to Retry-After when a pacing 429 has no x-ratelimit-retry-ms', async () => {
        let attempts = 0;
        const startedAt = Date.now();
        const fallbackClient = new FetchClient('http://example.test', async () => {
            attempts++;
            if (attempts === 1) {
                return new Response(JSON.stringify({ error: 'rate_limited_pacing' }), {
                    status: 429,
                    headers: {
                        'content-type': 'application/json',
                        'retry-after': '1',
                        'x-ratelimit-reason': 'pacing',
                        // no x-ratelimit-retry-ms: Number(null) must NOT become a 0ms retry
                    },
                });
            }
            return new Response(JSON.stringify({ attempts }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            });
        });

        const payload = (await fallbackClient.get('/objects')) as { attempts: number };

        assert.equal(attempts, 2);
        assert.equal(payload.attempts, 2);
        // Honored the 1s Retry-After instead of retrying immediately.
        assert.ok(Date.now() - startedAt >= 950);
    });
    it('pacing can be disabled per client', async () => {
        let attempts = 0;
        const offClient = new FetchClient('http://example.test', async () => {
            attempts++;
            return new Response(JSON.stringify({ error: 'rate_limited_pacing' }), {
                status: 429,
                headers: {
                    'content-type': 'application/json',
                    'x-ratelimit-reason': 'pacing',
                    'x-ratelimit-retry-ms': '10',
                },
            });
        }).withPacingRetry(false);
        let error: unknown;
        try {
            await offClient.get('/objects');
        } catch (err: unknown) {
            error = err;
        }
        assert.equal(attempts, 1);
        assert.equal((error as { status?: number }).status, 429);
    });
    it('does not retry POST unless the request opts in', async () => {
        let attempts = 0;
        const retryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            return new Response(JSON.stringify({ message: 'unavailable' }), {
                status: 503,
                headers: { 'content-type': 'application/json' },
            });
        }).withRetryPolicy({
            attempts: 2,
            baseDelayMs: 0,
            jitter: false,
        });

        let error: unknown;
        try {
            await retryClient.post('/unstable', { payload: { value: true } });
        } catch (err: unknown) {
            error = err;
        }

        assert.equal(attempts, 1);
        assert.equal((error as { status?: number }).status, 503);
    });
    it('retries POST when the request policy explicitly allows it', async () => {
        let attempts = 0;
        const retryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            return new Response(JSON.stringify({ attempts }), {
                status: attempts === 1 ? 503 : 200,
                headers: { 'content-type': 'application/json' },
            });
        }).withRetryPolicy({
            attempts: 2,
            baseDelayMs: 0,
            jitter: false,
        });

        const payload = (await retryClient.post('/unstable', {
            payload: { value: true },
            retryPolicy: { methods: ['POST'] },
        })) as { attempts: number };

        assert.equal(attempts, 2);
        assert.equal(payload.attempts, 2);
    });
    it('retries non-JSON 5xx (edge/LB error) even when the status is not in the policy', async () => {
        // e.g. Cloud Run "no available instance" returns a 500 HTML page, not a JSON app error.
        let attempts = 0;
        const retryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            if (attempts === 1) {
                return new Response('<html><body>500 Server Error</body></html>', {
                    status: 500,
                    headers: { 'content-type': 'text/html' },
                });
            }
            return new Response(JSON.stringify({ attempts }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            });
        }).withRetryPolicy({ attempts: 2, baseDelayMs: 0, jitter: false });

        const payload = (await retryClient.get('/unstable')) as { attempts: number };

        assert.equal(attempts, 2);
        assert.equal(payload.attempts, 2);
    });
    it('does not retry a JSON 500 (genuine application error)', async () => {
        let attempts = 0;
        const retryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            return new Response(JSON.stringify({ error: 'boom' }), {
                status: 500,
                headers: { 'content-type': 'application/json' },
            });
        }).withRetryPolicy({ attempts: 3, baseDelayMs: 0, jitter: false });

        let error: unknown;
        try {
            await retryClient.get('/app-error');
        } catch (err: unknown) {
            error = err;
        }

        assert.equal(attempts, 1);
        assert.equal((error as { status?: number }).status, 500);
    });
    it('honors retryNonJsonServerErrors:false to opt out of non-JSON 5xx retries', async () => {
        let attempts = 0;
        const retryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            return new Response('<html><body>500 Server Error</body></html>', {
                status: 500,
                headers: { 'content-type': 'text/html' },
            });
        }).withRetryPolicy({ attempts: 3, baseDelayMs: 0, jitter: false, retryNonJsonServerErrors: false });

        let error: unknown;
        try {
            await retryClient.get('/unstable');
        } catch (err: unknown) {
            error = err;
        }

        assert.equal(attempts, 1);
        assert.equal((error as { status?: number }).status, 500);
    });
    it('retries opted-in connection errors', async () => {
        let attempts = 0;
        const retryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            if (attempts === 1) {
                throw new TypeError('connection reset');
            }
            return new Response(JSON.stringify({ attempts }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            });
        }).withRetryPolicy({
            attempts: 2,
            baseDelayMs: 0,
            jitter: false,
        });

        const payload = (await retryClient.get('/unstable')) as { attempts: number };

        assert.equal(attempts, 2);
        assert.equal(payload.attempts, 2);
    });

    it('does not report a caller abort as a connection failure', async () => {
        const errors: unknown[][] = [];
        const original = console.error;
        console.error = (...args: unknown[]) => {
            errors.push(args);
        };

        try {
            const abortClient = new FetchClient('http://example.test', async () => {
                throw new DOMException('signal is aborted without reason', 'AbortError');
            });

            await assert.rejects(abortClient.get('/cancelled'));
            assert.deepEqual(errors, [], 'an aborted request must not log to console.error');
        } finally {
            console.error = original;
        }
    });
    it('does not report or retry a caller abort whose signal reason is not an AbortError', async () => {
        // A signal aborted with a custom reason makes fetch reject with that reason rather than with an
        // `AbortError`.
        class CancellationError extends Error {
            override name = 'CancellationError';
        }
        const errors: unknown[][] = [];
        const original = console.error;
        console.error = (...args: unknown[]) => {
            errors.push(args);
        };

        try {
            let attempts = 0;
            const controller = new AbortController();
            const cancelledClient = new FetchClient('http://example.test', async () => {
                attempts++;
                controller.abort(new CancellationError('cancelled'));
                throw controller.signal.reason;
            }).withRetryPolicy({ attempts: 3, baseDelayMs: 0, jitter: false });

            await assert.rejects(cancelledClient.get('/cancelled', { signal: controller.signal }));
            assert.equal(attempts, 1);
            assert.deepEqual(errors, [], 'a cancelled request must not log to console.error');
        } finally {
            console.error = original;
        }
    });
    it('still reports a genuine connection failure', async () => {
        const errors: unknown[][] = [];
        const original = console.error;
        console.error = (...args: unknown[]) => {
            errors.push(args);
        };

        try {
            const brokenClient = new FetchClient('http://example.test', async () => {
                throw new TypeError('connection reset');
            });

            await assert.rejects(brokenClient.get('/unreachable'));
            assert.equal(errors.length, 1, 'a connection failure must still be reported');
        } finally {
            console.error = original;
        }
    });
    it('rejects a successful response whose body cannot be read instead of returning an error payload', async () => {
        const original = console.error;
        console.error = () => {};

        try {
            const brokenBodyClient = new FetchClient('http://example.test', async () => {
                const body = new ReadableStream({
                    start(controller) {
                        controller.error(new TypeError('network error'));
                    },
                });
                return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
            });

            await assert.rejects(brokenBodyClient.get('/list'), (err: unknown) => {
                if (!(err instanceof RequestError)) return false;
                assert.equal(err.status, 0);
                assert.match(err.message, /Unable to load response content: network error/);
                return true;
            });
        } finally {
            console.error = original;
        }
    });
    it('rejects a successful response whose body is not JSON instead of returning an error payload', async () => {
        const html = '<html><body>App shell</body></html>';
        let attempts = 0;
        const htmlClient = new FetchClient('http://example.test', async () => {
            attempts++;
            return new Response(html, { status: 200, statusText: 'OK', headers: { 'content-type': 'text/html' } });
        }).withRetryPolicy({ attempts: 3, baseDelayMs: 0, jitter: false, retryOnConnectionError: true });

        await assert.rejects(htmlClient.get('/x'), (err: unknown) => {
            if (!(err instanceof ResponseReadError)) return false;
            assert.equal(err.status, 0);
            assert.equal(err.responseStatus, 200);
            assert.equal(
                err.original_message,
                'Failed to read response body (HTTP 200): response is not JSON (text/html)',
            );
            assert.equal((err.payload as { text?: string }).text, html);
            return true;
        });
        // It is a ConnectionError, but the request was answered: it must not be replayed like a failed connection.
        assert.equal(attempts, 1, 'a non-JSON success body must not be retried');
    });
    it('still resolves an empty successful body to undefined', async () => {
        const emptyClient = new FetchClient('http://example.test', async (req) =>
            new URL(req.url).pathname === '/no-content'
                ? new Response(null, { status: 204 })
                : new Response('', { status: 200 }),
        );

        assert.equal(await emptyClient.get('/no-content'), undefined);
        assert.equal(await emptyClient.get('/empty'), undefined);
    });
    it('leaves a non-JSON successful body to a custom reader', async () => {
        const textClient = new FetchClient('http://example.test', async () => {
            return new Response('plain text', { status: 200, headers: { 'content-type': 'text/plain' } });
        });

        assert.equal(await textClient.get('/x', { reader: (res) => res.text() }), 'plain text');
    });
    it('does not spend retry attempts on an aborted request', async () => {
        let attempts = 0;
        const abortRetryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            throw new DOMException('signal is aborted without reason', 'AbortError');
        }).withRetryPolicy({
            attempts: 3,
            baseDelayMs: 0,
            jitter: false,
        });

        await assert.rejects(abortRetryClient.get('/cancelled'));
        assert.equal(attempts, 1);
    });
    it('still retries a timeout, which is transient and gets a fresh deadline per attempt', async () => {
        // A timeout is NOT a caller abort. `createRequestInit()` mints a new timeout signal per
        // attempt, so retrying one is meaningful — treating it as terminal made a slow environment
        // fail on the first timeout instead of recovering.
        let attempts = 0;
        const timeoutClient = new FetchClient('http://example.test', async () => {
            attempts++;
            if (attempts === 1) {
                throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
            }
            return new Response(JSON.stringify({ attempts }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            });
        }).withRetryPolicy({ attempts: 2, baseDelayMs: 0, jitter: false });

        const payload = (await timeoutClient.get('/slow')) as { attempts: number };

        assert.equal(attempts, 2);
        assert.equal(payload.attempts, 2);
    });
});

describe('caller abort during a retry wait', () => {
    // Every wait below is far longer than the test allows, so a wait that ignores the caller's signal
    // shows up as a slow rejection (and a mocha timeout), not as a pass.
    const LONG_WAIT_MS = 10_000;
    const ABORT_AFTER_MS = 20;
    const PROMPT_MS = 1_000;

    class CancellationError extends Error {
        override name = 'CancellationError';
    }

    async function expectPromptAbort(
        request: (signal: AbortSignal) => Promise<unknown>,
        reason?: Error,
    ): Promise<ConnectionError> {
        const errors: unknown[][] = [];
        const original = console.error;
        console.error = (...args: unknown[]) => {
            errors.push(args);
        };
        // Track the long wait's timer, so the test can tell whether the abort cleared it.
        const longTimers: unknown[] = [];
        const setTimer = globalThis.setTimeout;
        const timerSpy = mock.method(globalThis, 'setTimeout', (callback: () => void, delay?: number) => {
            const handle = setTimer(callback, delay);
            if (delay === LONG_WAIT_MS) longTimers.push(handle);
            return handle;
        });
        const clearSpy = mock.method(globalThis, 'clearTimeout');
        try {
            const controller = new AbortController();
            const started = Date.now();
            const pending = request(controller.signal);
            setTimeout(() => controller.abort(reason), ABORT_AFTER_MS);
            let caught: unknown;
            await assert.rejects(pending, (err: unknown) => {
                caught = err;
                return true;
            });
            const elapsed = Date.now() - started;
            assert.ok(elapsed < PROMPT_MS, `the abort took ${elapsed} ms to reject the request`);
            assert.ok(caught instanceof ConnectionError, 'an aborted wait rejects with a ConnectionError');
            assert.deepEqual(errors, [], 'a caller abort must not log to console.error');
            assert.equal(longTimers.length, 1, 'the request waited once');
            const cleared = clearSpy.mock.calls.map((call) => call.arguments[0]);
            assert.ok(cleared.includes(longTimers[0] as never), 'the aborted wait clears its timer');
            return caught;
        } finally {
            console.error = original;
            timerSpy.mock.restore();
            clearSpy.mock.restore();
        }
    }

    function pacing429(): Response {
        return new Response(JSON.stringify({ error: 'rate_limited_pacing' }), {
            status: 429,
            headers: {
                'content-type': 'application/json',
                'x-ratelimit-reason': 'pacing',
                'x-ratelimit-retry-ms': String(LONG_WAIT_MS),
            },
        });
    }

    it('ends a pacing-429 wait as soon as the caller aborts', async () => {
        let attempts = 0;
        const pacingClient = new FetchClient('http://example.test', async () => {
            attempts++;
            return pacing429();
        });

        const error = await expectPromptAbort((signal) =>
            pacingClient.get('/objects', { signal, pacingRetry: { maxWaitMs: LONG_WAIT_MS * 2 } }),
        );

        assert.equal(attempts, 1, 'no request is sent after the abort');
        assert.equal((error.payload as Error).name, 'AbortError');
    });

    it('ends a retry-policy backoff after a retryable status as soon as the caller aborts', async () => {
        let attempts = 0;
        const retryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            return new Response(JSON.stringify({ error: 'unavailable' }), {
                status: 503,
                headers: { 'content-type': 'application/json' },
            });
        }).withRetryPolicy({ attempts: 3, baseDelayMs: LONG_WAIT_MS, maxDelayMs: LONG_WAIT_MS, jitter: false });

        const reason = new CancellationError('cancelled');
        const error = await expectPromptAbort((signal) => retryClient.get('/objects', { signal }), reason);

        assert.equal(attempts, 1, 'no request is sent after the abort');
        assert.equal(error.payload, reason, 'the error carries the signal reason, as an aborted fetch does');
    });

    it('ends a retry-policy backoff after a connection error as soon as the caller aborts', async () => {
        let attempts = 0;
        const retryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            throw new TypeError('connection reset');
        }).withRetryPolicy({ attempts: 3, baseDelayMs: LONG_WAIT_MS, maxDelayMs: LONG_WAIT_MS, jitter: false });
        // The first failure is genuine and reported; only the abort that follows must stay silent.
        retryClient.handleConnectionError = () => {};

        await expectPromptAbort((signal) => retryClient.get('/objects', { signal }));

        assert.equal(attempts, 1, 'no request is sent after the abort');
    });

    it('does not wait at all when the signal is already aborted after a retryable response', async () => {
        const controller = new AbortController();
        let attempts = 0;
        const pacingClient = new FetchClient('http://example.test', async () => {
            attempts++;
            controller.abort();
            return pacing429();
        });

        const started = Date.now();
        await assert.rejects(
            pacingClient.get('/objects', { signal: controller.signal, pacingRetry: { maxWaitMs: LONG_WAIT_MS * 2 } }),
            ConnectionError,
        );
        assert.ok(Date.now() - started < PROMPT_MS);
        assert.equal(attempts, 1);
    });

    it('still retries a timeout while the caller signal stays live', async () => {
        const controller = new AbortController();
        let attempts = 0;
        const retryClient = new FetchClient('http://example.test', async () => {
            attempts++;
            if (attempts === 1) {
                throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
            }
            return new Response(JSON.stringify({ attempts }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            });
        }).withRetryPolicy({ attempts: 2, baseDelayMs: 1, jitter: false });

        const payload = (await retryClient.get('/slow', { signal: controller.signal })) as { attempts: number };

        assert.equal(payload.attempts, 2);
    });
});

describe('generateIdempotencyKey', () => {
    it('generates RFC 4122 version 4 keys', () => {
        const key = generateIdempotencyKey();
        assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        assert.notEqual(generateIdempotencyKey(), key);
    });
});

describe('401 renewal', () => {
    function json(status: number, body: unknown) {
        return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    }
    function renewingClient(responses: Response[]) {
        const seen: (string | null)[] = [];
        let token = 'expired';
        const renewal = mock.fn(async () => {
            token = 'fresh';
            return true;
        });
        const renewing = new FetchClient('http://example.test', async (req: Request) => {
            seen.push(req.headers.get('authorization'));
            const next = responses.shift();
            if (!next) throw new Error('No response left');
            return next;
        })
            .withAuthCallback(async () => `Bearer ${token}`)
            .withUnauthorizedHandler(renewal);
        return { client: renewing, seen, renewal };
    }
    const isUnauthorized = (error: unknown) => (error as ServerError).status === 401;

    it('renews the credential once and replays the request with the new header', async () => {
        const { client: renewing, seen, renewal } = renewingClient([json(401, {}), json(200, { ok: true })]);
        assert.deepEqual(await renewing.post('/items', { payload: { a: 1 } }), { ok: true });
        assert.equal(renewal.mock.callCount(), 1);
        assert.deepEqual(seen, ['Bearer expired', 'Bearer fresh']);
    });

    it('returns the second 401 instead of renewing again', async () => {
        const { client: renewing, renewal } = renewingClient([json(401, {}), json(401, { message: 'refused' })]);
        await assert.rejects(renewing.get('/items'), isUnauthorized);
        assert.equal(renewal.mock.callCount(), 1);
    });

    it('does not replay a request whose authorization header the caller set itself', async () => {
        const { client: renewing, renewal } = renewingClient([json(401, {})]);
        await assert.rejects(renewing.get('/items', { headers: { authorization: 'Bearer caller' } }), isUnauthorized);
        assert.equal(renewal.mock.callCount(), 0);
    });

    it('returns the 401 when the renewal fails', async () => {
        const failing = new FetchClient('http://example.test', async () => json(401, {}))
            .withAuthCallback(async () => 'Bearer expired')
            .withUnauthorizedHandler(async () => {
                throw new Error('identity provider session ended');
            });
        await assert.rejects(failing.get('/items'), isUnauthorized);
    });

    it('does not replay as another sign-in that took over while the 401 was pending', async () => {
        const seen: (string | null)[] = [];
        let finishFirst!: (response: Response) => void;
        const switching = new FetchClient('http://example.test', (req: Request) => {
            seen.push(req.headers.get('authorization'));
            return new Promise<Response>((resolve) => {
                finishFirst = resolve;
            });
        });
        const secondRenewal = mock.fn(async () => true);
        switching.withAuthCallback(async () => 'Bearer first-user').withUnauthorizedHandler(async () => true);
        const pending = switching.post('/items', { payload: { a: 1 } });
        await new Promise((resolve) => setTimeout(resolve, 0));
        // The first user signs out and another signs in before the server answers.
        switching.withAuthCallback(async () => 'Bearer second-user').withUnauthorizedHandler(secondRenewal);
        finishFirst(json(401, {}));
        await assert.rejects(pending, isUnauthorized);
        assert.equal(secondRenewal.mock.callCount(), 0);
        assert.deepEqual(seen, ['Bearer first-user']);
    });

    it('does not replay when the sign-in changes during the renewal', async () => {
        const seen: (string | null)[] = [];
        const switching = new FetchClient('http://example.test', async (req: Request) => {
            seen.push(req.headers.get('authorization'));
            return json(401, {});
        });
        switching
            .withAuthCallback(async () => 'Bearer first-user')
            .withUnauthorizedHandler(async () => {
                switching.withAuthCallback(async () => 'Bearer second-user').withUnauthorizedHandler(async () => true);
                return true;
            });
        await assert.rejects(switching.post('/items', { payload: { a: 1 } }), isUnauthorized);
        assert.deepEqual(seen, ['Bearer first-user']);
    });

    it('does not retry as another sign-in, and says why', async () => {
        const seen: (string | null)[] = [];
        let switched = false;
        const switching = new FetchClient('http://example.test', async (req: Request) => {
            seen.push(req.headers.get('authorization'));
            if (!switched) {
                switched = true;
                switching.withAuthCallback(async () => 'Bearer second-user');
            }
            return json(503, {});
        })
            .withAuthCallback(async () => 'Bearer first-user')
            .withRetryPolicy({ attempts: 2, baseDelayMs: 0, maxDelayMs: 1 });
        await assert.rejects(switching.get('/items'), AuthorizationChangedError);
        assert.deepEqual(seen, ['Bearer first-user']);
    });

    it('retries with the same sign-in as before', async () => {
        const seen: (string | null)[] = [];
        const responses = [json(503, {}), json(200, { ok: true })];
        const retrying = new FetchClient('http://example.test', async (req: Request) => {
            seen.push(req.headers.get('authorization'));
            return responses.shift() ?? json(500, {});
        })
            .withAuthCallback(async () => 'Bearer same-user')
            .withRetryPolicy({ attempts: 2, baseDelayMs: 0, maxDelayMs: 1 });
        assert.deepEqual(await retrying.get('/items'), { ok: true });
        assert.deepEqual(seen, ['Bearer same-user', 'Bearer same-user']);
    });

    it('leaves a 401 alone without a handler', async () => {
        const plain = new FetchClient('http://example.test', async () => json(401, {})).withAuthCallback(
            async () => 'Bearer expired',
        );
        await assert.rejects(plain.get('/items'), isUnauthorized);
    });

    it('lets a client-specific recovery handle the 401 it recognizes, and renews only the others', async () => {
        const {
            client: renewing,
            seen,
            renewal,
        } = renewingClient([json(401, { errorCode: 'recognized' }), json(401, {}), json(200, { ok: true })]);
        const recognized = mock.fn(async (_req: Request, res: Response) => {
            const body = (await res.clone().json()) as { errorCode?: string };
            return body.errorCode === 'recognized' ? {} : undefined;
        });
        renewing.recoverResponse = recognized;
        assert.deepEqual(await renewing.post('/items', { payload: { a: 1 } }), { ok: true });
        assert.equal(recognized.mock.callCount(), 2);
        assert.equal(renewal.mock.callCount(), 1);
        assert.deepEqual(seen, ['Bearer expired', 'Bearer expired', 'Bearer fresh']);
    });

    it('does not renew when a recognized refusal must surface', async () => {
        const { client: renewing, renewal } = renewingClient([json(401, {})]);
        renewing.recoverResponse = async () => false;
        await assert.rejects(renewing.get('/items'), isUnauthorized);
        assert.equal(renewal.mock.callCount(), 0);
    });

    it('does not renew a request that disables recovery', async () => {
        const { client: renewing, renewal } = renewingClient([json(401, {})]);
        await assert.rejects(renewing.get('/items', { recoverResponse: false }), isUnauthorized);
        assert.equal(renewal.mock.callCount(), 0);
    });
});
