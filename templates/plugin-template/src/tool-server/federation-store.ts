/**
 * Where the federated sign-in keeps its sessions. The browser's cookie only names a session; the provider's tokens
 * are stored here, encrypted, with a version that every change increments. A renewal replaces the session only if
 * it still has the version the renewal started from, so a renewal that finishes late, on any server instance,
 * cannot restore a session the user signed out of or overwrite a newer one.
 *
 * Renewing also takes a lease here first: only its holder spends the session's refresh token at the provider, since
 * a provider with refresh token reuse detection (RFC 9700, 4.14.2) revokes the whole token family when the same
 * refresh token is used twice, including the renewal that won.
 *
 * A deployment with more than one server instance (Vercel, or any autoscaled host) needs a store they share:
 * - Redis over HTTP (Upstash, or Vercel's Redis integration): `APP_SESSION_STORE_URL` and `APP_SESSION_STORE_TOKEN`,
 *   or the `KV_REST_API_URL`/`KV_REST_API_TOKEN` and `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` variables
 *   those integrations set;
 * - anything else: implement {@link SessionStore} and pass it to `registerFederationRoutes`.
 *
 * Without one, sessions live in this process's memory: the default in development, and in production only with
 * `APP_SESSION_STORE=memory`, for a server that runs as a single instance.
 */

/** A stored value and its version. */
export interface VersionedValue {
    version: number;
    value: string;
}

export interface SessionStore {
    get(key: string): Promise<VersionedValue | undefined>;
    /** Store a new value at version 1, unless the key exists. Whether it was stored. */
    create(key: string, value: string, ttlSeconds: number): Promise<boolean>;
    /**
     * Replace the value only while it is still at `version`, then at `version + 1`. False when it changed or was
     * deleted meanwhile.
     */
    replace(key: string, version: number, value: string, ttlSeconds: number): Promise<boolean>;
    delete(key: string): Promise<void>;
    /** Hold `key` for `ttlMs` unless someone else does. The lease's token, or undefined while another holds it. */
    acquireLease(key: string, ttlMs: number): Promise<string | undefined>;
    /** Release the lease, only if `token` still holds it. */
    releaseLease(key: string, token: string): Promise<void>;
}

const leaseToken = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
};

export class SessionStoreConfigurationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'SessionStoreConfigurationError';
    }
}

interface MemoryEntry extends VersionedValue {
    expires: number;
}

/**
 * Sessions in this process's memory. Kept on `globalThis`, so the dev server's module reloads do not sign users
 * out; still lost on restart, and not seen by other instances.
 */
export class MemorySessionStore implements SessionStore {
    private readonly entries: Map<string, MemoryEntry>;

    constructor() {
        const holder = globalThis as { __vertesiaFederatedSessions?: Map<string, MemoryEntry> };
        holder.__vertesiaFederatedSessions ??= new Map();
        this.entries = holder.__vertesiaFederatedSessions;
    }

    private live(key: string): MemoryEntry | undefined {
        const now = Date.now();
        for (const [entry, value] of this.entries) if (value.expires <= now) this.entries.delete(entry);
        return this.entries.get(key);
    }

    async get(key: string): Promise<VersionedValue | undefined> {
        const entry = this.live(key);
        return entry ? { version: entry.version, value: entry.value } : undefined;
    }

    async create(key: string, value: string, ttlSeconds: number): Promise<boolean> {
        if (this.live(key)) return false;
        this.entries.set(key, { version: 1, value, expires: Date.now() + ttlSeconds * 1000 });
        return true;
    }

    async replace(key: string, version: number, value: string, ttlSeconds: number): Promise<boolean> {
        const entry = this.live(key);
        if (!entry || entry.version !== version) return false;
        this.entries.set(key, { version: version + 1, value, expires: Date.now() + ttlSeconds * 1000 });
        return true;
    }

    async delete(key: string): Promise<void> {
        this.entries.delete(key);
    }

    async acquireLease(key: string, ttlMs: number): Promise<string | undefined> {
        if (this.live(key)) return undefined;
        const token = leaseToken();
        this.entries.set(key, { version: 1, value: token, expires: Date.now() + ttlMs });
        return token;
    }

