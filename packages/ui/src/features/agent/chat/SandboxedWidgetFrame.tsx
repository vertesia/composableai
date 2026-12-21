import { Env } from '@vertesia/ui/env';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    handleWidgetMessage,
    hostContextChangedNotification,
    type JsonRpcNotification,
    type JsonRpcResponse,
    reportedMethod,
    toolInputNotification,
    WIDGET_MAX_TOKEN_LENGTH,
    type WidgetBridgeAuditEvent,
    type WidgetBridgeHost,
    type WidgetHostContext,
} from './widgetSandboxBridge';
import { buildWidgetSandboxDocument, readHostImportMap, readHostStyles } from './widgetSandboxDocument';

/**
 * The iframe `sandbox` flags: scripts only. Without `allow-same-origin` the document has an opaque origin,
 * so it cannot read Studio's storage (the Firebase session in IndexedDB, localStorage), cookies or DOM, and
 * cannot import the page's signed-in modules. Without `allow-popups`, `allow-top-navigation`,
 * `allow-forms` and `allow-modals` it cannot open windows, navigate Studio, submit forms or block the page
 * with dialogs; links go through the host's `ui/open-link`.
 */
export const WIDGET_SANDBOX_FLAGS = 'allow-scripts';

export interface SandboxedWidgetFrameProps {
    /** Absolute URL of the widget's ES module. */
    url: string;
    /** The code block the widget renders. */
    code: string;
    language?: string;
    /** Receives every bridge message, served or refused. Defaults to logging the refused ones. */
    onAudit?: (event: WidgetBridgeAuditEvent) => void;
}

function currentHostContext(): WidgetHostContext {
    const dark = document.documentElement.classList.contains('dark');
    return { theme: dark ? 'dark' : 'light', locale: document.documentElement.lang || navigator.language };
}

/**
 * The most messages a widget may send in one second. Past it the frame's messages are dropped until the
 * next second, so a noisy or hostile widget cannot keep the chat re-rendering or flood the logs.
 */
export const WIDGET_MESSAGES_PER_SECOND = 60;

/** Host-defined, bounded log fields: never the widget's own payloads, which may echo the code block. */
function defaultAudit(event: WidgetBridgeAuditEvent) {
    if (!event.allowed) {
        Env.logger.warn('Sandboxed skill widget call refused', {
            widgetUrl: event.widgetUrl,
            method: reportedMethod(event.method),
            reason: event.reason,
        });
    }
}

/**
 * Renders a remote skill widget in a sandboxed iframe, following MCP Apps (SEP-1865): the widget runs in
 * an opaque origin under its own Content-Security-Policy and reaches the host only through the
 * `postMessage` bridge in `widgetSandboxBridge.ts`.
 */
