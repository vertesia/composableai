import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { LazyBody } from '@koa-stack/body';
import Koa from 'koa';
import request from 'supertest';
import { describe, expect, test } from 'vitest';

function createApp(json?: (raw: string) => unknown) {
    const app = new Koa();
    LazyBody.install(app, json ? { json } : {});
    app.use(async (ctx) => {
        const payload = await ctx.payload;
        ctx.body = { data: payload.json };
    });
    return app.callback();
}

describe('Malformed request bodies', () => {
    test('a well-formed JSON body parses', async () => {
        const res = await request(createApp()).post('/').set('Content-Type', 'application/json').send('{"a":1}');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ data: { a: 1 } });
    });

    test('malformed JSON answers 400 with the parser reason', async () => {
        const res = await request(createApp()).post('/').set('Content-Type', 'application/json').send('{\n  a: 1\n}');
        expect(res.status).toBe(400);
        expect(res.text).toMatch(/^Invalid JSON request body: /);
    });

    test('a custom parser error without a status answers 400', async () => {
        const app = createApp(() => {
            throw new Error('unsupported shape');
        });
        const res = await request(app).post('/').set('Content-Type', 'application/json').send('{"a":1}');
        expect(res.status).toBe(400);
        expect(res.text).toBe('Invalid JSON request body: unsupported shape');
    });

    test('a custom parser error keeps its HTTP status', async () => {
        const app = createApp(() => {
            throw Object.assign(new Error('Too deeply nested'), { status: 422, expose: true });
        });
        const res = await request(app).post('/').set('Content-Type', 'application/json').send('{"a":1}');
        expect(res.status).toBe(422);
        expect(res.text).toBe('Too deeply nested');
    });

    test('a multipart body without a boundary answers 400', async () => {
        const res = await request(createApp()).post('/').set('Content-Type', 'multipart/form-data').send('a=1');
        expect(res.status).toBe(400);
        expect(res.text).toBe('bad content-type header, no multipart boundary');
    });

    test('does not reuse Content-Length for a later compressed request', async () => {
        const koa = new Koa();
        LazyBody.install(koa);
        koa.use(async (ctx) => {
            ctx.body = (await ctx.payload).text;
        });
        const app = koa.callback();
        await request(app).post('/').set('Content-Type', 'text/plain').send('short').expect(200);

        const text = 'a different uncompressed length';
        const res = await request(app)
            .post('/')
            .set('Content-Type', 'application/octet-stream')
            .set('Content-Encoding', 'gzip')
            .send(gzipSync(text))
            .expect(200);

        expect(res.text).toBe(text);
    });
});

describe('Requests the client closed before the body was read', () => {
    /** Koa app that waits for `ready` before reading the body, and records the status it ends with. */
    function createRecordingApp(ready: (ctx: Koa.Context) => Promise<void>) {
        const koa = new Koa();
        LazyBody.install(koa);
        const statuses: number[] = [];
        let settled: () => void = () => undefined;
        const done = new Promise<void>((resolve) => {
            settled = resolve;
        });
        koa.use(async (ctx, next) => {
            try {
                await next();
                statuses.push(ctx.status);
            } catch (err: unknown) {
                statuses.push((err as { status?: number }).status ?? 500);
                throw err;
            } finally {
                settled();
            }
        });
        koa.use(async (ctx) => {
            await ready(ctx);
            ctx.body = { data: (await ctx.payload).json };
        });
        koa.silent = true;
        return { callback: koa.callback(), statuses, done };
    }

    function waitForAbort(ctx: Koa.Context) {
        return new Promise<void>((resolve) => {
            const req = ctx.req as { aborted?: boolean } & typeof ctx.req;
            if (req.aborted) return resolve();
            req.once('aborted', () => resolve());
        });
    }

    const JSON_POST = {
        ':method': 'POST',
        ':path': '/',
        'content-type': 'application/json',
        'content-length': '7',
    };

    async function listen(server: http2.Http2Server) {
        await new Promise<void>((resolve) => server.listen(0, resolve));
        return `http://localhost:${(server.address() as AddressInfo).port}`;
    }

    test('an HTTP/2 stream reset by the client answers 499', async () => {
        const app = createRecordingApp(waitForAbort);
        const server = http2.createServer(app.callback);
        const client = http2.connect(await listen(server));
        try {
            const stream = client.request(JSON_POST);
            stream.on('error', () => undefined);
            stream.end('{"a":1}');
            setTimeout(() => stream.close(http2.constants.NGHTTP2_CANCEL), 50);
            await app.done;
            expect(app.statuses).toEqual([499]);
        } finally {
            client.close();
            server.close();
        }
    });

    test('an HTTP/2 request the client completes is read', async () => {
        const app = createRecordingApp(async () => undefined);
        const server = http2.createServer(app.callback);
        const client = http2.connect(await listen(server));
        try {
            const stream = client.request(JSON_POST);
            stream.setEncoding('utf8');
            let body = '';
            stream.on('data', (chunk: string) => {
                body += chunk;
            });
            const ended = new Promise<void>((resolve) => stream.on('end', () => resolve()));
            stream.end('{"a":1}');
            await ended;
            expect(JSON.parse(body)).toEqual({ data: { a: 1 } });
            expect(app.statuses).toEqual([200]);
        } finally {
            client.close();
            server.close();
        }
    });

    test('an HTTP/1.1 request destroyed before the body was read answers 499', async () => {
        const app = createRecordingApp(async (ctx) => {
            ctx.req.destroy();
        });
        await request(app.callback)
            .post('/')
            .set('Content-Type', 'application/json')
            .send('{"a":1}')
            .catch(() => undefined);
        await app.done;
        expect(app.statuses).toEqual([499]);
    });

    test('an HTTP/2 body over the size limit keeps its 413 when the client also reset the stream', async () => {
        const app = createRecordingApp(async (ctx) => {
            ctx.requestBodyLimit = 2;
            await waitForAbort(ctx);
        });
        const server = http2.createServer(app.callback);
        const client = http2.connect(await listen(server));
        try {
            const stream = client.request(JSON_POST);
            stream.on('error', () => undefined);
            stream.end('{"a":1}');
            setTimeout(() => stream.close(http2.constants.NGHTTP2_CANCEL), 50);
            await app.done;
            expect(app.statuses).toEqual([413]);
        } finally {
            client.close();
            server.close();
        }
    });
});
