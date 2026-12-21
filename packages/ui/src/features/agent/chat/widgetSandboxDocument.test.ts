import { afterEach, describe, expect, it } from 'vitest';
import {
    buildWidgetSandboxDocument,
    isPlainOrigin,
    readHostImportMap,
    readHostStyles,
    resetHostStylesCache,
    sandboxContentSecurityPolicy,
    sandboxImportMap,
} from './widgetSandboxDocument';

const baseUrl = 'https://studio.example.test/agents/run/1';
const hostImportMap = {
    react: '/cdn/react-all-19.js?v=abc',
    'react-dom/client': '/cdn/react-all-19.js?v=abc',
    'react/jsx-runtime': 'https://cdn.example.test/jsx-runtime.js',
    '@vertesia/ui/session': '/libs/session-123.js',
    'firebase/auth': '/libs/firebase-auth-123.js',
};

function parse(html: string): Document {
    return new DOMParser().parseFromString(html, 'text/html');
}

function cspOf(doc: Document): string {
    return doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '';
}

describe('sandboxImportMap', () => {
    it('keeps only the React specifiers, made absolute', () => {
        expect(sandboxImportMap(hostImportMap, baseUrl)).toEqual({
            react: 'https://studio.example.test/cdn/react-all-19.js?v=abc',
            'react-dom/client': 'https://studio.example.test/cdn/react-all-19.js?v=abc',
            'react/jsx-runtime': 'https://cdn.example.test/jsx-runtime.js',
        });
    });
});

describe('buildWidgetSandboxDocument', () => {
    const widgetUrl = 'https://tools.example.test/widgets/map.js';

    it('refuses a non-http widget URL', () => {
        expect(
            buildWidgetSandboxDocument({ widgetUrl: 'javascript:alert(1)', importMap: {}, baseUrl, styles: '' }),
        ).toBeUndefined();
    });

    it('does not offer the page session or Firebase modules to the widget', () => {
        const html = buildWidgetSandboxDocument({ widgetUrl, importMap: hostImportMap, baseUrl, styles: '' });
        const doc = parse(html ?? '');
        const importMap = JSON.parse(doc.querySelector('script[type="importmap"]')?.textContent ?? '{}');
        expect(Object.keys(importMap.imports).sort()).toEqual(['react', 'react-dom/client', 'react/jsx-runtime']);
        expect(html).not.toContain('/libs/');
    });

    it('allows scripts only from the widget and React origins, and no network access', () => {
        const doc = parse(
            buildWidgetSandboxDocument({ widgetUrl, importMap: hostImportMap, baseUrl, styles: '' }) ?? '',
        );
        const csp = cspOf(doc);
        expect(csp).toContain("default-src 'none'");
        expect(csp).toContain(
            "script-src 'unsafe-inline' https://tools.example.test https://studio.example.test https://cdn.example.test",
        );
        expect(csp).toContain("connect-src 'none'");
        expect(csp).toContain("form-action 'none'");
        expect(csp).toContain("base-uri 'none'");
    });

    it('puts the CSP before any script, and the import map before the module script', () => {
        const html = buildWidgetSandboxDocument({ widgetUrl, importMap: hostImportMap, baseUrl, styles: '' }) ?? '';
        const csp = html.indexOf('Content-Security-Policy');
        const importMap = html.indexOf('type="importmap"');
        const module = html.indexOf('type="module"');
        expect(csp).toBeGreaterThan(-1);
        expect(csp).toBeLessThan(importMap);
        expect(importMap).toBeLessThan(module);
    });

    it('cannot be broken out of by a widget URL or host CSS that closes its element', () => {
        const hostile = 'https://tools.example.test/w.js?</script><script>alert(1)</script>';
        const html =
            buildWidgetSandboxDocument({
                widgetUrl: hostile,
                importMap: {},
                baseUrl,
                styles: 'a{}</style><script>alert(2)</script>',
            }) ?? '';
        const doc = parse(html);
        // The CSP meta, the import map and the bootstrap: nothing else.
        expect(doc.querySelectorAll('script')).toHaveLength(2);
        expect(doc.querySelectorAll('style')).toHaveLength(1);
    });

    it('refuses a widget whose origin is not one plain CSP source', () => {
        for (const widget of ['https://a";b.example.test/w.js', 'https://a;b.example.test/w.js']) {
            expect(buildWidgetSandboxDocument({ widgetUrl: widget, importMap: {}, baseUrl, styles: '' })).toBe(
                undefined,
            );
        }
        expect(isPlainOrigin('https://tools.example.test:8443')).toBe(true);
        expect(isPlainOrigin('https://a,b.example.test')).toBe(false);
    });

    it('accepts object component types such as React.memo and React.forwardRef', () => {
        const html = buildWidgetSandboxDocument({ widgetUrl, importMap: {}, baseUrl, styles: '' }) ?? '';
        expect(html).toContain("'$$typeof' in Widget");
    });

    it('measures the rendered content, and lets a widget taller than the cap scroll', () => {
        const html = buildWidgetSandboxDocument({ widgetUrl, importMap: {}, baseUrl, styles: '' }) ?? '';
        expect(html).toContain("document.body.querySelectorAll('*')");
        expect(html).not.toContain('document.documentElement.scrollHeight');
        expect(html).toContain('overflow-y:auto');
    });
});

describe('the bootstrap', () => {
    const widgetUrl = 'https://tools.example.test/widgets/map.js';
    const html = buildWidgetSandboxDocument({ widgetUrl, importMap: hostImportMap, baseUrl, styles: '' }) ?? '';

    it('leaves a link click the widget handled itself alone', () => {
        expect(html).toContain('if (event.defaultPrevented) return;');
    });

    it('reports its own version in ui/initialize', () => {
        expect(html).toContain('appInfo: { name: WIDGET_URL, version: PROTOCOL_VERSION }');
    });

    it('reports a widget that throws while rendering, so the host shows the code block', () => {
        expect(html).toContain("onUncaughtError: () => log('error', { stage: 'render' })");
        expect(html).toContain("document.addEventListener('load', reportSize, true)");
    });

    it('coalesces size reports to one per animation frame', () => {
        expect(html).toContain('requestAnimationFrame');
    });

    it('fails visibly when the page gives it no React', () => {
        expect(html).toContain('const HAS_REACT = true;');
        const without = buildWidgetSandboxDocument({ widgetUrl, importMap: {}, baseUrl, styles: '' }) ?? '';
        expect(without).toContain('const HAS_REACT = false;');
    });
});

describe('sandboxContentSecurityPolicy', () => {
    it('does not grant self, which an opaque origin does not have', () => {
        expect(sandboxContentSecurityPolicy(['https://a.test'])).not.toContain("'self'");
    });
});

describe('host page readers', () => {
    afterEach(() => {
        document.head.innerHTML = '';
        resetHostStylesCache();
    });

    it('reads every import map of the page', () => {
        document.head.innerHTML =
            '<script type="importmap">{"imports":{"react":"/cdn/r.js"}}</script>' +
            '<script type="importmap">{bad json</script>';
        expect(readHostImportMap(document)).toEqual({ react: '/cdn/r.js' });
    });

    it('reads the page styles once', () => {
        document.head.innerHTML = '<style>.a{color:red}</style>';
        expect(readHostStyles(document)).toContain('.a');
        document.head.innerHTML = '<style>.b{color:blue}</style>';
        expect(readHostStyles(document)).toContain('.a');
    });
});
