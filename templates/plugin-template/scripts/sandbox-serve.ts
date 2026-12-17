/**
 * Runs the sandbox bundle (`lib/server-sandbox.js`) the way Vertesia hosts a `service` version, so code that only
 * works on Node fails here instead of after publishing.
 *
 *   node scripts/sandbox-serve.ts            serve on http://localhost:8788 (PORT to change it)
 *   node scripts/sandbox-serve.ts --check    load the bundle, fetch its package descriptor, exit 0 or 1
 *
 * Like the hosted runtime, every request runs in a fresh workerd process: nothing kept in memory survives to the
 * next request. The process gets the hosted compatibility flags, the WebAssembly modules and Node.js compatibility
 * declared in `lib/server-sandbox.json`, a deadline, a memory threshold, and an outbound proxy that refuses private
 * addresses, runs at most two calls at once and caps their number and size. Platform calls (`context.getClient()`) go to
 * Vertesia with `VERTESIA_TOKEN`, as the hosted runtime forwards the caller's credential.
 *
 * It is a development harness, not a security boundary, and the hosted limits can differ per deployment.
 */
import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { BlockList, connect, isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The hosted runtime's documented behaviour: this compatibility date, Node.js compatibility only when the descriptor
// asks for it (it is on by default from this date), and an empty `process.env` either way. Update these with the
// template when Vertesia publishes a newer runtime.
const COMPATIBILITY_DATE = '2026-10-02';
const NO_NODE_FLAGS = ['no_nodejs_compat', 'no_nodejs_compat_v2'];
const NODE_FLAGS = ['nodejs_compat_do_not_populate_process_env'];
// Request headers the hosted runtime documents as never reaching the app: the caller's credentials, and
// connection and routing headers.
const WITHHELD_HEADERS = new Set([
    'authorization',
    'cookie',
    'host',
    'connection',
    'content-length',
    'transfer-encoding',
]);
const WITHHELD_HEADER_PREFIXES = ['proxy-', 'x-forwarded-', 'x-vertesia-'];
const LIMITS = {
    timeoutMs: Number(process.env.SANDBOX_TIMEOUT_MS || 240_000),
    // Mirror an operator-confirmed hosted allowance; this local override never changes the deployment.
    maxBundleBytes: Number(process.env.APP_RUNTIME_MAX_BUNDLE_BYTES ?? 8 * 1024 * 1024),
    maxRssBytes: 512 * 1024 * 1024,
    // The hosted runtime's limit on the request an app receives and the response it returns.
    maxBodyBytes: Number(process.env.APP_RUNTIME_MAX_BODY_BYTES ?? 8 * 1024 * 1024),
    maxHostCalls: 1024,
    maxConcurrentHostCalls: 2,
    maxHostBodyBytes: 16 * 1024 * 1024,
    maxScratchBytes: 128 * 1024 * 1024,
    maxScratchEntries: 1024,
};
if (
    !Number.isSafeInteger(LIMITS.maxBundleBytes) ||
    LIMITS.maxBundleBytes < 4 * 1024 * 1024 ||
    LIMITS.maxBundleBytes > 32 * 1024 * 1024
)
    throw new Error('APP_RUNTIME_MAX_BUNDLE_BYTES must be an integer between 4194304 and 33554432 (4–32 MiB)');
if (!Number.isSafeInteger(LIMITS.maxBodyBytes) || LIMITS.maxBodyBytes <= 0 || LIMITS.maxBodyBytes > 256 * 1024 * 1024)
    throw new Error('APP_RUNTIME_MAX_BODY_BYTES must be a positive integer no greater than 268435456');
const DESCRIPTOR_FIELDS = new Set(['descriptor_version', 'nodejs_compat', 'wasm_modules']);
// The hosted rules: a file name of at most 79 characters, so the path fits a 100-byte tar header.
const MODULE_PATTERN = /^sandbox-modules\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,73}\.wasm$/;

