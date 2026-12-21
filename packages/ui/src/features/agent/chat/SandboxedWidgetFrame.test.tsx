import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SandboxedWidgetFrame, WIDGET_MESSAGES_PER_SECOND, WIDGET_SANDBOX_FLAGS } from './SandboxedWidgetFrame';
import type { WidgetBridgeAuditEvent } from './widgetSandboxBridge';

const url = 'https://tools.example.test/widgets/map.js';

function renderFrame(code = '{"a":1}') {
    const audit: WidgetBridgeAuditEvent[] = [];
    const result = render(<SandboxedWidgetFrame url={url} code={code} language="map" onAudit={(e) => audit.push(e)} />);
    const iframe = result.container.querySelector('iframe');
    if (!iframe?.contentWindow) throw new Error('Expected the widget iframe to have a window');
    const frameWindow = iframe.contentWindow;
    const posted = vi.spyOn(frameWindow, 'postMessage').mockImplementation(() => undefined);
    const fromWidget = (data: unknown, source: Window | null = frameWindow) =>
        act(() => {
            window.dispatchEvent(new MessageEvent('message', { data, source }));
        });
    return { ...result, iframe, posted, fromWidget, audit };
}

describe('SandboxedWidgetFrame', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('runs the widget in a scripts-only sandbox, with no same-origin access', () => {
        const { iframe } = renderFrame();
        expect(WIDGET_SANDBOX_FLAGS).toBe('allow-scripts');
        expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
        expect(iframe.getAttribute('srcdoc')).toContain(JSON.stringify(url));
        expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    });

    it('serves ui/initialize and sends the code block only after the widget is initialized', () => {
        const { posted, fromWidget } = renderFrame();
        fromWidget({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: {} });
        expect(posted).toHaveBeenCalledTimes(1);
        expect(posted.mock.calls[0][0]).toMatchObject({ id: 1, result: { hostContext: { theme: 'light' } } });

        fromWidget({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
        expect(posted).toHaveBeenLastCalledWith(
            {
                jsonrpc: '2.0',
                method: 'ui/notifications/tool-input',
                params: { arguments: { code: '{"a":1}', language: 'map' } },
            },
            '*',
        );
    });

    it('resends the code block when it changes while streaming', () => {
        const { posted, fromWidget, rerender } = renderFrame('{"a"');
        fromWidget({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
        rerender(<SandboxedWidgetFrame url={url} code='{"a":2}' language="map" onAudit={() => undefined} />);
        expect(posted).toHaveBeenLastCalledWith(
            expect.objectContaining({ params: { arguments: { code: '{"a":2}', language: 'map' } } }),
            '*',
        );
    });

    it('ignores messages from any other window', () => {
        const { posted, fromWidget, audit } = renderFrame();
        fromWidget({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: {} }, window);
        expect(posted).not.toHaveBeenCalled();
        expect(audit).toEqual([]);
    });

    it('refuses tool calls from the widget and audits them', () => {
        const { posted, fromWidget, audit } = renderFrame();
        fromWidget({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'delete_document' } });
        expect(posted).toHaveBeenCalledWith(
            { jsonrpc: '2.0', id: 9, error: { code: -32601, message: 'Method not allowed: tools/call' } },
            '*',
        );
        expect(audit).toEqual([
            {
                widgetUrl: url,
                direction: 'in',
                method: 'tools/call',
                allowed: false,
                reason: 'method not in the host allowlist',
            },
        ]);
    });

    it('opens links in a new window without an opener when the widget has the focus', () => {
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const { iframe, fromWidget } = renderFrame();
        iframe.focus();
        fromWidget({ jsonrpc: '2.0', id: 2, method: 'ui/open-link', params: { url: 'https://example.test/' } });
        expect(open).toHaveBeenCalledWith('https://example.test/', '_blank', 'noopener,noreferrer');
    });

    it('does not open a link the user did not ask for from the widget', () => {
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const { fromWidget } = renderFrame();
        fromWidget({ jsonrpc: '2.0', id: 2, method: 'ui/open-link', params: { url: 'https://example.test/' } });
        expect(open).not.toHaveBeenCalled();
    });

    it('sizes the iframe from the widget, once per animation frame', async () => {
        const { iframe, fromWidget } = renderFrame();
        fromWidget({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 120 } });
        fromWidget({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 240 } });
        await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
        expect(iframe.style.height).toBe('240px');
    });

    it('drops messages past the per-second budget and audits the throttling once', () => {
        const { posted, fromWidget, audit } = renderFrame();
        for (let i = 0; i < WIDGET_MESSAGES_PER_SECOND + 10; i++) {
            fromWidget({ jsonrpc: '2.0', id: i, method: 'tools/call', params: {} });
        }
        // The requests past the budget are answered with an error, so the widget's calls do not hang.
        expect(posted).toHaveBeenCalledTimes(WIDGET_MESSAGES_PER_SECOND + 10);
        const refused = posted.mock.calls.slice(WIDGET_MESSAGES_PER_SECOND).map(([message]) => message);
        expect(refused.every((message: { error?: { code: number } }) => message.error?.code === -32000)).toBe(true);
        expect(audit.filter((event) => event.method === 'throttled')).toHaveLength(1);
    });

    it('revokes the bridge and removes the frame when the widget navigates it', () => {
        const { container, iframe, posted, fromWidget } = renderFrame();
        act(() => {
            iframe.dispatchEvent(new Event('load'));
        });
        expect(container.querySelector('iframe')).not.toBeNull();
        act(() => {
            iframe.dispatchEvent(new Event('load'));
        });
        fromWidget({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: {} });
        expect(posted).not.toHaveBeenCalled();
        expect(container.querySelector('iframe')).toBeNull();
    });

    it('shows the code block once the widget reports that it failed to load', () => {
        const { container, fromWidget } = renderFrame();
        fromWidget({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'error', data: 'x' } });
        expect(container.querySelector('iframe')).toBeNull();
        expect(container.querySelector('pre code')?.textContent).toBe('{"a":1}');
    });
});
