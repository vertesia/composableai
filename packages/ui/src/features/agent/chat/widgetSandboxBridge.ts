/**
 * Host side of the bridge between Studio and a skill widget running in a sandboxed iframe.
 *
 * The messages are JSON-RPC 2.0 over `postMessage`, with the method names of MCP Apps
 * (SEP-1865, `io.modelcontextprotocol/ui`, specification 2026-01-26), so a widget written against
 * that protocol's view side talks to Studio without a Vertesia-specific layer. The host mediates every
 * call: only the methods listed in {@link WIDGET_BRIDGE_REQUESTS} and {@link WIDGET_BRIDGE_NOTIFICATIONS}
 * are served; every other request is answered with JSON-RPC "method not found", and every message,
 * served or refused, is reported to the audit callback.
 *
 * The widget gets no token and no client: it cannot call Vertesia APIs or MCP tools through the bridge.
 * `tools/call`, `resources/read` and `ui/message` are refused on purpose until a capability model
 * (which tools a widget may call, on whose behalf, with what user confirmation) is designed.
 */

/** The MCP Apps specification version this bridge follows. */
export const WIDGET_BRIDGE_PROTOCOL_VERSION = '2026-01-26';

/** Requests (view → host) the host serves. */
export const WIDGET_BRIDGE_REQUESTS = ['ui/initialize', 'ui/open-link'] as const;

/** Notifications (view → host) the host accepts. */
export const WIDGET_BRIDGE_NOTIFICATIONS = [
    'ui/notifications/initialized',
    'ui/notifications/size-changed',
    'notifications/message',
] as const;

/**
 * The method name to report for a message: its own name when it is one the bridge knows, else a fixed label.
 * A method the widget invented is widget-controlled text, which must not reach the host's logs.
 */
export function reportedMethod(method: string): string {
    const known: readonly string[] = [
        ...WIDGET_BRIDGE_REQUESTS,
        ...WIDGET_BRIDGE_NOTIFICATIONS,
        'tools/call',
        'resources/read',
        'ui/message',
        'invalid',
        'throttled',
    ];
    return known.includes(method) ? method : 'unrecognized';
}

/** Notifications the host sends to the view. */
export const WIDGET_BRIDGE_HOST_NOTIFICATIONS = {
    toolInput: 'ui/notifications/tool-input',
    hostContextChanged: 'ui/notifications/host-context-changed',
} as const;

/** The largest height, in CSS pixels, a widget may ask for: a runaway resize loop must not grow the chat forever. */
export const WIDGET_MAX_HEIGHT = 4000;

/** The longest method name or string request id the host accepts: every method it serves is far shorter. */
export const WIDGET_MAX_TOKEN_LENGTH = 128;

const JSONRPC_INVALID_REQUEST = -32600;
const JSONRPC_METHOD_NOT_FOUND = -32601;
const JSONRPC_INVALID_PARAMS = -32602;
/** JSON-RPC server-error range: a request the host understood and declined. */
const JSONRPC_REQUEST_DECLINED = -32000;

export interface WidgetHostContext {
    theme: 'light' | 'dark';
    locale?: string;
}

export interface JsonRpcResponse {
    jsonrpc: '2.0';
    id: string | number;
    result?: unknown;
    error?: { code: number; message: string };
}

export interface JsonRpcNotification {
    jsonrpc: '2.0';
    method: string;
    params?: unknown;
}

/** One bridge message, as reported to the audit callback. */
export interface WidgetBridgeAuditEvent {
    widgetUrl: string;
    /** `in` for view → host, `out` for host → view. */
    direction: 'in' | 'out';
    /** The JSON-RPC method, or `invalid` for a message that is not JSON-RPC 2.0. */
    method: string;
    /** Whether the host served the message. False for a refused method or invalid parameters. */
    allowed: boolean;
    /** Why the message was refused. */
    reason?: string;
}

/** What the host does for the widget. Every effect of a widget on the page goes through one of these. */
export interface WidgetBridgeHost {
    widgetUrl: string;
    hostContext(): WidgetHostContext;
    /**
     * Asks the user whether to open the link, and opens it if they agree. Resolves to whether the user agreed, which
     * is what the widget's request is answered with: a browser can still block the new tab, and the host cannot tell
     * without giving the tab an opener. A widget cannot prove that the user chose a link, so only the user's answer
     * in the host's own UI does.
     */
    openLink(url: string): Promise<boolean>;
    onSizeChanged(size: { width?: number; height: number }): void;
    onInitialized(): void;
    onLog(level: string, data: unknown): void;
}

export interface WidgetBridgeOutcome {
    /** The reply to post back to the view, for a request. */
    response?: JsonRpcResponse;
    audit: WidgetBridgeAuditEvent;
    /** For a request that waits on the user: its reply and audit, once they have answered. */
    deferred?: Promise<{ response: JsonRpcResponse; audit: WidgetBridgeAuditEvent }>;
}

type JsonRpcId = string | number;

