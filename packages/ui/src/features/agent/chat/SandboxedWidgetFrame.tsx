import { Button } from '@vertesia/ui/core';
import { Env } from '@vertesia/ui/env';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
 * with dialogs; links go through the host's `ui/open-link`, which asks the user first.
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

/**
 * How long the link bar ignores its Open button after it appears. The widget picks the moment the bar shows,
 * so without this it could show the bar under a click the user was already making.
 */
export const WIDGET_LINK_CONFIRM_DELAY_MS = 500;

/**
 * How long a widget has to report that it started. A frame that never does (its module stalls, or the page's own
 * CSP blocks the bootstrap) would otherwise stay an empty frame; past this the code block shows.
 */
export const WIDGET_INITIALIZE_TIMEOUT_MS = 15_000;

/**
 * The frame's height until the widget reports its own: the HTML default for an iframe. A widget sized to its
 * viewport (\`height: 100vh\`) measures this height, so it must not start at zero.
 */
export const WIDGET_INITIAL_HEIGHT_PX = 150;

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
    const { t } = useUITranslation();
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState(WIDGET_INITIAL_HEIGHT_PX);
    // The widget's latest size. While the link bar waits for the user the frame keeps its size, so the widget
    // cannot move the bar's buttons under the pointer; the latest size applies once the user has answered.
    const latestHeightRef = useRef(WIDGET_INITIAL_HEIGHT_PX);
    const linkUrlId = useId();
    // The link the widget asked to open, waiting for the user's answer. One at a time: a request that comes
    // while one is waiting is declined, so a widget cannot queue up prompts.
    const [pendingLink, setPendingLink] = useState<string>();
    const answerLinkRef = useRef<(opened: boolean) => void>(undefined);
    const pendingLinkRef = useRef<string>(undefined);
    const linkShownAtRef = useRef(0);
    const cancelLinkRef = useRef<HTMLButtonElement>(null);
    const linkBarRef = useRef<HTMLDivElement>(null);
    const answerLink = useCallback((open: boolean) => {
        const answer = answerLinkRef.current;
        if (!answer) return;
        answerLinkRef.current = undefined;
        // Keyboard users go back to the widget they were in, rather than losing their place with the bar.
        if (linkBarRef.current?.contains(document.activeElement)) iframeRef.current?.focus();
        setPendingLink(undefined);
        setHeight(latestHeightRef.current);
        // Opened from the user's own click on the host's button, in a new browsing context without an opener. The bar
        // sits inside the code block's <pre>, hence its whitespace-normal, so a long URL wraps.
        if (open) window.open(pendingLinkRef.current, '_blank', 'noopener,noreferrer');
        answer(open);
    }, []);
    const [initialized, setInitialized] = useState(false);
    const [failed, setFailed] = useState(false);
    // The code block the widget failed to render, if it did. Newer input renders again.
    const [renderFailedCode, setRenderFailedCode] = useState<string>();
    // Whether the widget is hidden by a render error: a hidden widget cannot ask to open a link.
    const hiddenRef = useRef(false);
    // The latest input sent to the widget, numbered, so a late error about an older input is ignored.
    const sentInputRef = useRef<{ revision: number; code: string }>({ revision: 0, code: '' });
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
            // The widget cannot prove the user chose a link, so the user confirms it in the host's own bar,
            // which shows the URL that will open.
            openLink: (link) =>
                new Promise<boolean>((resolve) => {
                    if (answerLinkRef.current || hiddenRef.current) {
                        resolve(false);
                        return;
                    }
                    answerLinkRef.current = resolve;
                    pendingLinkRef.current = link;
                    setPendingLink(link);
                }),
            onSizeChanged: ({ height: next }) => {
                pendingHeight = next;
                frame ??= requestAnimationFrame(() => {
                    frame = undefined;
                    // A zero size would collapse a widget sized to its viewport (`100vh`) for good: it would then
                    // measure zero again. The frame keeps its last size instead.
                    if (!pendingHeight) return;
                    latestHeightRef.current = pendingHeight;
                    if (!answerLinkRef.current) setHeight(pendingHeight);
                });
            },
            onInitialized: () => setInitialized(true),
            onLog: (level, data) => {
                if (level === 'error') {
                    const report = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
                    if (report.stage === 'render') {
                        // Only an error about the latest input hides the widget; newer input may render.
                        const sent = sentInputRef.current;
                        if (report.revision === sent.revision) setRenderFailedCode(sent.code);
                    } else {
                        setFailed(true);
                    }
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
            // Size reports are cheap and coalesced to one layout per frame, and the last one must not be lost, so
            // they do not count against the budget: an animated widget on a fast display sends one per frame.
            const data: unknown = event.data;
            // Only a well-formed report is exempt; a malformed one is refused and audited, and counts.
            const report = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : undefined;
            const params = report?.params as { height?: unknown } | undefined;
            const isSizeReport =
                report?.jsonrpc === '2.0' &&
                report.method === 'ui/notifications/size-changed' &&
                !('id' in report) &&
                typeof params?.height === 'number' &&
                Number.isFinite(params.height) &&
                params.height >= 0;
            if (!isSizeReport) windowCount += 1;
            if (!isSizeReport && windowCount > WIDGET_MESSAGES_PER_SECOND) {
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
                const id = typeof data === 'object' && data !== null ? (data as { id?: unknown }).id : undefined;
                if (typeof id === 'number' || (typeof id === 'string' && id.length <= WIDGET_MAX_TOKEN_LENGTH)) {
                    post({ jsonrpc: '2.0', id, error: { code: -32000, message: 'Too many messages' } });
                }
                return;
            }
            const { response, audit, deferred } = handleWidgetMessage(event.data, host);
            auditRef.current(audit);
            if (response) post(response);
            // A request waiting on the user (a link) is answered once they have.
            void deferred?.then((answered) => {
                auditRef.current(answered.audit);
                post(answered.response);
            });
        };
        window.addEventListener('message', listener);
        return () => {
            window.removeEventListener('message', listener);
            if (frame !== undefined) cancelAnimationFrame(frame);
            // A prompt does not outlive the bridge that asked for it.
            answerLink(false);
        };
    }, [url, post, answerLink]);

    // MCP Apps: nothing is sent to the view before it reports `ui/notifications/initialized`.
    useEffect(() => {
        if (!initialized) return;
        const revision = sentInputRef.current.revision + 1;
        sentInputRef.current = { revision, code };
        post(toolInputNotification(code, language, revision));
        auditRef.current({ widgetUrl: url, direction: 'out', method: 'ui/notifications/tool-input', allowed: true });
    }, [initialized, code, language, url, post]);

    // Follow the host's theme: it is a class on <html>, toggled by the theme switcher.
    useEffect(() => {
        if (!initialized) return;
        let theme = currentHostContext().theme;
        // The theme may have changed while the widget was loading, after `ui/initialize` gave it the old one.
        post(hostContextChangedNotification({ theme }));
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
    useEffect(() => {
        if (initialized || failed) return;
        const timer = setTimeout(() => {
            Env.logger.warn('Sandboxed skill widget did not start; showing its code block', { widgetUrl: url });
            setFailed(true);
        }, WIDGET_INITIALIZE_TIMEOUT_MS);
        return () => clearTimeout(timer);
    }, [initialized, failed, url]);

    // When the widget has the focus as the bar appears, the bar takes it on its safe choice, so a key the user was
    // already pressing does not open the link. A widget never pulls the focus from the chat composer, or wherever
    // else the user is typing: checked when the bar is on screen, not when the widget asked.
    // The Open button's delay starts when the bar is on screen, not when the widget asked.
    useLayoutEffect(() => {
        if (pendingLink) linkShownAtRef.current = Date.now();
    }, [pendingLink]);
    useEffect(() => {
        if (pendingLink && document.activeElement === iframeRef.current) cancelLinkRef.current?.focus();
    }, [pendingLink]);

    const renderFailed = renderFailedCode !== undefined && renderFailedCode === code;
    // A widget that failed, was hidden after a render error, or was removed takes its pending prompt with it.
    useEffect(() => {
        hiddenRef.current = renderFailed;
        if (failed || renderFailed) answerLink(false);
    }, [failed, renderFailed, answerLink]);

    if (!srcDoc || failed) return <WidgetFallback code={code} />;

    return (
        <div>
            {renderFailed && <WidgetFallback code={code} />}
            <iframe
                ref={iframeRef}
                title={t('agent.widgetFrameTitle', { language: language ?? '' }).trim()}
                sandbox={WIDGET_SANDBOX_FLAGS}
                srcDoc={srcDoc}
                onLoad={onFrameLoad}
                referrerPolicy="no-referrer"
                // No powerful feature is delegated to the widget.
                allow=""
                className="block w-full border-0"
                // A widget that failed to render this input stays loaded, hidden, to render the next one.
                style={{ height, display: renderFailed ? 'none' : undefined }}
                data-widget-url={url}
            />
            {pendingLink && (
                <div
                    ref={linkBarRef}
                    role="alertdialog"
                    aria-label={t('agent.widgetOpenLinkTitle')}
                    aria-describedby={linkUrlId}
                    className="mt-1 flex flex-wrap items-center gap-2 whitespace-normal rounded border border-attention bg-attention p-2 text-sm text-attention"
                >
                    <span>{t('agent.widgetOpenLinkPrompt')}</span>
                    <code id={linkUrlId} className="min-w-0 flex-1 break-all text-foreground" dir="ltr">
                        {pendingLink}
                    </code>
                    <Button ref={cancelLinkRef} size="sm" variant="outline" onClick={() => answerLink(false)}>
                        {t('agent.widgetOpenLinkCancel')}
                    </Button>
                    <Button
                        size="sm"
                        onClick={() => {
                            if (Date.now() - linkShownAtRef.current < WIDGET_LINK_CONFIRM_DELAY_MS) return;
                            answerLink(true);
                        }}
                    >
                        {t('agent.widgetOpenLinkConfirm')}
                    </Button>
                </div>
            )}
        </div>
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