const workerd = createRequire(import.meta.url)('workerd') as { default: string; version: string };

interface Bundle {
    source: string;
    nodejsCompat: boolean;
    wasmModules: { name: string; bytes: Buffer }[];
}

async function loadBundle(): Promise<Bundle> {
    const source = await readFile('lib/server-sandbox.js', 'utf8').catch(() => {
        throw new Error('lib/server-sandbox.js is missing: run the build:sandbox script first');
    });
    if (Buffer.byteLength(source) > LIMITS.maxBundleBytes)
        throw new Error(
            `lib/server-sandbox.js exceeds the configured JavaScript bundle limit (${LIMITS.maxBundleBytes} bytes)`,
        );
    const raw = await readFile('lib/server-sandbox.json', 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
    });
    if (raw === undefined) return { source, nodejsCompat: false, wasmModules: [] };
    const descriptor = JSON.parse(raw) as {
        descriptor_version?: unknown;
        nodejs_compat?: unknown;
        wasm_modules?: unknown;
    } | null;
    if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor))
        throw new Error('lib/server-sandbox.json must hold a JSON object');
    const unknown = Object.keys(descriptor).filter((key) => !DESCRIPTOR_FIELDS.has(key));
    if (descriptor.descriptor_version !== 1 || unknown.length)
        throw new Error(`Unsupported lib/server-sandbox.json: ${raw}`);
    if (descriptor.nodejs_compat !== undefined && typeof descriptor.nodejs_compat !== 'boolean')
        throw new Error('lib/server-sandbox.json: nodejs_compat must be true or false');
    // The same rules the publish check applies: a missing list is empty, anything else must be valid.
    const names = descriptor.wasm_modules === undefined ? [] : descriptor.wasm_modules;
    if (
        !Array.isArray(names) ||
        names.length > 8 ||
        new Set(names).size !== names.length ||
        names.some((name) => typeof name !== 'string' || !MODULE_PATTERN.test(name))
    )
        throw new Error('lib/server-sandbox.json lists invalid WebAssembly modules');
    const wasmModules = await Promise.all(
        names.map(async (name: string) => ({ name, bytes: await readFile(join('lib', name)) })),
    );
    if (wasmModules.reduce((total, module) => total + module.bytes.byteLength, 0) > 16 * 1024 * 1024)
        throw new Error('WebAssembly modules exceed 16 MiB');
    return { source, nodejsCompat: descriptor.nodejs_compat === true, wasmModules };
}

/** The caller claims the hosted runtime passes in; decoded, not verified, from VERTESIA_TOKEN. */
function sessionClaims(): Record<string, unknown> | null {
    const token = process.env.VERTESIA_TOKEN;
    if (!token) return null;
    const payload = token.split('.')[1];
    if (!payload) throw new Error('VERTESIA_TOKEN is not a JWT: use `vertesia auth token`');
    return JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>;
}

const privateRanges = new BlockList();
for (const [network, prefix] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.168.0.0', 16],
] as const)
    privateRanges.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
    ['::', 127],
    ['fc00::', 7],
    ['fe80::', 10],
] as const)
    privateRanges.addSubnet(network, prefix, 'ipv6');

async function assertPublic(hostname: string) {
    const host = hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
    for (const { address, family } of addresses)
        if (privateRanges.check(address, family === 6 ? 'ipv6' : 'ipv4'))
            throw new Error(`${hostname} resolves to a private address, which the hosted runtime refuses`);
}