export function SandboxedWidgetFrame({ url, code, language, onAudit = defaultAudit }: SandboxedWidgetFrameProps) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState(0);
    const [initialized, setInitialized] = useState(false);
    const [failed, setFailed] = useState(false);
    const auditRef = useRef(onAudit);
    auditRef.current = onAudit;
    // The bridge belongs to the document the host wrote. If the widget navigates its frame, the new document
    // shares the window but not the host's CSP: the bridge is revoked and the frame removed.
    const loadsRef = useRef(0);
    const revokedRef = useRef(false);
    const onFrameLoad = () => {
        loadsRef.current += 1;
        if (loadsRef.current > 1 && !revokedRef.current) {
            revokedRef.current = true;
            Env.logger.warn('Sandboxed skill widget navigated its frame; the widget was removed', { widgetUrl: url });
            setFailed(true);
        }
    };
    const post = useCallback((message: JsonRpcResponse | JsonRpcNotification) => {
        if (revokedRef.current) return;
        // The sandbox has an opaque origin, which no target origin names; the window reference is the target.
        iframeRef.current?.contentWindow?.postMessage(message, '*');
    }, []);

    const srcDoc = useMemo(
        () =>
            buildWidgetSandboxDocument({
                widgetUrl: url,
                importMap: readHostImportMap(document),
                baseUrl: window.location.href,
                styles: readHostStyles(document),
            }),
        [url],
    );

    useEffect(() => {
        // Resizes are coalesced to one per animation frame.
        let pendingHeight: number | undefined;
        let frame: number | undefined;
        const host: WidgetBridgeHost = {
            widgetUrl: url,
            hostContext: currentHostContext,
            // Only a link the user asked for from the widget opens: the frame must hold the focus, which a
            // click inside it gives and a click elsewhere in the page takes away.
            openLink: (link) => {
                if (document.activeElement !== iframeRef.current) return false;
                window.open(link, '_blank', 'noopener,noreferrer');
                return true;
            },
            onSizeChanged: ({ height: next }) => {
                pendingHeight = next;
                frame ??= requestAnimationFrame(() => {
                    frame = undefined;
                    if (pendingHeight !== undefined) setHeight(pendingHeight);
                });
            },
            onInitialized: () => setInitialized(true),
            onLog: (level, data) => {
                if (level === 'error') {
                    setFailed(true);
                    Env.logger.warn('Sandboxed skill widget reported an error', {
                        widgetUrl: url,
                        dataType: typeof data,
                        dataLength: typeof data === 'string' ? data.length : undefined,
                    });
                }
            },
        };
        let windowStart = 0;
        let windowCount = 0;
        let throttled = false;
        const listener = (event: MessageEvent) => {
            const frameWindow = iframeRef.current?.contentWindow;
            if (revokedRef.current || !frameWindow || event.source !== frameWindow) return;
            const now = Date.now();
            if (now - windowStart >= 1000) {
                windowStart = now;
                windowCount = 0;
                throttled = false;
            }
            windowCount += 1;
            if (windowCount > WIDGET_MESSAGES_PER_SECOND) {
                if (!throttled) {
                    throttled = true;
                    auditRef.current({
                        widgetUrl: url,
                        direction: 'in',
                        method: 'throttled',
                        allowed: false,
                        reason: `more than ${WIDGET_MESSAGES_PER_SECOND} messages in one second`,
                    });
                }
                // A dropped request is still answered, so the widget's pending call settles instead of hanging.
                const data: unknown = event.data;
                const id = typeof data === 'object' && data !== null ? (data as { id?: unknown }).id : undefined;
                if (typeof id === 'number' || (typeof id === 'string' && id.length <= WIDGET_MAX_TOKEN_LENGTH)) {
                    post({ jsonrpc: '2.0', id, error: { code: -32000, message: 'Too many messages' } });
                }
                return;
            }
            const { response, audit } = handleWidgetMessage(event.data, host);
            auditRef.current(audit);
            if (response) post(response);
        };
        window.addEventListener('message', listener);
        return () => {
            window.removeEventListener('message', listener);
            if (frame !== undefined) cancelAnimationFrame(frame);
        };
    }, [url, post]);

    // MCP Apps: nothing is sent to the view before it reports `ui/notifications/initialized`.
    useEffect(() => {
        if (!initialized) return;
        post(toolInputNotification(code, language));
        auditRef.current({ widgetUrl: url, direction: 'out', method: 'ui/notifications/tool-input', allowed: true });
    }, [initialized, code, language, url, post]);

    // Follow the host's theme: it is a class on <html>, toggled by the theme switcher.
    useEffect(() => {
        if (!initialized) return;
        let theme = currentHostContext().theme;
        const observer = new MutationObserver(() => {
            const next = currentHostContext().theme;
            if (next === theme) return;
            theme = next;
            post(hostContextChangedNotification({ theme }));
        });
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        return () => observer.disconnect();
    }, [initialized, post]);

    // A widget that cannot run shows the block's own content, so the answer stays readable.
    if (!srcDoc || failed) return <WidgetFallback code={code} />;

    return (
        <iframe
            ref={iframeRef}
            title={`Widget ${language ?? ''}`.trim()}
            sandbox={WIDGET_SANDBOX_FLAGS}
            srcDoc={srcDoc}
            onLoad={onFrameLoad}
            referrerPolicy="no-referrer"
            // No powerful feature is delegated to the widget.
            allow=""
            className="block w-full border-0"
            style={{ height }}
            data-widget-url={url}
        />
    );
}

/** What a widget that cannot run leaves in the conversation: the code block it was given. */
function WidgetFallback({ code }: { code: string }) {
    return (
        <pre className="overflow-x-auto rounded bg-muted p-2 text-xs">
            <code>{code}</code>
        </pre>
    );
}
