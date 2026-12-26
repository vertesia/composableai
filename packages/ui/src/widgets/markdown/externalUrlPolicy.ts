/*
 * Which URLs in generated content (markdown, SVG, charts) the browser may request by itself. An agent misled by
 * what it read can put private data in a URL, and loading it sends that data to the host without any user action.
 * So a URL of another host waits until the user asks for it. Links are not covered: the user follows them.
 */

/** The external URLs the user chose to load, so that a message rendered again does not ask again. */
const acceptedUrls = new Set<string>();

function resolveUrl(url: string): URL | undefined {
    try {
        return new URL(url, document.baseURI);
    } catch {
        // An image element requests nothing either. A stylesheet can: see replaceHeldUrls.
        return undefined;
    }
}

/**
 * The host a URL would be requested from, or undefined when that is no other host: a relative or same-origin
 * URL, or a `data:` or `blob:` one. The URL is resolved the way the browser resolves it for `<img src>`, so
 * `//host` and `/\\host` count as external.
 */
export function externalImageHost(src: string | undefined): string | undefined {
    const url = src ? resolveUrl(src) : undefined;
    const isHttp = url?.protocol === 'https:' || url?.protocol === 'http:';
    return url && isHttp && url.origin !== new URL(document.baseURI).origin ? url.host : undefined;
}

/** Whether a URL must wait for the user: it names another host, and the user has not accepted it. */
export function isHeldUrl(url: string | undefined): boolean {
    return externalImageHost(url) !== undefined && !acceptedUrls.has(resolveUrl(url as string)?.href as string);
}

export function acceptUrls(urls: Iterable<string>): void {
    for (const url of urls) {
        const resolved = resolveUrl(url);
        if (resolved) acceptedUrls.add(resolved.href);
    }
}

/** The external URLs the user accepted, for the frame of a chart, which has its own copy of this module. */
export function listAcceptedUrls(): string[] {
    return [...acceptedUrls];
}

/** The distinct hosts of the given URLs, for the text of the button that loads them. */
export function externalHosts(urls: Iterable<string>): string[] {
    return [...new Set(Array.from(urls, externalImageHost))].filter((host) => host !== undefined);
}

/** Namespace names look like URLs and are never requested. */
const XML_NAMESPACE = /^https?:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink|1999\/xhtml)$/;
/** The functions that make a URL in the value of one property a request. */
const CSS_REQUEST = /url\(|src\(|image\(|image-set\(/i;
/** The `data:` types of images and fonts. Another one, such as a stylesheet in an `@import`, can request URLs itself. */
const CSS_DATA_TYPE = /^data:(?:image|font|application\/(?:(?:x-)?font|octet-stream|vnd\.ms-fontobject))/i;

/** CSS text with its escapes decoded: `\68ttps:` is `https:`. */
function decodeCss(css: string): string {
    return css.replace(
        /\\(?:([0-9a-f]{1,6})(?:\r\n|\s)?|(\r\n|[\n\r\f])|([^\n\r\f]))/gi,
        (_match, hex, _newline, char) => {
            if (hex) {
                const code = Number.parseInt(hex, 16);
                return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
            }
            return char ?? '';
        },
    );
}

/** How a URL in CSS goes on after what opens it, up to what closes it. A line break after a hex escape is part of it. */
const CSS_URL_BODY: Record<string, RegExp> = {
    '"': /(?:\\(?:[0-9a-f]{1,6}(?:\r\n|\s)?|\r\n|[\s\S])|[^"\\\n\r\f])*/iy,
    "'": /(?:\\(?:[0-9a-f]{1,6}(?:\r\n|\s)?|\r\n|[\s\S])|[^'\\\n\r\f])*/iy,
    '(': /(?:\\[\s\S]|[^)\\])*/y,
};
/** How a URL can begin when it is absolute, protocol-relative or `data:`, or when it begins with an escape. */
const CSS_URL_START = /["'(](?=[\0-\x20]*[\\/hd])/gi;

/**
 * CSS (a stylesheet or a declaration list) without the URLs that wait for the user, and those URLs. What cannot be
 * offered to the user, such as a URL that does not parse, is left out of the CSS and not in the list.
 *
 * A URL is always what follows a quote or a parenthesis. Each of them is tried, rather than only those a CSS parser
 * would take for the start of a URL: reading a comment or a string differently from the browser would let one through.
 * So a URL also waits where it is not requested by itself, such as in a custom property, which another rule can use.
 */
export function holdCssUrls(css: string): { css: string; heldUrls: string[] } {
    const heldUrls = new Set<string>();
    // A replacement inside a longer string can make that string an external URL, so the result is checked too.
    for (let before = ''; before !== css; ) {
        before = css;
        css = replaceHeldUrls(css, heldUrls);
    }
    return { css, heldUrls: [...heldUrls] };
}

/** One pass of {@link holdCssUrls}, which adds the URLs it replaces to `heldUrls`. */
function replaceHeldUrls(css: string, heldUrls: Set<string>): string {
    let held = '';
    let end = 0;
    for (const { index, 0: opener } of css.matchAll(CSS_URL_START)) {
        const start = index + 1;
        if (start <= end) continue;
        const body = CSS_URL_BODY[opener];
        body.lastIndex = start;
        const raw = body.exec(css)?.[0] ?? '';
        const url = decodeCss(raw);
        const isHeld = isHeldUrl(url) && !XML_NAMESPACE.test(url.trim());
        const resolved = resolveUrl(url);
        if (isHeld) heldUrls.add(url);
        // Chromium requests some URLs of a stylesheet that do not parse: `http::/host/` goes to `host`. No button can
        // offer them, because there is no URL to accept.
        else if (resolved && (resolved.protocol !== 'data:' || CSS_DATA_TYPE.test(resolved.href))) continue;
        held += `${css.slice(end, start)}about:invalid`;
        end = start + raw.length;
    }
    return held + css.slice(end);
}

/** {@link holdCssUrls} for the value of one property, where a URL is only text unless a function requests it. */
export function holdCssValueUrls(value: string): { css: string; heldUrls: string[] } {
    return CSS_REQUEST.test(decodeCss(value)) ? holdCssUrls(value) : { css: value, heldUrls: [] };
}
