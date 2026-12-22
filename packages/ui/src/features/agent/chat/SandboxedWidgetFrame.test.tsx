import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    SandboxedWidgetFrame,
    WIDGET_INITIAL_HEIGHT_PX,
    WIDGET_INITIALIZE_TIMEOUT_MS,
    WIDGET_LINK_CONFIRM_DELAY_MS,
    WIDGET_MESSAGES_PER_SECOND,
    WIDGET_SANDBOX_FLAGS,
} from './SandboxedWidgetFrame';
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
        expect(posted).toHaveBeenCalledWith(
            {
                jsonrpc: '2.0',
                method: 'ui/notifications/tool-input',
                params: { arguments: { code: '{"a":1}', language: 'map' }, revision: 1 },
            },
            '*',
        );
    });

    it('resends the code block when it changes while streaming', () => {
        const { posted, fromWidget, rerender } = renderFrame('{"a"');
        fromWidget({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
        rerender(<SandboxedWidgetFrame url={url} code='{"a":2}' language="map" onAudit={() => undefined} />);
        expect(posted).toHaveBeenLastCalledWith(
            expect.objectContaining({ params: { arguments: { code: '{"a":2}', language: 'map' }, revision: 2 } }),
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

    const openLink = (id: number, link = 'https://example.test/') => ({
        jsonrpc: '2.0',
        id,
        method: 'ui/open-link',
        params: { url: link },
    });

    it('opens a link only once the user confirms it in the host bar, which shows the URL', async () => {
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const { iframe, posted, fromWidget } = renderFrame();
        // The user clicked a link in the widget, so the widget has the focus.
        iframe.focus();
        fromWidget(openLink(2, 'https://example.test/page'));
        expect(open).not.toHaveBeenCalled();
        expect(posted).not.toHaveBeenCalled();
        expect(screen.getByRole('alertdialog').textContent).toContain('https://example.test/page');
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
        // A click that lands as the bar appears is ignored.
        fireEvent.click(screen.getByRole('button', { name: 'Open link' }));
        expect(open).not.toHaveBeenCalled();
        vi.spyOn(Date, 'now').mockReturnValue(Date.now() + WIDGET_LINK_CONFIRM_DELAY_MS);
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Open link' }));
        });
        expect(open).toHaveBeenCalledWith('https://example.test/page', '_blank', 'noopener,noreferrer');
        expect(posted).toHaveBeenCalledWith({ jsonrpc: '2.0', id: 2, result: {} }, '*');
        expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('answers an error and opens nothing when the user cancels', async () => {
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const { posted, fromWidget, audit } = renderFrame();
        fromWidget(openLink(2));
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        });
        expect(open).not.toHaveBeenCalled();
        expect(posted).toHaveBeenCalledWith(expect.objectContaining({ id: 2, error: expect.anything() }), '*');
        expect(audit.at(-1)).toMatchObject({ method: 'ui/open-link', allowed: false });
    });

    it('names the destination URL in the prompt for assistive technology', () => {
        const { fromWidget } = renderFrame();
        fromWidget(openLink(2, 'https://example.test/described'));
        const bar = screen.getByRole('alertdialog');
        // Inside the code block's <pre>, the bar resets whitespace so a long URL wraps.
        expect(bar.className).toContain('whitespace-normal');
        const described = document.getElementById(bar.getAttribute('aria-describedby') ?? '');
        expect(described?.textContent).toBe('https://example.test/described');
    });

    it('keeps the frame size while the link bar waits, so the widget cannot move its buttons', async () => {
        const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
        const { iframe, fromWidget } = renderFrame();
        fromWidget({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 100 } });
        await nextFrame();
        fromWidget(openLink(2));
        fromWidget({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 300 } });
        await nextFrame();
        expect(iframe.style.height).toBe('100px');
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        });
        expect(iframe.style.height).toBe('300px');
    });

    it('shows the code block when the widget never reports that it started', () => {
        vi.useFakeTimers();
        try {
            const { container } = renderFrame();
            act(() => {
                vi.advanceTimersByTime(WIDGET_INITIALIZE_TIMEOUT_MS);
            });
            expect(container.querySelector('iframe')).toBeNull();
            expect(container.querySelector('pre code')?.textContent).toBe('{"a":1}');
        } finally {
            vi.useRealTimers();
        }
    });

    it('resends the current theme once the widget has started, in case it changed while loading', () => {
        const { posted, fromWidget } = renderFrame();
        fromWidget({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
        expect(posted).toHaveBeenCalledWith(
            expect.objectContaining({ method: 'ui/notifications/host-context-changed', params: { theme: 'light' } }),
            '*',
        );
    });

    it('takes the focus only from the widget that asked, never from where the user is typing', () => {
        const { fromWidget } = renderFrame();
        const composer = document.createElement('textarea');
        document.body.append(composer);
        try {
            composer.focus();
            fromWidget(openLink(2));
            expect(screen.getByRole('alertdialog')).toBeDefined();
            expect(document.activeElement).toBe(composer);
        } finally {
            composer.remove();
        }
    });

    it('starts with a usable height and ignores a zero size report', async () => {
        const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
        const { iframe, fromWidget } = renderFrame();
        expect(iframe.style.height).toBe(`${WIDGET_INITIAL_HEIGHT_PX}px`);
        fromWidget({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 0 } });
        await nextFrame();
        expect(iframe.style.height).toBe(`${WIDGET_INITIAL_HEIGHT_PX}px`);
    });

    it('returns the focus to the widget when the prompt closes', async () => {
        const { iframe, fromWidget } = renderFrame();
        iframe.focus();
        fromWidget(openLink(2));
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        });
        expect(document.activeElement).toBe(iframe);
    });

    it('keeps the last size report even past the message budget', async () => {
        const { iframe, fromWidget } = renderFrame();
        for (let i = 0; i < WIDGET_MESSAGES_PER_SECOND + 5; i++) {
            fromWidget({ jsonrpc: '2.0', id: i, method: 'tools/call', params: {} });
        }
        fromWidget({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 321 } });
        await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
        expect(iframe.style.height).toBe('321px');
    });

    const renderError = (revision: number) => ({
        jsonrpc: '2.0',
        method: 'notifications/message',
        params: { level: 'error', data: { stage: 'render', revision } },
    });
    const initialized = { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} };

    it('shows the code block when the widget fails to render this input, and retries with newer input', () => {
        const { container, iframe, fromWidget, rerender } = renderFrame('{"a"');
        fromWidget(initialized);
        fromWidget(renderError(1));
        expect(container.querySelector('pre code')?.textContent).toBe('{"a"');
        expect(iframe.style.display).toBe('none');
        rerender(<SandboxedWidgetFrame url={url} code='{"a":2}' language="map" />);
        expect(container.querySelector('pre')).toBeNull();
        expect(container.querySelector('iframe')?.style.display).toBe('');
    });

    it('declines a pending link prompt when a render error hides the widget', async () => {
        const { posted, fromWidget } = renderFrame('{"a"');
        fromWidget(initialized);
        fromWidget(openLink(2));
        expect(screen.getByRole('alertdialog')).toBeDefined();
        fromWidget(renderError(1));
        // The declined request is answered once its promise settles.
        await act(async () => {});
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(posted).toHaveBeenCalledWith(expect.objectContaining({ id: 2, error: expect.anything() }), '*');
    });

    it('declines a link request from a widget hidden by a render error, and accepts one again on newer input', async () => {
        const { posted, fromWidget, rerender } = renderFrame('{"a"');
        fromWidget(initialized);
        fromWidget(renderError(1));
        fromWidget(openLink(2));
        await act(async () => {});
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(posted).toHaveBeenCalledWith(expect.objectContaining({ id: 2, error: expect.anything() }), '*');
        rerender(<SandboxedWidgetFrame url={url} code='{"a":2}' language="map" />);
        fromWidget(openLink(3));
        expect(screen.getByRole('alertdialog')).toBeDefined();
    });

    it('ignores a render error about an input older than the latest', () => {
        const { container, iframe, fromWidget, rerender } = renderFrame('{"a"');
        fromWidget(initialized);
        rerender(<SandboxedWidgetFrame url={url} code='{"a":2}' language="map" />);
        // The error about revision 1 arrives after revision 2 was sent.
        fromWidget(renderError(1));
        expect(container.querySelector('pre')).toBeNull();
        expect(iframe.style.display).toBe('');
    });

    it('counts malformed size reports against the message budget', () => {
        const { audit, fromWidget } = renderFrame();
        for (let i = 0; i < WIDGET_MESSAGES_PER_SECOND + 5; i++) {
            fromWidget({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 'tall' } });
        }
        expect(audit.filter((event) => event.method === 'throttled')).toHaveLength(1);
    });

    it('declines a second link while one is waiting for the user', async () => {
        const { posted, fromWidget } = renderFrame();
        fromWidget(openLink(2, 'https://example.test/one'));
        fromWidget(openLink(3, 'https://example.test/two'));
        await act(async () => {});
        expect(posted).toHaveBeenCalledWith(expect.objectContaining({ id: 3, error: expect.anything() }), '*');
        expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
        expect(screen.getByRole('alertdialog').textContent).toContain('https://example.test/one');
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