async function readBody(stream: IncomingMessage, maxBytes: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream as AsyncIterable<Buffer>) {
        size += chunk.byteLength;
        if (size > maxBytes) throw Object.assign(new Error('Body exceeds limit'), { status: 413 });
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

interface Invocation {
    hostCalls: number;
    peakRssBytes: number;
    error?: string;
}

/** The outbound side of one invocation: scratch, platform calls and public fetch, with the hosted limits. */
function createOutboundProxy(
    session: Record<string, unknown> | null,
    invocation: Invocation,
    signal: AbortSignal,
    terminate: (reason: string) => void,
) {
    const scratch = new Map<string, { bytes: Buffer; type: string }>();
    let scratchBytes = 0;
    let inFlight = 0;
    const waiting: (() => void)[] = [];
    const acquire = async () => {
        while (inFlight >= LIMITS.maxConcurrentHostCalls) await new Promise<void>((wake) => waiting.push(wake));
        inFlight++;
    };
    const release = () => {
        inFlight--;
        waiting.shift()?.();
    };
    const endpoints = (session?.endpoints ?? {}) as { studio?: string; store?: string };
    const platform: Record<string, string | undefined> = {
        studio: process.env.VERTESIA_SERVER_URL || endpoints.studio,
        store: process.env.VERTESIA_STORE_URL || endpoints.store,
    };

    const handleScratch = async (incoming: IncomingMessage, target: URL, outgoing: ServerResponse) => {
        const key = target.pathname.slice(1).split('/').map(decodeURIComponent).join('/');
        if (incoming.method === 'GET' && key === '') {
            const entries = [...scratch].map(([name, entry]) => ({
                key: name,
                size: entry.bytes.byteLength,
                type: entry.type,
            }));
            outgoing.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ entries }));
            return;
        }
        if (!key || key.split('/').some((part) => part === '' || part === '.' || part === '..')) {
            outgoing.writeHead(400).end('Invalid scratch key');
            return;
        }
        const existing = scratch.get(key);
        if (incoming.method === 'PUT') {
            if (!existing && scratch.size >= LIMITS.maxScratchEntries) {
                outgoing.writeHead(507).end('Scratch storage entry limit exceeded');
                return;
            }
            const bytes = await readBody(incoming, LIMITS.maxScratchBytes);
            // Re-read after the body arrives: a concurrent write to the same key may have replaced it meanwhile.
            const replaced = scratch.get(key);
            if (!replaced && scratch.size >= LIMITS.maxScratchEntries) {
                outgoing.writeHead(507).end('Scratch storage entry limit exceeded');
                return;
            }
            const next = scratchBytes - (replaced?.bytes.byteLength ?? 0) + bytes.byteLength;
            if (next > LIMITS.maxScratchBytes) {
                outgoing.writeHead(507).end('Scratch storage quota exceeded');
                return;
            }
            scratchBytes = next;
            scratch.set(key, { bytes, type: incoming.headers['content-type'] ?? 'application/octet-stream' });
            outgoing.writeHead(204).end();
        } else if (!existing) {
            outgoing.writeHead(404).end();
        } else if (incoming.method === 'DELETE') {
            scratch.delete(key);
            scratchBytes -= existing.bytes.byteLength;
            outgoing.writeHead(204).end();
        } else {
            outgoing.writeHead(200, { 'content-type': existing.type }).end(existing.bytes);
        }
    };

    const forward = async (incoming: IncomingMessage, target: URL, outgoing: ServerResponse) => {
        if (++invocation.hostCalls > LIMITS.maxHostCalls) {
            // The hosted runtime ends the invocation here, rather than handing the app an error it could swallow.
            terminate('outbound call limit exceeded');
            throw new Error('Outbound call limit exceeded');
        }
        const body = await readBody(incoming, LIMITS.maxHostBodyBytes);
        const headers = new Headers();
        let url = target;
        if (target.origin === 'https://platform.invalid') {
            const service = /^\/(studio|store)\//.exec(target.pathname)?.[1];
            const base = service && platform[service];
            const token = process.env.VERTESIA_TOKEN;
            if (!base || !token)
                throw new Error(
                    'Platform calls need VERTESIA_TOKEN, VERTESIA_SERVER_URL and VERTESIA_STORE_URL (see `vertesia profiles show <name>`)',
                );
            url = new URL(target.pathname.slice(service.length + 1) + target.search, base);
            // A path such as `//other.host/x` must not move the call off the configured platform host.
            if (url.origin !== new URL(base).origin) throw new Error('Unsupported platform route');
            for (const [name, value] of Object.entries(incoming.headers))
                if (
                    typeof value === 'string' &&
                    !/^(host|connection|content-length|transfer-encoding|authorization|cookie|proxy-.*)$/i.test(name)
                )
                    headers.set(name, value);
            headers.set('authorization', `Bearer ${token}`);
            // The hosted runtime pins platform calls to the version under test; set it to test a candidate.
            if (process.env.VERTESIA_APP_VERSION)
                headers.set('x-vertesia-app-version', process.env.VERTESIA_APP_VERSION);
        } else {
            if (!['http:', 'https:'].includes(target.protocol))
                throw new Error(`Unsupported protocol ${target.protocol}`);
            await assertPublic(target.hostname);
            for (const [name, value] of Object.entries(incoming.headers))
                if (
                    typeof value === 'string' &&
                    !/^(host|connection|content-length|transfer-encoding|proxy-.*)$/i.test(name)
                )
                    headers.set(name, value);
            headers.set('accept-encoding', 'identity');
        }
        const response = await fetch(url, {
            method: incoming.method,
            headers,
            body: ['GET', 'HEAD'].includes(incoming.method ?? 'GET') ? undefined : new Uint8Array(body),
            redirect: 'manual',
            signal,
        });
        // Remote responses must not be compressed once hosted; Node's fetch would quietly decode them here.
        const encoding = response.headers.get('content-encoding');
        if (target.origin !== 'https://platform.invalid' && encoding && encoding.toLowerCase() !== 'identity') {
            await response.body?.cancel();
            throw new Error(`Outbound response is compressed (${encoding}), which the hosted runtime refuses`);
        }
        // Count while reading, so an oversized response is refused instead of buffered.
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of response.body ?? []) {
            size += chunk.byteLength;
            if (size > LIMITS.maxHostBodyBytes) {
                await response.body?.cancel();
                throw new Error('Outbound response exceeds 16 MiB');
            }
            chunks.push(chunk);
        }
        const bytes = Buffer.concat(chunks);
        const responseHeaders = Object.fromEntries(response.headers);
        delete responseHeaders['set-cookie'];
        delete responseHeaders['content-encoding'];
        delete responseHeaders['content-length'];
        outgoing.writeHead(response.status, responseHeaders).end(bytes);
    };

    // workerd proxy-style HTTP carries the absolute URL in the request line.
    return createServer({ requireHostHeader: false }, (incoming, outgoing) => {
        const target = URL.parse(incoming.url ?? '');
        const work = async () => {
            if (!target) throw new Error('Invalid outbound URL');
            if (target.hostname === 'scratch.invalid') return handleScratch(incoming, target, outgoing);
            // The hosted runtime runs at most two outbound calls of an invocation at once.
            await acquire();
            try {
                signal.throwIfAborted();
                return await forward(incoming, target, outgoing);
            } finally {
                release();
            }
        };
        work().catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            console.error(`[sandbox] outbound ${incoming.method} ${incoming.url} refused: ${message}`);
            if (!outgoing.headersSent) outgoing.writeHead(502).end('Host operation denied or failed');
        });
    });
}

