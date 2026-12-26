import { CHART_FRAME_BOOTSTRAP } from './chartFrameDocument.js';
import { WIDGET_BRIDGE_PROTOCOL_VERSION } from './widgetSandboxBridge.js';

/*
 * The widget document's executable inline scripts, its import map and its bootstrap, must be ones the host
 * page's Content-Security-Policy allows: a `srcdoc` document inherits the page's policy, and its own policy
 * can only narrow it. Studio's policy allows inline scripts by hash, so both are fixed text the server can
 * compute from the page it renders, {@link widgetSandboxInlineScripts}. Nothing about one widget is written
 * into them: the widget URL travels in a JSON data block, which the browser does not run.
 *
 * This module imports nothing but constants, so a server can bundle it (`@vertesia/ui/widget-sandbox`).
 */

/**
 * The bare specifiers a sandboxed widget may import from the host's import map: React only. The widget
 * bundler leaves these external (`@vertesia/build-tools` widget compiler), so a widget built today needs
 * nothing else. `@vertesia/ui/session`, `firebase/auth` and the other shared libraries the Studio page maps
 * are deliberately not offered: in the page they are the live, signed-in instances.
 */
export const SANDBOX_IMPORT_SPECIFIERS = [
    'react',
    'react-dom',
    'react-dom/client',
    'react/jsx-runtime',
    'react/jsx-dev-runtime',
] as const;

export interface WidgetSandboxDocumentOptions {
    /** Absolute URL of the widget's ES module. */
    widgetUrl: string;
    /** The host page's import map entries; only {@link SANDBOX_IMPORT_SPECIFIERS} are copied. */
    importMap: Record<string, string>;
    /** The URL the import map's relative entries resolve against: the host page's URL. */
    baseUrl: string;
    /** CSS text for the widget document, so it renders with the host's Tailwind classes and tokens. */
    styles: string;
}

/** Whether a URL is one a module can be loaded from. */
function isHttpUrl(url: string): boolean {
    try {
        const { protocol } = new URL(url);
        return protocol === 'https:' || protocol === 'http:';
    } catch {
        return false;
    }
}

/**
 * Whether an origin is safe to write as one CSP source inside a double-quoted HTML attribute: scheme, host
 * name made of letters, digits, dots and hyphens, optional port. URL parsing alone allows characters such as
 * `"`, `;` or `,` in a host name, which would end the attribute or the directive.
 */
export function isPlainOrigin(origin: string): boolean {
    return /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(origin);
}