function isId(value: unknown): value is JsonRpcId {
    return (
        (typeof value === 'string' && value.length <= WIDGET_MAX_TOKEN_LENGTH) ||
        (typeof value === 'number' && Number.isFinite(value))
    );
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The URL a widget may open, or undefined. Only http(s) links open, in a new browsing context without an
 * opener: a `javascript:` or `data:` URL would run in Studio's origin, which is exactly what the sandbox
 * exists to prevent.
 */
export function safeLinkUrl(url: unknown): string | undefined {
    if (typeof url !== 'string') return undefined;
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : undefined;
    } catch {
        return undefined;
    }
}

function error(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
    return { jsonrpc: '2.0', id, error: { code, message } };
}

/**
 * Handles one message from the widget's iframe. The caller has already checked that the message came from
 * that iframe's window (`event.source`): a sandboxed iframe has an opaque origin, so `event.origin` is
 * `"null"` and cannot identify it.
 */
export function handleWidgetMessage(data: unknown, host: WidgetBridgeHost): WidgetBridgeOutcome {
    const audit = (method: string, allowed: boolean, reason?: string): WidgetBridgeAuditEvent => ({
        widgetUrl: host.widgetUrl,
        direction: 'in',
        method,
        allowed,
        ...(reason ? { reason } : {}),
    });

    if (
        !isRecord(data) ||
        data.jsonrpc !== '2.0' ||
        typeof data.method !== 'string' ||
        data.method.length > WIDGET_MAX_TOKEN_LENGTH
    ) {
        const id = isRecord(data) && isId(data.id) ? data.id : undefined;
        return {
            response: id !== undefined ? error(id, JSONRPC_INVALID_REQUEST, 'Invalid request') : undefined,
            audit: audit('invalid', false, 'not a JSON-RPC 2.0 request or notification'),
        };
    }

    const method = data.method;
    const params = isRecord(data.params) ? data.params : {};

    if (isId(data.id)) {
        const id = data.id;
        switch (method) {
            case 'ui/initialize':
                return {
                    response: {
                        jsonrpc: '2.0',
                        id,
                        result: {
                            protocolVersion: WIDGET_BRIDGE_PROTOCOL_VERSION,
                            hostInfo: { name: 'vertesia-studio', version: WIDGET_BRIDGE_PROTOCOL_VERSION },
                            hostCapabilities: { openLinks: {} },
                            hostContext: host.hostContext(),
                        },
                    },
                    audit: audit(method, true),
                };
            case 'ui/open-link': {
                const url = safeLinkUrl(params.url);
                if (!url) {
                    return {
                        response: error(id, JSONRPC_INVALID_PARAMS, 'Only http and https links can be opened'),
                        audit: audit(method, false, 'not an http(s) URL'),
                    };
                }
                return {
                    audit: audit(method, true, 'waiting for the user to confirm'),
                    deferred: host.openLink(url).then((opened) =>
                        opened
                            ? { response: { jsonrpc: '2.0', id, result: {} }, audit: audit(method, true) }
                            : {
                                  response: error(id, JSONRPC_REQUEST_DECLINED, 'The link was not opened'),
                                  audit: audit(method, false, 'declined'),
                              },
                    ),
                };
            }
            default:
                return {
                    response: error(id, JSONRPC_METHOD_NOT_FOUND, `Method not allowed: ${method}`),
                    audit: audit(method, false, 'method not in the host allowlist'),
                };
        }
    }

    switch (method) {
        case 'ui/notifications/initialized':
            host.onInitialized();
            return { audit: audit(method, true) };
        case 'ui/notifications/size-changed': {
            const height = params.height;
            if (typeof height !== 'number' || !Number.isFinite(height) || height < 0) {
                return { audit: audit(method, false, 'invalid height') };
            }
            const width = typeof params.width === 'number' && Number.isFinite(params.width) ? params.width : undefined;
            host.onSizeChanged({ width, height: Math.min(Math.ceil(height), WIDGET_MAX_HEIGHT) });
            return { audit: audit(method, true) };
        }
        case 'notifications/message':
            host.onLog(typeof params.level === 'string' ? params.level : 'info', params.data);
            return { audit: audit(method, true) };
        default:
            return { audit: audit(method, false, 'notification not in the host allowlist') };
    }
}

/** The notification that hands the widget its code block, sent after the view reports it is initialized. */
/**
 * The notification that hands the widget its code block. `revision` numbers the inputs the host sent, so a
 * render error the widget reports late can be told apart from one about the latest input.
 */
export function toolInputNotification(code: string, language?: string, revision?: number): JsonRpcNotification {
    return {
        jsonrpc: '2.0',
        method: WIDGET_BRIDGE_HOST_NOTIFICATIONS.toolInput,
        params: {
            arguments: { code, ...(language ? { language } : {}) },
            ...(revision !== undefined ? { revision } : {}),
        },
    };
}

export function hostContextChangedNotification(context: Partial<WidgetHostContext>): JsonRpcNotification {
    return { jsonrpc: '2.0', method: WIDGET_BRIDGE_HOST_NOTIFICATIONS.hostContextChanged, params: context };
}
