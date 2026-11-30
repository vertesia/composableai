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
 * Name endings that mark a credential in a URL someone else chose, such as a callback URL. Unlike our own API's
 * parameters, which `isSensitiveQueryParam` knows, a receiver names its credential freely: `subscription-key`,
 * `privateKey`, `accesstoken`. Matched on the name lowercased with separators removed; the cost is redacting
 * an identifier such as `sortKey` too.
 */
const URL_CREDENTIAL_ENDINGS = ['key', 'token', 'secret', 'signature', 'password', 'passwd', 'pwd', 'credentials'];

function isCredentialUrlParam(name: string): boolean {
    if (isSensitiveQueryParam(name)) {
        return true;
    }
    // Trailing digits too: `apiKey2` and `token_1` are the same credentials, numbered.
    const compact = name
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .replace(/[0-9]+$/, '');
    return compact === 'jwt' || URL_CREDENTIAL_ENDINGS.some((ending) => compact.endsWith(ending));
}

function decodeName(name: string): string {
    try {
        return decodeURIComponent(name.replace(/\+/g, ' '));
    } catch {
        return name;
    }
}

/**
 * A URL as it may be logged: origin, path and query, with the value of every credential parameter
 * replaced by `[redacted]`. User info and the fragment are dropped, since either can hold a secret.
 *
 * The rest of the query stays as sent: in a callback URL it holds the identifiers that tie a failure
 * to the caller's record (a document id, an event name), which is what makes the log line useful.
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
        const name = separator === -1 ? part : part.slice(0, separator);
        return separator !== -1 && isCredentialUrlParam(decodeName(name)) ? `${name}=${REDACTED_LOG_VALUE}` : part;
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
