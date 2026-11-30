import type { WebHookSpec } from '../store/workflow.js';

/** The value that replaces a credential in a logged URL or query. */
export const REDACTED_LOG_VALUE = '[redacted]';

/**
 * Query parameter names, normalized by `normalizeParamName`, whose value is a credential: API keys,
 * tokens and signatures that callers put in callback URLs or in `?access_token=` for EventSource, and
 * the single-use authorization `code` of an OAuth callback.
 */
const SENSITIVE_PARAM_NAMES = new Set([
    'access_key',
    'access_token',
    'api_key',
    'apikey',
    'app_key',
    'auth',
    'auth_key',
    'authorization',
    'code',
    'id_token',
    'jwt',
    'key',
    'pass',
    'passwd',
    'password',
    'private_key',
    'pwd',
    'refresh_token',
    'secret',
    'secret_key',
    'sig',
    'signature',
    'subscription_key',
    'token',
]);

/**
 * Suffixes that mark a credential regardless of prefix: `client_secret`, the signed-URL parameters
 * `X-Goog-Signature`, `X-Amz-Signature` and `X-Amz-Security-Token`, `x-api-key`,
 * `Ocp-Apim-Subscription-Key`, `aws_secret_key`, ... A bare `_key` suffix is not one: `sort_key` is not a
 * credential.
 */
const SENSITIVE_PARAM_SUFFIXES = [
    '_token',
    '_secret',
    '_signature',
    '_password',
    '_passwd',
    '_api_key',
    '_apikey',
    '_access_key',
    '_secret_key',
    '_private_key',
    '_subscription_key',
];

/** `accessToken`, `Access-Token` and `ACCESS_TOKEN` all normalize to `access_token`. */
function normalizeParamName(name: string): string {
    return name
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .toLowerCase()
        .replace(/-/g, '_');
}

/** Whether a query parameter of this name carries a credential and must not be logged. */
export function isSensitiveQueryParam(name: string): boolean {
    const normalized = normalizeParamName(name);
    return (
        SENSITIVE_PARAM_NAMES.has(normalized) || SENSITIVE_PARAM_SUFFIXES.some((suffix) => normalized.endsWith(suffix))
    );
}

/**
 * Query parameters a logged URL keeps the value of. A URL someone else chose, such as a callback URL, names its
 * credential freely (`credential`, `hmac`, `session`, `token_v2`, ...), so no list of credential names can be
 * complete. The log keeps only what is plainly an identifier, the part that ties a failure to the receiver's record,
 * and redacts every other value. Matched on the name lowercased with separators removed.
 */
const URL_IDENTIFIER_ENDINGS = ['id', 'ids', 'uuid'];
const URL_IDENTIFIER_NAMES = new Set([
    'event',
    'eventname',
    'type',
    'kind',
    'status',
    'mode',
    'page',
    'version',
    'endpoint',
    'format',
    'locale',
    'lang',
]);
/** An identifier ending that still names a credential: a session id is one. */
const URL_SESSION_NAMES = new Set(['sid', 'ssid']);
/** Words that make a name a credential whatever it ends in: `accessKeyId`, `sessionId`, `authTokenId`. */
const URL_CREDENTIAL_WORDS = ['key', 'token', 'secret', 'session', 'auth', 'cred', 'pass', 'pwd', 'sig', 'hmac', 'otp'];
/** A value kept in a log: plain identifier characters only, so no nested URL, `;` pair or encoded payload. */
const PLAIN_VALUE = /^[A-Za-z0-9._~:@-]*$/;

function isIdentifierUrlParam(name: string): boolean {
    const compact = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (
        !compact ||
        URL_SESSION_NAMES.has(compact) ||
        URL_CREDENTIAL_WORDS.some((word) => compact.includes(word)) ||
        isSensitiveQueryParam(name)
    ) {
        return false;
    }
    return URL_IDENTIFIER_NAMES.has(compact) || URL_IDENTIFIER_ENDINGS.some((ending) => compact.endsWith(ending));
}

function decodeName(name: string): string {
    try {
        return decodeURIComponent(name.replace(/\+/g, ' '));
    } catch {
        return name;
    }
}

