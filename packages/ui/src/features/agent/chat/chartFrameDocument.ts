/*
 * The document of the sandboxed frame that draws a chart. This module imports nothing, so a server can bundle it
 * with widgetSandboxDocument.ts to compute the hash of the inline script.
 */

/**
 * The iframe `sandbox` flags: scripts only. Without `allow-same-origin` the document has an opaque origin, so an
 * expression in a chart reaches neither the page nor its storage and cookies. Without the other flags it cannot
 * open windows, navigate the page or submit forms.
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
    if (event.source !== window.parent || !event.ports[0]) return;
    removeEventListener('message', start);
    new Function('chartFramePort', event.data.source)(event.ports[0]);
});
`;

/**
 * The HTML of the frame. Until the user accepts an external URL, its policy allows no request at all. After that
 * it allows any, because an accepted URL can redirect to another host: which URLs load is then up to the checks
 * of vegaExternalContent.ts, which run in the frame.
 */
export function buildChartFrameDocument(allowsRequests: boolean): string {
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
    return [
        '<!DOCTYPE html>',
        '<html><head><meta charset="utf-8">',
        `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
        '<meta name="referrer" content="no-referrer">',
        '<style>html,body{margin:0;overflow:hidden;background:transparent}canvas,svg{display:block}</style>',
        `</head><body><div id="root"></div><script>${CHART_FRAME_BOOTSTRAP}</script></body></html>`,
    ].join('\n');
}
