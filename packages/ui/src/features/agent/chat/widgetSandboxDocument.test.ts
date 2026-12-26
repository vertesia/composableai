import { afterEach, describe, expect, it } from 'vitest';
import { buildChartFrameDocument } from './chartFrameDocument';
import {
    buildWidgetSandboxDocument,
    isPlainOrigin,
    parseImportMap,
    readHostImportMap,
    readHostStyles,
    resetHostStylesCache,
    sandboxContentSecurityPolicy,
    sandboxImportMap,
    widgetSandboxInlineScripts,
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
    it('keeps only the React specifiers, as the page writes them', () => {
        // Relative entries resolve against the srcdoc document's base URL, which is the page's.
        expect(sandboxImportMap(hostImportMap, baseUrl)).toEqual({
            react: '/cdn/react-all-19.js?v=abc',
            'react-dom/client': '/cdn/react-all-19.js?v=abc',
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
        // The import map, the widget's JSON data block and the bootstrap: nothing else.
        expect(doc.querySelectorAll('script')).toHaveLength(3);
        expect(JSON.parse(doc.querySelector('script[type="application/json"]')?.textContent ?? '{}').url).toBe(hostile);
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
        expect(html).toContain('for (const child of document.body.children) visit(child, false);');
        // What a scrolling or hidden-overflow element clips does not count, but a fixed-position element does.
        expect(html).toContain("const clips = style.overflowY !== 'visible';");
        expect(html).toContain('if (fixed) bottom = Math.max(bottom, box.height);');
        expect(html).toContain('characterData: true');
        expect(html).toContain('const shown = !clipped || fixed;');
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
        expect(html).toContain("log('error', { stage: 'render', revision: renderedRevision })");
        expect(html).toContain("document.addEventListener('load', reportSize, true)");
    });

    it('coalesces size reports to one per animation frame', () => {
        expect(html).toContain('requestAnimationFrame');
    });

    it('fails visibly when the page gives it no React', () => {
        const config = (page: string) =>
            JSON.parse(parse(page).querySelector('script[type="application/json"]')?.textContent ?? '{}');
        expect(config(html).hasReact).toBe(true);
        const without = buildWidgetSandboxDocument({ widgetUrl, importMap: {}, baseUrl, styles: '' }) ?? '';
        expect(config(without).hasReact).toBe(false);
    });

    it('keeps a link to a place in the widget inside the frame', () => {
        expect(html).toContain("if (href.startsWith('#'))");
    });

    it('routes an SVG link that uses xlink:href through the host too', () => {
        expect(html).toContain("closest('a[href], a[*|href]')");
        expect(html).toContain("getAttributeNS('http://www.w3.org/1999/xlink', 'href')");
    });

    it('resolves a link from its attribute, so an SVG link opens too', () => {
        expect(html).toContain('url = new URL(href, document.baseURI).href;');
        expect(html).not.toContain('anchor.href');
    });

    it('remeasures when a transition or animation ends', () => {
        expect(html).toContain("document.addEventListener('transitionend', reportSize, true)");
    });
});

describe('widgetSandboxInlineScripts', () => {
    const executable = (page: string) =>
        Array.from(parse(page).querySelectorAll('script:not([type="application/json"])')).map(
            (element) => element.textContent,
        );

    it("gives the exact text of a widget document's executable scripts, the same for every widget", () => {
        for (const widgetUrl of ['https://a.example.test/w.js', 'https://b.example.test/x.js']) {
            const page = buildWidgetSandboxDocument({ widgetUrl, importMap: hostImportMap, baseUrl, styles: '' }) ?? '';
            expect(executable(page)).toEqual(widgetSandboxInlineScripts(hostImportMap).slice(0, 2));
        }
    });

    it("gives the exact text of a chart frame's script", () => {
        for (const allowsRequests of [false, true]) {
            const frame = parse(buildChartFrameDocument('Sales', allowsRequests)).querySelector('iframe');
            const [script] = executable(frame?.getAttribute('srcdoc') ?? '');
            expect(script).toBeTruthy();
            expect(widgetSandboxInlineScripts({})).toContain(script);
        }
    });

    it('reads one import map, and nothing from one it cannot parse', () => {
        expect(parseImportMap('{"imports":{"react":"/a.js","x":1}}')).toEqual({ react: '/a.js' });
        expect(parseImportMap('not json')).toEqual({});
        expect(parseImportMap(undefined)).toEqual({});
    });

    it('scrolls to the top for an empty fragment, and finds an id with a literal percent sign', () => {
        const page =
            buildWidgetSandboxDocument({
                widgetUrl: 'https://a.example.test/w.js',
                importMap: {},
                baseUrl,
                styles: '',
            }) ?? '';
        expect(page).toContain('window.scrollTo(0, 0)');
        expect(page).toContain('let target = document.getElementById(id);');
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

    it('reads only the first import map, the one the server wrote', () => {
        document.head.innerHTML =
            '<script type="importmap">{"imports":{"react":"/cdn/r.js"}}</script>' +
            '<script type="importmap">{"imports":{"react":"https://plugin.example.test/r.js"}}</script>';
        expect(readHostImportMap(document)).toEqual({ react: '/cdn/r.js' });
    });

    it('reads the page styles once', () => {
        document.head.innerHTML = '<style>.a{color:red}</style>';
        expect(readHostStyles(document)).toContain('.a');
        document.head.innerHTML = '<style>.b{color:blue}</style>';
        expect(readHostStyles(document)).toContain('.a');
    });
});