    async releaseLease(key: string, token: string): Promise<void> {
        if (this.live(key)?.value === token) this.entries.delete(key);
    }
}

/** Compare-and-set: the stored value is `<version>:<value>`. */
/**
 * The longest one store command may take. A command that times out may still have run: every caller treats a store
 * error as an unknown outcome (a renewal keeps its attempt record, a sign-out answers with a ticket to try again).
 */
export const STORE_TIMEOUT_MS = 5_000;

const REPLACE_SCRIPT = `local current = redis.call('GET', KEYS[1])
if not current then return 0 end
if string.sub(current, 1, string.len(ARGV[1]) + 1) ~= ARGV[1] .. ':' then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
return 1`;

/** Delete the lease only while this token holds it. */
const RELEASE_SCRIPT = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

/** Redis over its HTTP API (Upstash's REST protocol, which Vercel's Redis integration also serves). */
export class RedisRestSessionStore implements SessionStore {
    constructor(
        private readonly url: string,
        private readonly token: string,
    ) {}

    private async command(...args: (string | number)[]): Promise<unknown> {
        const response = await fetch(this.url, {
            method: 'POST',
            signal: AbortSignal.timeout(STORE_TIMEOUT_MS),
            // The token authorizes every session: never sent on to a redirect.
            redirect: 'error',
            headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
            body: JSON.stringify(args.map(String)),
        });
        const body = (await response.json().catch(() => undefined)) as { result?: unknown; error?: string } | undefined;
        if (!response.ok || !body || body.error) {
            throw new Error(`The session store failed: ${body?.error ?? `HTTP ${response.status}`}`);
        }
        return body.result;
    }

    async get(key: string): Promise<VersionedValue | undefined> {
        const stored = await this.command('GET', key);
        if (typeof stored !== 'string') return undefined;
        const separator = stored.indexOf(':');
        const version = Number(stored.slice(0, separator));
        if (separator < 1 || !Number.isInteger(version)) return undefined;
        return { version, value: stored.slice(separator + 1) };
    }

    async create(key: string, value: string, ttlSeconds: number): Promise<boolean> {
        return (await this.command('SET', key, `1:${value}`, 'EX', ttlSeconds, 'NX')) === 'OK';
    }

    async replace(key: string, version: number, value: string, ttlSeconds: number): Promise<boolean> {
        const replaced = await this.command(
            'EVAL',
            REPLACE_SCRIPT,
            1,
            key,
            String(version),
            `${version + 1}:${value}`,
            ttlSeconds,
        );
        return replaced === 1;
    }

    async delete(key: string): Promise<void> {
        await this.command('DEL', key);
    }

    async acquireLease(key: string, ttlMs: number): Promise<string | undefined> {
        const token = leaseToken();
        return (await this.command('SET', key, token, 'PX', ttlMs, 'NX')) === 'OK' ? token : undefined;
    }

    async releaseLease(key: string, token: string): Promise<void> {
        await this.command('EVAL', RELEASE_SCRIPT, 1, key, token);
    }
}

let configured: { signature: string; store: SessionStore } | undefined;

/** The store the environment configures; see the top of this file. */
export function sessionStoreFromEnv(
    env: Record<string, string | undefined>,
    isSecure: (url: string) => boolean,
): SessionStore {
    const url = (env.APP_SESSION_STORE_URL || env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL)?.trim();
    const token = (env.APP_SESSION_STORE_TOKEN || env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN)?.trim();
    if (url) {
        if (!token) throw new SessionStoreConfigurationError('The session store URL is set without its token');
        if (!isSecure(url)) throw new SessionStoreConfigurationError('The session store URL must use https');
    } else if (env.APP_SESSION_STORE?.trim() !== 'memory' && env.NODE_ENV === 'production') {
        throw new SessionStoreConfigurationError(
            'Federated sign-in needs a session store shared by every server instance: set APP_SESSION_STORE_URL ' +
                'and APP_SESSION_STORE_TOKEN, or APP_SESSION_STORE=memory for a single instance',
        );
    }
    const signature = url ? `redis:${url}:${token}` : 'memory';
    if (configured?.signature !== signature) {
        configured = {
            signature,
            store: url && token ? new RedisRestSessionStore(url, token) : new MemorySessionStore(),
        };
    }
    return configured.store;
}
