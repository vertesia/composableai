/*
 * The document of the sandboxed frame that draws a chart. This module imports nothing, so a server can bundle it
 * with widgetSandboxDocument.ts to compute the hash of the inline script.
 */

/**
 * The iframe `sandbox` flags: scripts only. Without `allow-same-origin` the document has an opaque origin, so an
 * expression in a chart reaches neither the page nor its storage and cookies. Without the other flags it cannot
 * open windows, navigate the page or submit forms. It can navigate itself: see {@link buildChartFrameDocument}.
 */
export const CHART_FRAME_SANDBOX_FLAGS = 'allow-scripts';

/** What the page posts to the frame's window, once, with the port that all later messages go through. */
export interface ChartFrameStart {
    /** The code of the frame (`@vertesia/ui/chart-frame`). */
    source: string;
}

/**
 * The only script written in the document, the same for every chart: a `srcdoc` document inherits the page's
 * Content-Security-Policy, which can allow it by its hash. The code of the frame comes from the page, because an
 * opaque origin can only load a script that its server shares with every origin. Compiling it needs
 * `'unsafe-eval'`, which Vega needs for its expressions anyway.
 */
export const CHART_FRAME_BOOTSTRAP = `
addEventListener('message', function start(event) {
    if (event.source !== window.parent.parent || !event.ports[0]) return;
    removeEventListener('message', start);
    new Function('chartFramePort', event.data.source)(event.ports[0]);
});
`;

const attributeText = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** The window that draws the chart, inside the frame of the page: see {@link buildChartFrameDocument}. */
export function chartWindow(frame: HTMLIFrameElement | null): Window | undefined {
    return frame?.contentWindow?.[0];
}

/**
 * The HTML of the frame, which `title` names: a document with nothing but a second frame, which draws the chart. A policy does not stop
 * its own document from navigating, and a URL can carry data away. It does decide where the frames in it go: here,
 * nowhere. The inner document inherits the policy.
 *
 * Until the user accepts an external URL, its policy allows no request at all. After that
 * it allows any, because an accepted URL can redirect to another host: which URLs load is then up to the checks
 * of vegaExternalContent.ts, which run in the frame.
 */
export function buildChartFrameDocument(title: string, allowsRequests: boolean): string {
    const hosts = allowsRequests ? ' https: http:' : '';
    const policy = [
        "default-src 'none'",
        "script-src 'unsafe-inline' 'unsafe-eval'",
        "style-src 'unsafe-inline'",
        `img-src data: blob:${hosts}`,
        `connect-src data:${hosts}`,
        "form-action 'none'",
        "base-uri 'none'",
    ].join('; ');
    // Vega places the text of a chart from left to right, whatever the direction of the page.
    const chart = [
        '<!DOCTYPE html>',
        '<html><head><meta charset="utf-8">',
        '<meta name="referrer" content="no-referrer">',
        '<style>html,body{margin:0;overflow:hidden;background:transparent}canvas,svg{display:block;direction:ltr}</style>',
        `</head><body><div id="root"></div><script>${CHART_FRAME_BOOTSTRAP}</script></body></html>`,
    ].join('\n');
    return [
        '<!DOCTYPE html>',
        '<html><head><meta charset="utf-8">',
        `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
        '<style>html,body{margin:0;height:100%}iframe{display:block;width:100%;height:100%;border:0}</style>',
        `</head><body><iframe title="${attributeText(title)}" sandbox="${CHART_FRAME_SANDBOX_FLAGS}"`,
        `srcdoc="${attributeText(chart)}"></iframe></body></html>`,
    ].join('\n');
}
