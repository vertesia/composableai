import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { SessionStore } from './federation-store.js';

/**
 * The federated sign-in's session: the identity provider's tokens, kept in the session store (federation-store.ts)
 * and named by an httpOnly cookie. Page JavaScript can read neither.
 *
 * The cookie holds only the session's random ID; it never changes while the session lasts, so no renewal writes it.
 * Values are AES-256-GCM encrypted with a key derived from `APP_SESSION_SECRET`: the store holds only ciphertext,
 * under a hash of the session ID, and GCM rejects a cookie or a stored value that was altered.
 *
 * Every sealed value is bound to its purpose (GCM additional data), so one kind never opens as another: a sign-out
 * ticket the page holds, or a value read from the store, is not a session cookie.
 */

/** What a sealed value is for. A stored session is also bound to its store key. */
type SealPurpose = 'session-cookie' | `session-record:${string}` | 'login' | 'logout-hint' | 'logout-ticket';

const SESSION_COOKIE = '__Host-vertesia_fed_session';
const LOGIN_COOKIE = '__Host-vertesia_fed_login';
const LOGOUT_COOKIE = '__Host-vertesia_fed_logout';
const LOGIN_MAX_AGE_SECONDS = 600;
/** Between the sign-out and the browser's arrival at the provider's sign-out. */
const LOGOUT_MAX_AGE_SECONDS = 120;
/** Cookies stay under the 4096-byte limit browsers apply to a name, its value and its attributes together. */
const MAX_COOKIE_VALUE = 3800;

const keys = new Map<string, Promise<CryptoKey>>();

function sessionKey(secret: string): Promise<CryptoKey> {
    let key = keys.get(secret);
    if (!key) {
        key = crypto.subtle
            .digest('SHA-256', new TextEncoder().encode(`vertesia-federated-session:${secret}`))
            .then((material) => crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt']));
        keys.set(secret, key);
    }
    return key;
}

// btoa/atob rather than Buffer, so the module also runs where Node's Buffer does not exist (workerd).
function toBase64Url(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

function additionalData(purpose: SealPurpose): Uint8Array<ArrayBuffer> {
    return new TextEncoder().encode(`vertesia-federated:${purpose}`);
}

async function seal(secret: string, purpose: SealPurpose, value: unknown): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(JSON.stringify(value));
    const ciphertext = new Uint8Array(
        await crypto.subtle.encrypt(
            { name: 'AES-GCM', iv, additionalData: additionalData(purpose) },
            await sessionKey(secret),
            plaintext,
        ),
    );
    const sealed = new Uint8Array(iv.length + ciphertext.length);
    sealed.set(iv);
    sealed.set(ciphertext, iv.length);
    return toBase64Url(sealed);
}

async function unseal<T>(secret: string, purpose: SealPurpose, value: string): Promise<T | undefined> {
    try {
        const sealed = fromBase64Url(value);
        const plaintext = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: sealed.subarray(0, 12), additionalData: additionalData(purpose) },
            await sessionKey(secret),
            sealed.subarray(12),
        );
        return JSON.parse(new TextDecoder().decode(plaintext)) as T;
    } catch {
        // Altered, truncated, sealed with another secret or for another purpose: treat it as no session.
        return undefined;
    }
}

function cookieOptions(maxAge: number) {
    return { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge } as const;
}

/** The provider session this server keeps for the signed-in user. */
export interface ProviderSession {
    /** Random, per sign-in, and what the cookie holds: a sign-out deletes this session, and no renewal recreates it. */
    id: string;
    /** The token exchanged at the Vertesia token service, of the connection's subject token type. */
    subject_token: string;
    /** When the subject token expires, in milliseconds since the epoch. */
    subject_expires_at: number;
    refresh_token?: string;
    /** For the provider's sign-out (`id_token_hint`). */
    id_token?: string;
    /** The signed-in user at the provider (`iss` and `sub` of the first ID token); a refresh must keep them. */
    issuer: string;
    subject: string;
    /** A refresh returned no new subject token: use this one until it expires, then sign in again. */
    subject_not_renewable?: boolean;
    /**
     * Set, and stored, before the refresh token is sent to the provider; cleared when the renewal is stored or the
     * provider answers without new tokens. Still set once the refresh lease is free, it means that refresh's outcome
     * was lost: the provider may have rotated the token, so it is never sent again, and the user signs in again
     * once the current subject token expires.
     */
    refresh_attempted_at?: number;
    /** When the session started, in milliseconds since the epoch. */
    created_at: number;
}

/** What the sign-in keeps between the redirect to the provider and its return. */
export interface PendingLogin {
    state: string;
    nonce: string;
    code_verifier: string;
    return_to: string;
}

/** A stored session and the version a change must replace. */
export interface StoredSession {
    id: string;
    version: number;
    session: ProviderSession;
}

const storeKey = async (id: string) => `vertesia-fed-session:${await sha256(id)}`;

/** The session ID the browser's cookie names, if the cookie is this server's. */
export async function readSessionId(c: Context, secret: string): Promise<string | undefined> {
    const value = getCookie(c, SESSION_COOKIE);
    const sealed = value ? await unseal<{ id?: unknown }>(secret, 'session-cookie', value) : undefined;
    return typeof sealed?.id === 'string' ? sealed.id : undefined;
}