/**
 * A URL as it may be logged: origin, path and query, failing closed. A query value stays only when its parameter is
 * plainly an identifier (`recordId`, `event`, `type`, ...) and the value is plain; every other value, a part without a
 * name included, is replaced by `[redacted]`. User info and the fragment are dropped, since either can hold a secret.
 *
 * The parameter names always stay, and the identifiers tie a failure to the receiver's record, which is what makes
 * the log line useful.
 */
export function redactUrlForLog(url: string): string {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return '[invalid URL]';
    }
    const base = `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname}`;
    const query = parsed.search.slice(1);
    if (!query) {
        return base;
    }
    const parts = query.split('&').map((part) => {
        const separator = part.indexOf('=');
        if (separator === -1) {
            // A value without a name (`?<token>`) is the one part a name cannot vouch for.
            return part ? REDACTED_LOG_VALUE : part;
        }
        const name = part.slice(0, separator);
        const value = part.slice(separator + 1);
        return isIdentifierUrlParam(decodeName(name)) && PLAIN_VALUE.test(value)
            ? part
            : `${name}=${REDACTED_LOG_VALUE}`;
    });
    return `${base}?${parts.join('&')}`;
}

/** A webhook endpoint as it may be logged. */
export type LoggedWebHook = string | { url: string; version?: number; header_names?: string[]; data_keys?: string[] };

/**
 * A `notify_endpoints` entry as it may be logged: its URL through `redactUrlForLog`, and for a
 * `WebHookSpec` the names of its custom headers and data keys only, since a header usually carries
 * the receiver's credential.
 */
export function webhookForLog(endpoint: string | WebHookSpec): LoggedWebHook {
    if (typeof endpoint === 'string') {
        return redactUrlForLog(endpoint);
    }
    // Callers without a pinned API version are not held to the contract, so an entry can be anything.
    // Logging must not throw: in a workflow it would fail the task before the run starts.
    if (!endpoint || typeof endpoint !== 'object') {
        return '[invalid webhook]';
    }
    return {
        url: redactUrlForLog(endpoint.url),
        ...(endpoint.version !== undefined ? { version: endpoint.version } : {}),
        ...(endpoint.headers ? { header_names: Object.keys(endpoint.headers) } : {}),
        ...(endpoint.data ? { data_keys: Object.keys(endpoint.data) } : {}),
    };
}

/**
 * A `notify_endpoints` value as it may be logged, whatever its shape: callers without a pinned API version are not
 * held to the contract, so it may be a single URL or anything else rather than an array.
 */
export function notifyEndpointsForLog(endpoints: unknown): LoggedWebHook | LoggedWebHook[] | undefined {
    if (endpoints === undefined || endpoints === null) {
        return undefined;
    }
    return Array.isArray(endpoints)
        ? endpoints.map((endpoint) => webhookForLog(endpoint as string | WebHookSpec))
        : webhookForLog(endpoints as string | WebHookSpec);
}

function withLoggedEndpoints(record: Record<string, unknown>): Record<string, unknown> {
    if (!('notify_endpoints' in record)) {
        return record;
    }
    return { ...record, notify_endpoints: notifyEndpointsForLog(record.notify_endpoints) };
}

/**
 * A workflow or activity execution payload as it may be logged: without the run's `auth_token`, and with every
 * callback through `webhookForLog` (`notify_endpoints` at the top level and in `vars`, and a notify step's `webhook`
 * and `headers` in `params`). Never throws, and never mutates the payload.
 */
export function executionPayloadForLog(payload: unknown): unknown {
    if (!payload || typeof payload !== 'object') {
        return payload;
    }
    const { auth_token: _authToken, ...rest } = payload as Record<string, unknown>;
    const logged = withLoggedEndpoints(rest);
    const vars = logged.vars;
    if (vars && typeof vars === 'object' && !Array.isArray(vars)) {
        logged.vars = withLoggedEndpoints(vars as Record<string, unknown>);
    }
    const params = logged.params;
    if (params && typeof params === 'object' && !Array.isArray(params)) {
        const { webhook, headers, ...otherParams } = params as Record<string, unknown>;
        logged.params = {
            ...otherParams,
            ...(webhook !== undefined ? { webhook: webhookForLog(webhook as string | WebHookSpec) } : {}),
            ...(headers && typeof headers === 'object' ? { header_names: Object.keys(headers) } : {}),
        };
    }
    return logged;
}