function rssBytes(pid: number): Promise<number> {
    return new Promise((resolve) => {
        const ps = spawn('ps', ['-o', 'rss=', '-p', String(pid)]);
        let out = '';
        ps.stdout.on('data', (chunk: Buffer) => {
            out += chunk.toString();
        });
        ps.on('close', () => resolve(Number(out.trim()) * 1024 || 0));
        ps.on('error', () => resolve(0));
    });
}

function canConnect(socketPath: string): Promise<boolean> {
    return new Promise((resolve) => {
        const socket = connect(socketPath);
        socket.once('connect', () => {
            socket.destroy();
            resolve(true);
        });
        socket.once('error', () => resolve(false));
    });
}

/** Runs one request in a fresh workerd process and writes its response. */
async function invoke(bundle: Bundle, incoming: IncomingMessage, outgoing: ServerResponse, origin: string) {
    const started = Date.now();
    const invocation: Invocation = { hostCalls: 0, peakRssBytes: 0 };
    const directory = await mkdtemp(join(tmpdir(), 'vertesia-sandbox-'));
    // Ends every outbound call when the invocation ends, as the hosted runtime cancels host calls.
    const lifetime = new AbortController();
    const socketPath = join(directory, 'http.sock');
    let child: ReturnType<typeof spawn> | undefined;
    let monitor: NodeJS.Timeout | undefined;
    let failure: string | undefined;
    const fail = (reason: string) => {
        failure ??= reason;
        lifetime.abort();
        child?.kill('SIGKILL');
    };
    const proxy = createOutboundProxy(sessionClaims(), invocation, lifetime.signal, fail);
    // A caller that goes away cancels the request, as it does once hosted.
    outgoing.once('close', () => {
        if (!outgoing.writableFinished) fail('caller disconnected');
    });
    const deadline = setTimeout(() => fail('deadline exceeded'), LIMITS.timeoutMs);
    const call = (path: string, init: { method?: string; headers?: Record<string, string>; body?: Buffer }) =>
        new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>(
            (resolve, reject) => {
                const req = httpRequest(
                    {
                        socketPath,
                        path,
                        method: init.method ?? 'GET',
                        // Node frames a GET, DELETE or OPTIONS body only when told its length.
                        headers: {
                            ...init.headers,
                            ...(init.body?.byteLength ? { 'content-length': String(init.body.byteLength) } : {}),
                        },
                    },
                    (res) => {
                        readBody(res, LIMITS.maxBodyBytes).then(
                            (body) => resolve({ status: res.statusCode ?? 502, headers: res.headers, body }),
                            reject,
                        );
                    },
                );
                req.on('error', reject);
                req.end(init.body);
            },
        );
    try {
        const body = await readBody(incoming, LIMITS.maxBodyBytes);
        await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
        const address = proxy.address();
        if (!address || typeof address === 'string') throw new Error('Outbound proxy address unavailable');
        await writeFile(join(directory, 'app.js'), bundle.source);
        if (bundle.wasmModules.length) await mkdir(join(directory, 'sandbox-modules'));
        for (const module of bundle.wasmModules) await writeFile(join(directory, module.name), module.bytes);
        await writeFile(
            join(directory, 'worker.js'),
            // The sandbox entry of @vertesia/tools-sdk reads the caller's claims from `env.sandboxSession`.
            `import app from './app.js';
export default { fetch: (request, env, ctx) => app.fetch(request, { sandboxSession: env.session }, ctx) };`,
        );
        const wasmEntries = bundle.wasmModules.map((wasm) => {
            const name = JSON.stringify(wasm.name);
            return `, (name = ${name}, wasm = embed ${name})`;
        });
        const modules = wasmEntries.join('');
        await writeFile(
            join(directory, 'config.capnp'),
            `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
services = [
(name = "app", worker = (
  modules = [(name = "worker.js", esModule = embed "worker.js"), (name = "app.js", esModule = embed "app.js")${modules}],
  compatibilityDate = ${JSON.stringify(COMPATIBILITY_DATE)},
  compatibilityFlags = ${JSON.stringify(bundle.nodejsCompat ? NODE_FLAGS : NO_NODE_FLAGS)},
  bindings = [(name = "session", json = ${JSON.stringify(JSON.stringify(sessionClaims()))})],
  # Every fetch() of the app goes to the local proxy below, which applies the outbound rules.
  globalOutbound = "outbound")),
(name = "outbound", external = (address = "127.0.0.1:${address.port}", http = (style = proxy)))],
sockets = [(name = "app", address = ${JSON.stringify(`unix:${socketPath}`)}, http = (), service = "app")]);`,
        );
        // Unlike the hosted runtime, the app's console output is shown here.
        child = spawn(workerd.default, ['serve', 'config.capnp'], {
            cwd: directory,
            env: {},
            stdio: ['ignore', 'inherit', 'inherit'],
        });
        child.once('exit', () => fail('process exited'));
        const pid = child.pid ?? 0;
        monitor = setInterval(() => {
            void rssBytes(pid).then((rss) => {
                invocation.peakRssBytes = Math.max(invocation.peakRssBytes, rss);
                if (rss > LIMITS.maxRssBytes) fail(`memory threshold exceeded (${LIMITS.maxRssBytes / 1048576} MiB)`);
            });
        }, 50);
        // Wait until workerd listens on the app's socket.
        while (!(await canConnect(socketPath))) {
            if (failure) throw new Error(failure);
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        const headers: Record<string, string> = { host: new URL(origin).host };
        for (const [name, value] of Object.entries(incoming.headers)) {
            const lower = name.toLowerCase();
            if (typeof value !== 'string' || WITHHELD_HEADERS.has(lower)) continue;
            if (WITHHELD_HEADER_PREFIXES.some((prefix) => lower.startsWith(prefix))) continue;
            headers[name] = value;
        }
        const result = await call(incoming.url ?? '/', { method: incoming.method, headers, body });
        if (failure) throw new Error(failure);
        outgoing.writeHead(result.status, result.headers).end(result.body);
        return result.status;
    } catch (error: unknown) {
        invocation.error = failure ?? (error instanceof Error ? error.message : String(error));
        if (!outgoing.headersSent)
            outgoing.writeHead(failure === 'deadline exceeded' ? 504 : 502).end(invocation.error);
        return outgoing.statusCode;
    } finally {
        clearTimeout(deadline);
        clearInterval(monitor);
        child?.removeAllListeners('exit');
        child?.kill('SIGKILL');
        lifetime.abort();
        proxy.close();
        await rm(directory, { recursive: true, force: true });
        console.log(
            `[sandbox] ${incoming.method} ${incoming.url} -> ${outgoing.statusCode} in ${Date.now() - started} ms, ` +
                `peak ${Math.round(invocation.peakRssBytes / 1048576)} MiB, ${invocation.hostCalls} outbound calls` +
                (invocation.error ? `, failed: ${invocation.error}` : ''),
        );
    }
}

const bundle = await loadBundle();
const check = process.argv.includes('--check');
const port = check ? 0 : Number(process.env.PORT || 8788);
const server = createServer((incoming, outgoing) => {
    const address = server.address();
    const origin = `http://localhost:${address && typeof address !== 'string' ? address.port : port}`;
    void invoke(bundle, incoming, outgoing, origin);
});
await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
const address = server.address();
const origin = `http://localhost:${address && typeof address !== 'string' ? address.port : port}`;
const features = [
    bundle.nodejsCompat && 'Node.js compatibility',
    bundle.wasmModules.length && `${bundle.wasmModules.length} WebAssembly module(s)`,
];
console.log(
    `[sandbox] workerd ${workerd.version}, ${features.filter(Boolean).join(', ') || 'no optional features'}, ` +
        `${process.env.VERTESIA_TOKEN ? 'platform calls as VERTESIA_TOKEN' : 'no VERTESIA_TOKEN: anonymous, no platform calls'}`,
);

if (check) {
    const response = await fetch(`${origin}/api/package`);
    const text = await response.text();
    server.close();
    if (!response.ok) {
        console.error(`[sandbox] check failed: GET /api/package returned ${response.status}: ${text.slice(0, 500)}`);
        process.exit(1);
    }
    console.log('[sandbox] check passed: the bundle loads and serves its package descriptor');
} else {
    console.log(`[sandbox] serving ${origin} (one fresh process per request)`);
}