export async function writeSessionId(c: Context, secret: string, id: string, maxAgeSeconds: number): Promise<void> {
    setCookie(c, SESSION_COOKIE, await seal(secret, 'session-cookie', { id }), cookieOptions(maxAgeSeconds));
}

export async function loadSession(store: SessionStore, secret: string, id: string): Promise<StoredSession | undefined> {
    const key = await storeKey(id);
    const stored = await store.get(key);
    const session = stored ? await unseal<ProviderSession>(secret, `session-record:${key}`, stored.value) : undefined;
    return stored && session?.id === id ? { id, version: stored.version, session } : undefined;
}

export async function createSession(
    store: SessionStore,
    secret: string,
    session: ProviderSession,
    ttlSeconds: number,
): Promise<void> {
    const key = await storeKey(session.id);
    if (!(await store.create(key, await seal(secret, `session-record:${key}`, session), ttlSeconds))) {
        throw new Error('A session with this ID already exists');
    }
}

/** Replace the session only while it is still at the version it was read at. */
export async function replaceSession(
    store: SessionStore,
    secret: string,
    current: StoredSession,
    session: ProviderSession,
    ttlSeconds: number,
): Promise<boolean> {
    const key = await storeKey(current.id);
    return store.replace(key, current.version, await seal(secret, `session-record:${key}`, session), ttlSeconds);
}

export async function deleteSession(store: SessionStore, id: string): Promise<void> {
    await store.delete(await storeKey(id));
}

/** The right to spend the session's refresh token at the provider, held by one request on one instance at a time. */
export async function acquireRefreshLease(store: SessionStore, id: string, ttlMs: number): Promise<string | undefined> {
    return store.acquireLease(`${await storeKey(id)}:refresh`, ttlMs);
}

export async function releaseRefreshLease(store: SessionStore, id: string, token: string): Promise<void> {
    await store.releaseLease(`${await storeKey(id)}:refresh`, token);
}

/**
 * The provider sign-out's ID token hint, from the sign-out request to the navigation that follows it, so page
 * JavaScript never sees the ID token. Without the hint (too large for a cookie), the provider signs out by client.
 */
export async function writeLogoutHint(c: Context, secret: string, idToken: string | undefined): Promise<void> {
    let value = await seal(secret, 'logout-hint', { id_token: idToken });
    if (value.length > MAX_COOKIE_VALUE) value = await seal(secret, 'logout-hint', {});
    setCookie(c, LOGOUT_COOKIE, value, cookieOptions(LOGOUT_MAX_AGE_SECONDS));
}

/**
 * Names the session a sign-out that could not complete was meant to end, for the page's next try: by then the
 * browser's cookie may name a newer session, signed in from another tab. Only the sign-out accepts it, and the page
 * cannot read the session ID in it.
 */
export async function sealLogoutTicket(secret: string, id: string, maxAgeSeconds: number): Promise<string> {
    return seal(secret, 'logout-ticket', { purpose: 'logout', id, exp: Date.now() + maxAgeSeconds * 1000 });
}

/** The session ID a sign-out ticket names, or undefined when it is not a valid, unexpired ticket of this server. */
export async function openLogoutTicket(secret: string, ticket: string): Promise<string | undefined> {
    const value = await unseal<{ purpose?: unknown; id?: unknown; exp?: unknown }>(secret, 'logout-ticket', ticket);
    const valid =
        value?.purpose === 'logout' &&
        typeof value.id === 'string' &&
        typeof value.exp === 'number' &&
        value.exp > Date.now();
    return valid ? (value.id as string) : undefined;
}

/** The pending provider sign-out, used once; undefined when this browser did not just sign out. */
export async function takeLogoutHint(c: Context, secret: string): Promise<{ id_token?: string } | undefined> {
    const value = getCookie(c, LOGOUT_COOKIE);
    if (value === undefined) return undefined;
    deleteCookie(c, LOGOUT_COOKIE, { path: '/', secure: true });
    return unseal<{ id_token?: string }>(secret, 'logout-hint', value);
}

export async function writePendingLogin(c: Context, secret: string, login: PendingLogin): Promise<void> {
    setCookie(c, LOGIN_COOKIE, await seal(secret, 'login', login), cookieOptions(LOGIN_MAX_AGE_SECONDS));
}

/** The pending sign-in, removed as it is read so its state and verifier are used once. */
export async function takePendingLogin(c: Context, secret: string): Promise<PendingLogin | undefined> {
    const value = getCookie(c, LOGIN_COOKIE);
    if (value === undefined) return undefined;
    deleteCookie(c, LOGIN_COOKIE, { path: '/', secure: true });
    return unseal<PendingLogin>(secret, 'login', value);
}

export function randomToken(bytes = 32): string {
    return toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** The base64url SHA-256 of a value. */
export async function sha256(value: string): Promise<string> {
    return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
}

export function pkceChallenge(verifier: string): Promise<string> {
    return sha256(verifier);
}
