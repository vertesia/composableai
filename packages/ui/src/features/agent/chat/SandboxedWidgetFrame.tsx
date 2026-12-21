import { Env } from '@vertesia/ui/env';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
    handleWidgetMessage,
    hostContextChangedNotification,
    type JsonRpcNotification,
    type JsonRpcResponse,
    toolInputNotification,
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

function defaultAudit(event: WidgetBridgeAuditEvent) {
    if (!event.allowed) {
        Env.logger.warn('Sandboxed skill widget call refused', { ...event });
    }
}

function openLink(url: string) {
    window.open(url, '_blank', 'noopener,noreferrer');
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
        const post = (message: JsonRpcResponse | JsonRpcNotification) => {
            // The sandbox has an opaque origin, which no target origin names; the window reference is the target.
            iframeRef.current?.contentWindow?.postMessage(message, '*');
        };
        const host: WidgetBridgeHost = {
            widgetUrl: url,
            hostContext: currentHostContext,
            openLink,
            onSizeChanged: ({ height: next }) => setHeight(next),
            onInitialized: () => setInitialized(true),
            onLog: (level, data) => {
                if (level === 'error') {
                    setFailed(true);
                    Env.logger.warn('Sandboxed skill widget reported an error', { widgetUrl: url, data });
                }
            },
        };
        const listener = (event: MessageEvent) => {
            const frameWindow = iframeRef.current?.contentWindow;
            if (!frameWindow || event.source !== frameWindow) return;
            const { response, audit } = handleWidgetMessage(event.data, host);
            auditRef.current(audit);
            if (response) post(response);
        };
        window.addEventListener('message', listener);
        return () => window.removeEventListener('message', listener);
    }, [url]);

    // MCP Apps: nothing is sent to the view before it reports `ui/notifications/initialized`.
    useEffect(() => {
        if (!initialized) return;
        iframeRef.current?.contentWindow?.postMessage(toolInputNotification(code, language), '*');
        auditRef.current({ widgetUrl: url, direction: 'out', method: 'ui/notifications/tool-input', allowed: true });
    }, [initialized, code, language, url]);

    // Follow the host's theme: it is a class on <html>, toggled by the theme switcher.
    useEffect(() => {
        if (!initialized) return;
        let theme = currentHostContext().theme;
        const observer = new MutationObserver(() => {
            const next = currentHostContext().theme;
            if (next === theme) return;
            theme = next;
            iframeRef.current?.contentWindow?.postMessage(hostContextChangedNotification({ theme }), '*');
        });
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        return () => observer.disconnect();
    }, [initialized]);

    if (!srcDoc || failed) return null;

    return (
        <iframe
            ref={iframeRef}
            title={`Widget ${language ?? ''}`.trim()}
            sandbox={WIDGET_SANDBOX_FLAGS}
            srcDoc={srcDoc}
            referrerPolicy="no-referrer"
            // No powerful feature is delegated to the widget.
            allow=""
            className="block w-full border-0"
            style={{ height }}
            data-widget-url={url}
        />
    );
}