/** Text for a double-quoted HTML attribute value. */
function attributeText(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** JSON for an inline `<script>`: `<` is escaped so the text cannot close the script element. */
function scriptJson(value: unknown): string {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

/**
 * The React entries of the host import map, as the page writes them. A relative entry resolves against the
 * `srcdoc` document's base URL, which is the host page's, so it loads the same module as in the page; keeping
 * the text verbatim lets the server compute the import map's hash from the page alone. Entries that do not
 * resolve to an http(s) URL with a plain origin are left out.
 */
export function sandboxImportMap(importMap: Record<string, string>, baseUrl: string): Record<string, string> {
    const imports: Record<string, string> = {};
    for (const specifier of SANDBOX_IMPORT_SPECIFIERS) {
        const target = importMap[specifier];
        if (!target) continue;
        let resolved: URL;
        try {
            resolved = new URL(target, baseUrl);
        } catch {
            continue;
        }
        if (isHttpUrl(resolved.toString()) && isPlainOrigin(resolved.origin)) imports[specifier] = target;
    }
    return imports;
}

/** A base URL for checking import map entries where the page's own URL is not known (the server). */
const PLACEHOLDER_BASE_URL = 'https://host.invalid/';

/** The text of the widget document's import map. */
function importMapText(importMap: Record<string, string>): string {
    return scriptJson({ imports: sandboxImportMap(importMap, PLACEHOLDER_BASE_URL) });
}

/**
 * The entries of one `<script type="importmap">` text. The widget document uses the page's first import map
 * only: it is the one the server wrote, so the server hashes the same text the frame builds. A map a plugin
 * adds later cannot change it, and the browser gives the first map's entries precedence anyway.
 */
export function parseImportMap(text: string | undefined): Record<string, string> {
    const imports: Record<string, string> = {};
    try {
        const parsed = JSON.parse(text || '{}') as { imports?: Record<string, unknown> };
        for (const [specifier, url] of Object.entries(parsed.imports ?? {})) {
            if (typeof url === 'string') imports[specifier] = url;
        }
    } catch {
        // A malformed import map resolves nothing in the page either.
    }
    return imports;
}

/**
 * The executable inline scripts of the sandboxed frames on a page with this import map, as their exact text: the
 * import map and the bootstrap of every widget document, and the bootstrap of every chart. A host whose
 * Content-Security-Policy allows inline scripts by hash adds the hash of each; without them a sandboxed widget
 * never starts and shows its code block instead, and a chart shows an error.
 */
export function widgetSandboxInlineScripts(hostImportMap: Record<string, string>): string[] {
    return [importMapText(hostImportMap), WIDGET_SANDBOX_BOOTSTRAP, CHART_FRAME_BOOTSTRAP];
}

/** The id of the JSON data block that tells the bootstrap which widget to load. */
const WIDGET_CONFIG_ID = 'vertesia-widget-config';

/** Whether the import map gives the sandbox the React modules its bootstrap loads. */
export function hasSandboxReact(imports: Record<string, string>): boolean {
    return Boolean(imports.react && imports['react-dom/client']);
}

/** What the bootstrap reads from the widget document's JSON data block. */
interface WidgetSandboxConfig {
    url: string;
    hasReact: boolean;
}

/**
 * The Content-Security-Policy of the widget document. Scripts come only from the widget's origin and the
 * origins of the React modules; the inline import map and bootstrap need `'unsafe-inline'`, which grants
 * nothing more in a document whose only inline scripts are the two the host wrote. Nothing else may be
 * fetched (`connect-src 'none'`), framed, submitted or loaded as an image or font from the network. This is
 * MCP Apps' default policy for a view that declares no domains, with `'self'` dropped because the sandbox
 * has no origin of its own.
 *
 * The policy protects the host, not the code block: the widget provider receives the code block it renders.
 * Its origin may serve scripts, so a widget can encode data in a module request to that origin, or navigate
 * its own frame. The sandbox's boundary is the user's session and the host page, which the widget never
 * reaches.
 */
export function sandboxContentSecurityPolicy(scriptOrigins: string[]): string {
    return [
        "default-src 'none'",
        ['script-src', "'unsafe-inline'", ...scriptOrigins].join(' '),
        "style-src 'unsafe-inline'",
        'img-src data: blob:',
        'font-src data:',
        'media-src data: blob:',
        "connect-src 'none'",
        "frame-src 'none'",
        "object-src 'none'",
        "form-action 'none'",
        "base-uri 'none'",
    ].join('; ');
}

/**
 * The script the widget document runs: the view side of the bridge. It asks the host to initialize,
 * loads React and the widget module, renders the widget with each `ui/notifications/tool-input` the host
 * sends, reports its size, and routes link clicks through `ui/open-link` (the sandbox cannot open windows).
 */
export const WIDGET_SANDBOX_BOOTSTRAP = `
const config = JSON.parse(document.getElementById(${scriptJson(WIDGET_CONFIG_ID)}).textContent);
const WIDGET_URL = config.url;
const HAS_REACT = config.hasReact === true;
const PROTOCOL_VERSION = ${scriptJson(WIDGET_BRIDGE_PROTOCOL_VERSION)};
let nextId = 1;
const pending = new Map();
const send = (message) => window.parent.postMessage(message, '*');
const request = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    send({ jsonrpc: '2.0', id, method, params });
});
const notify = (method, params) => send({ jsonrpc: '2.0', method, params });
const log = (level, data) => notify('notifications/message', { level, data });
let input;
let revision;
let render;
function applyContext(context) {
    if (context && (context.theme === 'dark' || context.theme === 'light')) {
        document.documentElement.classList.toggle('dark', context.theme === 'dark');
        document.documentElement.style.colorScheme = context.theme;
    }
}
window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const message = event.data;
    if (!message || message.jsonrpc !== '2.0') return;
    if (message.method === undefined) {
        const call = pending.get(message.id);
        if (!call) return;
        pending.delete(message.id);
        if (message.error) call.reject(new Error(message.error.message));
        else call.resolve(message.result);
    } else if (message.method === 'ui/notifications/tool-input') {
        input = (message.params && message.params.arguments) || { code: '' };
        revision = message.params && message.params.revision;
        if (render) render();
    } else if (message.method === 'ui/notifications/host-context-changed') {
        applyContext(message.params);
    }
});
document.addEventListener('click', (event) => {
    // A click the widget handled itself (preventDefault) is not a request to open a link.
    if (event.defaultPrevented) return;
    // An SVG link may carry its destination as xlink:href (React's xlinkHref) rather than href.
    const anchor = event.target instanceof Element ? event.target.closest('a[href], a[*|href]') : null;
    if (!anchor) return;
    event.preventDefault();
    // A link to a place in the widget scrolls there. Its URL resolves against the host page's, so following it
    // would navigate the frame away, and the host would remove the widget.
    const href = anchor.getAttribute('href') || anchor.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
    if (href.startsWith('#')) {
        const id = href.slice(1);
        if (id === '' || id.toLowerCase() === 'top') {
            window.scrollTo(0, 0);
            return;
        }
        let target = document.getElementById(id);
        if (!target) {
            try {
                target = document.getElementById(decodeURIComponent(id));
            } catch {
                // An id with a literal '%' is not percent-encoded; it was looked up as written above.
            }
        }
        if (target) target.scrollIntoView();
        return;
    }
    // Resolved from the attribute: an SVG link's \`href\` property is an SVGAnimatedString, not a URL.
    let url;
    try {
        url = new URL(href, document.baseURI).href;
    } catch {
        return;
    }
    request('ui/open-link', { url }).catch((err) => log('warning', String(err && err.message)));
});
window.vertesiaWidgetHost = { openLink: (url) => request('ui/open-link', { url: String(url) }) };
try {
    const init = await request('ui/initialize', {
        protocolVersion: PROTOCOL_VERSION,
        appInfo: { name: WIDGET_URL, version: PROTOCOL_VERSION },
        appCapabilities: {},
    });
    applyContext(init && init.hostContext);
    if (!HAS_REACT) {
        throw new Error('This page does not provide React to sandboxed widgets (no import map entry for react)');
    }
    const [React, ReactDOMClient, widget] = await Promise.all([
        import('react'),
        import('react-dom/client'),
        import(WIDGET_URL),
    ]);
    const createElement = React.createElement || React.default.createElement;
    const createRoot = ReactDOMClient.createRoot || ReactDOMClient.default.createRoot;
    const Widget = widget.default;
    // A function component, or an object component type such as React.memo(...) or React.forwardRef(...).
    const isComponent = typeof Widget === 'function'
        || (Widget !== null && typeof Widget === 'object' && '$$typeof' in Widget);
    if (!isComponent) throw new Error('The widget module has no default export');
    const container = document.getElementById('root');
    // React reports a widget that throws while rendering here, not to the try/catch around the first render,
    // which only schedules the work. The host shows the code block, and renders again when newer input arrives:
    // a code block still streaming in can fail to parse until it is complete.
    // The error names the input revision being rendered, so the host can tell it from newer input.
    let renderedRevision;
    const root = createRoot(container, {
        onUncaughtError: () => log('error', { stage: 'render', revision: renderedRevision }),
    });
    render = () => {
        if (!input) return;
        renderedRevision = revision;
        root.render(createElement(Widget, { code: input.code, language: input.language }));
    };
    render();
    // The content's own extent: the bottom of everything rendered in the body, portals and absolutely positioned
    // elements included. The document's scroll height never drops below the iframe's viewport, so a widget
    // measured that way could grow but never shrink. What an element clips (a scrolling table, an overflow:hidden
    // box) is not measured: the clipping element's own box bounds it. Reports are coalesced to one per animation frame.
    const measure = () => {
        let bottom = 0;
        let right = 0;
        // A fixed-position element (a menu, a dialog) escapes the clipping of its ancestors, so it is measured even
        // inside a clipping element, and so is what it holds.
        // The height only follows vertical clipping: a container that clips only horizontally (overflow-x: clip) still
        // shows its content's full height.
        const visit = (element, clipped) => {
            const style = getComputedStyle(element);
            const fixed = style.position === 'fixed';
            const shown = !clipped || fixed;
            if (shown) {
                const box = element.getBoundingClientRect();
                if (box.width !== 0 || box.height !== 0) {
                    bottom = Math.max(bottom, box.bottom + window.scrollY);
                    right = Math.max(right, box.right + window.scrollX);
                    // A fixed panel anchored to the bottom reports the viewport's edge: the frame needs its whole height.
                    if (fixed) bottom = Math.max(bottom, box.height);
                }
            }
            const clips = style.overflowY !== 'visible';
            for (const child of element.children) visit(child, !shown || clips);
        };
        for (const child of document.body.children) visit(child, false);
        notify('ui/notifications/size-changed', { width: Math.ceil(right), height: Math.ceil(bottom) });
    };
    let sizeFrame;
    const reportSize = () => {
        if (sizeFrame === undefined) sizeFrame = requestAnimationFrame(() => { sizeFrame = undefined; measure(); });
    };
    const resizes = new ResizeObserver(reportSize);
    resizes.observe(document.body);
    resizes.observe(container);
    new MutationObserver(reportSize).observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        // A text update in a positioned panel can grow it without resizing an observed element.
        characterData: true,
    });
    // An image or other resource that finishes loading can change the extent without resizing an observed element.
    document.addEventListener('load', reportSize, true);
    // A transition or animation can move positioned content without resizing an observed element.
    document.addEventListener('transitionend', reportSize, true);
    document.addEventListener('animationend', reportSize, true);
    reportSize();
    notify('ui/notifications/initialized', {});
} catch (err) {
    log('error', 'Widget failed to load: ' + String(err && err.message ? err.message : err));
}
`;

/**
 * The HTML document a sandboxed widget runs in, for an iframe's `srcdoc`. Returns undefined when the widget
 * URL is not an http(s) URL with a plain origin. The page scrolls inside the frame, so a widget taller than
 * the host's height cap stays reachable.
 */
export function buildWidgetSandboxDocument(options: WidgetSandboxDocumentOptions): string | undefined {
    if (!isHttpUrl(options.widgetUrl)) return undefined;
    const widgetOrigin = new URL(options.widgetUrl).origin;
    if (!isPlainOrigin(widgetOrigin)) return undefined;
    const imports = sandboxImportMap(options.importMap, options.baseUrl);
    const config: WidgetSandboxConfig = { url: options.widgetUrl, hasReact: hasSandboxReact(imports) };
    const scriptOrigins = new Set<string>([widgetOrigin]);
    for (const url of Object.values(imports)) scriptOrigins.add(new URL(url, options.baseUrl).origin);
    // A `</style>` in the host CSS would end the element early; CSS has no other use for that sequence.
    const styles = options.styles.replace(/<\/style/gi, '<\\/style');
    return [
        '<!DOCTYPE html>',
        '<html><head><meta charset="utf-8">',
        `<meta http-equiv="Content-Security-Policy" content="${attributeText(sandboxContentSecurityPolicy([...scriptOrigins]))}">`,
        '<meta name="referrer" content="no-referrer">',
        `<style>${styles}\nhtml,body{margin:0;background:transparent}html{overflow-x:hidden;overflow-y:auto}</style>`,
        `<script type="importmap">${importMapText(options.importMap)}</script>`,
        '</head><body><div id="root"></div>',
        `<script type="application/json" id="${WIDGET_CONFIG_ID}">${scriptJson(config)}</script>`,
        `<script type="module">${WIDGET_SANDBOX_BOOTSTRAP}</script>`,
        '</body></html>',
    ].join('\n');
}

/** The host page's import map, read from its first `<script type="importmap">` element (see {@link parseImportMap}). */
export function readHostImportMap(doc: Document): Record<string, string> {
    return parseImportMap(doc.querySelector('script[type="importmap"]')?.textContent ?? undefined);
}

let cachedHostStyles: string | undefined;

/**
 * The CSS text of the host page's same-origin stylesheets, read once. The sandbox cannot load them itself:
 * its opaque origin makes every request cross-origin, and Studio's own assets carry
 * `Cross-Origin-Resource-Policy: same-site`.
 */
export function readHostStyles(doc: Document): string {
    if (cachedHostStyles !== undefined) return cachedHostStyles;
    const parts: string[] = [];
    for (const sheet of Array.from(doc.styleSheets)) {
        try {
            for (const rule of Array.from(sheet.cssRules)) parts.push(rule.cssText);
        } catch {
            // A cross-origin stylesheet's rules cannot be read; the widget renders without them.
        }
    }
    cachedHostStyles = parts.join('\n');
    return cachedHostStyles;
}

/** For tests: forget the styles read by {@link readHostStyles}. */
export function resetHostStylesCache() {
    cachedHostStyles = undefined;
}
