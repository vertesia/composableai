import { describe, expect, it, vi } from 'vitest';
import {
    handleWidgetMessage,
    reportedMethod,
    safeLinkUrl,
    toolInputNotification,
    WIDGET_BRIDGE_PROTOCOL_VERSION,
    WIDGET_MAX_HEIGHT,
    type WidgetBridgeHost,
} from './widgetSandboxBridge';

const widgetUrl = 'https://tools.example.test/widgets/map.js';

function makeHost(): WidgetBridgeHost {
    return {
        widgetUrl,
        hostContext: () => ({ theme: 'dark', locale: 'en' }),
        openLink: vi.fn(async () => true),
        onSizeChanged: vi.fn(),
        onInitialized: vi.fn(),
        onLog: vi.fn(),
    };
}

describe('handleWidgetMessage', () => {
    it('answers ui/initialize with the protocol version, capabilities and host context', () => {
        const host = makeHost();
        const { response, audit } = handleWidgetMessage(
            { jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: { protocolVersion: '2026-01-26' } },
            host,
        );
        expect(response).toEqual({
            jsonrpc: '2.0',
            id: 1,
            result: {
                protocolVersion: WIDGET_BRIDGE_PROTOCOL_VERSION,
                hostInfo: { name: 'vertesia-studio', version: WIDGET_BRIDGE_PROTOCOL_VERSION },
                hostCapabilities: { openLinks: {} },
                hostContext: { theme: 'dark', locale: 'en' },
            },
        });
        expect(audit).toEqual({ widgetUrl, direction: 'in', method: 'ui/initialize', allowed: true });
    });

    it.each(['tools/call', 'resources/read', 'ui/message', 'ui/update-model-context', 'ui/request-display-mode'])(
        'refuses %s with method-not-found and audits the refusal',
        (method) => {
            const host = makeHost();
            const { response, audit } = handleWidgetMessage({ jsonrpc: '2.0', id: 'a', method, params: {} }, host);
            expect(response).toEqual({
                jsonrpc: '2.0',
                id: 'a',
                error: { code: -32601, message: `Method not allowed: ${method}` },
            });
            expect(audit).toMatchObject({ method, allowed: false });
            expect(host.openLink).not.toHaveBeenCalled();
        },
    );

    it('asks the host to open an https link, and answers once the user has agreed', async () => {
        const host = makeHost();
        const { response, deferred } = handleWidgetMessage(
            { jsonrpc: '2.0', id: 2, method: 'ui/open-link', params: { url: 'https://example.test/a?b=c' } },
            host,
        );
        expect(host.openLink).toHaveBeenCalledWith('https://example.test/a?b=c');
        expect(response).toBeUndefined();
        expect((await deferred)?.response).toEqual({ jsonrpc: '2.0', id: 2, result: {} });
    });

    it('answers an error, and audits a refusal, when the user declines the link', async () => {
        const host = { ...makeHost(), openLink: vi.fn(async () => false) };
        const { deferred } = handleWidgetMessage(
            { jsonrpc: '2.0', id: 3, method: 'ui/open-link', params: { url: 'https://example.test/' } },
            host,
        );
        const answered = await deferred;
        expect(answered?.response).toMatchObject({ id: 3, error: { code: -32000 } });
        expect(answered?.audit).toMatchObject({ allowed: false, reason: 'declined' });
    });

    it.each(['javascript:alert(1)', 'data:text/html,<script>1</script>', 'not a url', 42])(
        'refuses to open %s',
        (url) => {
            const host = makeHost();
            const { response, audit } = handleWidgetMessage(
                { jsonrpc: '2.0', id: 3, method: 'ui/open-link', params: { url } },
                host,
            );
            expect(host.openLink).not.toHaveBeenCalled();
            expect(response?.error?.code).toBe(-32602);
            expect(audit.allowed).toBe(false);
        },
    );

    it('applies a size change, capped at the maximum height', () => {
        const host = makeHost();
        handleWidgetMessage(
            { jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { width: 300, height: 120.4 } },
            host,
        );
        expect(host.onSizeChanged).toHaveBeenLastCalledWith({ width: 300, height: 121 });
        handleWidgetMessage({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 1e9 } }, host);
        expect(host.onSizeChanged).toHaveBeenLastCalledWith({ width: undefined, height: WIDGET_MAX_HEIGHT });
    });

    it('ignores an invalid size', () => {
        const host = makeHost();
        const { audit } = handleWidgetMessage(
            { jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: -1 } },
            host,
        );
        expect(host.onSizeChanged).not.toHaveBeenCalled();
        expect(audit.allowed).toBe(false);
    });

    it('reports initialization and log notifications to the host', () => {
        const host = makeHost();
        handleWidgetMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} }, host);
        handleWidgetMessage(
            { jsonrpc: '2.0', method: 'notifications/message', params: { level: 'error', data: 'boom' } },
            host,
        );
        expect(host.onInitialized).toHaveBeenCalledOnce();
        expect(host.onLog).toHaveBeenCalledWith('error', 'boom');
    });

    it('audits and drops an unknown notification', () => {
        const host = makeHost();
        const { response, audit } = handleWidgetMessage({ jsonrpc: '2.0', method: 'ui/anything' }, host);
        expect(response).toBeUndefined();
        expect(audit).toMatchObject({ method: 'ui/anything', allowed: false });
    });

    it('answers a malformed request that has an id with invalid-request, and drops one without', () => {
        const host = makeHost();
        expect(handleWidgetMessage({ id: 7, method: 'ui/initialize' }, host).response).toEqual({
            jsonrpc: '2.0',
            id: 7,
            error: { code: -32600, message: 'Invalid request' },
        });
        const outcome = handleWidgetMessage('hello', host);
        expect(outcome.response).toBeUndefined();
        expect(outcome.audit).toMatchObject({ method: 'invalid', allowed: false });
    });
});

describe('safeLinkUrl', () => {
    it('accepts only http and https URLs', () => {
        expect(safeLinkUrl('http://example.test/')).toBe('http://example.test/');
        expect(safeLinkUrl('https://example.test')).toBe('https://example.test/');
        expect(safeLinkUrl('JAVASCRIPT:alert(1)')).toBeUndefined();
        expect(safeLinkUrl('blob:https://example.test/x')).toBeUndefined();
    });
});

describe('toolInputNotification', () => {
    it('carries the code block as MCP Apps tool input arguments', () => {
        expect(toolInputNotification('{"a":1}', 'map')).toEqual({
            jsonrpc: '2.0',
            method: 'ui/notifications/tool-input',
            params: { arguments: { code: '{"a":1}', language: 'map' } },
        });
    });
});

describe('reportedMethod', () => {
    it('keeps a method the bridge knows and replaces any other with a fixed label', () => {
        expect(reportedMethod('ui/open-link')).toBe('ui/open-link');
        expect(reportedMethod('tools/call')).toBe('tools/call');
        expect(reportedMethod('secret: ghp_abc')).toBe('unrecognized');
    });
});
