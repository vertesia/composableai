import { svgDimensions } from './SvgFrame.js';

/** The stylesheet host whose fonts are embedded: generated SVGs name their typefaces from Google Fonts. */
const FONT_STYLESHEET_ORIGIN = 'https://fonts.googleapis.com';
/** The host Google Fonts serves its font files from. */
const FONT_FILE_ORIGIN = 'https://fonts.gstatic.com';
const SVG_MIME = 'image/svg+xml';
/** The longest all the font fetches of one SVG may take; past it, the SVG is drawn with the fonts it has. */
export const SVG_FONT_FETCH_TIMEOUT_MS = 10_000;
/** The most font files embedded in one SVG. */
export const SVG_FONT_MAX_FILES = 16;
/** The largest font file embedded. */
export const SVG_FONT_MAX_FILE_BYTES = 8 * 1024 * 1024;
/**
 * The most distinct characters of text for which the fonts are asked for those characters only (Google Fonts'
 * `text` parameter): one small file per face instead of every subset of a large family. Past it, the whole
 * stylesheet is used, within {@link SVG_FONT_MAX_FILES}.
 */
export const SVG_FONT_MAX_TEXT_CHARS = 500;
/**
 * The policy of the document that parses an SVG's stylesheets: its own inline styles apply, and nothing
 * loads, so an `@import` in the SVG is never fetched by parsing it.
 */
const PARSER_POLICY = "default-src 'none'; style-src 'unsafe-inline'";

/**
 * The SVG to draw into a picture. A root that declares no absolute size takes the size of its `viewBox`,
 * which an image of it otherwise lacks, and the Google Fonts it imports are embedded when asked. An SVG
 * with nothing to change, and bytes that do not read as a well-formed SVG in UTF-8 (such as one in another
 * encoding), are drawn from their own bytes, as they are.
 */
export async function prepareSvgSource(svg: Blob | string, embedFonts: boolean): Promise<Blob> {
    const original = typeof svg === 'string' ? new Blob([svg], { type: SVG_MIME }) : svg.slice(0, svg.size, SVG_MIME);
    const text = typeof svg === 'string' ? svg : decodeUtf8(await svg.arrayBuffer());
    if (text === undefined) return original;
    const doc = new DOMParser().parseFromString(text, SVG_MIME);
    const root = doc.documentElement;
    if (root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length > 0) return original;
    let changed = false;
    const declared = (name: string) => {
        const value = root.getAttribute(name)?.trim();
        return !!value && !value.endsWith('%');
    };
    const dimensions = svgDimensions(root);
    if (dimensions && !declared('width') && !declared('height')) {
        root.setAttribute('width', String(dimensions.width));
        root.setAttribute('height', String(dimensions.height));
        changed = true;
    }
    const styles = [...root.getElementsByTagName('style')];
    if (embedFonts && styles.length > 0) {
        const fetching: FontFetch = {
            signal: AbortSignal.timeout(SVG_FONT_FETCH_TIMEOUT_MS),
            filesLeft: SVG_FONT_MAX_FILES,
            text: drawnCharacters(root),
        };
        const embedded = await withStylesheetParser((parse) =>
            Promise.all(styles.map((style) => embedStyleFonts(style, parse, fetching))),
        );
        changed ||= embedded.some(Boolean);
    }
    return changed ? new Blob([new XMLSerializer().serializeToString(root)], { type: SVG_MIME }) : original;
}

/**
 * The distinct characters an SVG may draw: those of its text, in `text` elements or in the HTML of a
 * `foreignObject`, in both cases, as `text-transform` or small capitals may draw either. Stylesheets and
 * scripts are left out.
 */
function drawnCharacters(root: Element): string {
    const characters = new Set<string>();
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement?.localName;
        if (parent === 'style' || parent === 'script') continue;
        for (const char of node.textContent ?? '') {
            if (char.trim() === '') continue;
            characters.add(char).add(char.toLowerCase()).add(char.toUpperCase());
        }
    }
    return [...characters].sort().join('');
}

/** The text of `bytes` in UTF-8, or nothing when they are not UTF-8: an SVG in another encoding keeps its bytes. */
function decodeUtf8(bytes: ArrayBuffer): string | undefined {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return undefined;
    }
}

/** What the font fetches of one SVG share: their time limit, the files they may still fetch, and its text. */
interface FontFetch {
    signal: AbortSignal;
    filesLeft: number;
    /** The distinct characters of the SVG's text. */
    text: string;
}

/** Rules of a stylesheet, as parsed by the browser, and the window whose CSSOM classes they belong to. */
interface ParsedStylesheet {
    rules: CSSRule[];
    view: Window & typeof globalThis;
}
type ParseStylesheet = (css: string) => ParsedStylesheet;

/**
 * Run `run` with the browser's own stylesheet parser, in a hidden frame that runs no script and whose
 * policy loads nothing: an SVG's stylesheets are untrusted, and a parsed `@import` could otherwise be
 * fetched, in the page's name, to any address it names.
 */
async function withStylesheetParser<T>(run: (parse: ParseStylesheet) => Promise<T>): Promise<T> {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.display = 'none';
    frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${PARSER_POLICY}">`;
    const loaded = new Promise<void>((resolve) => frame.addEventListener('load', () => resolve(), { once: true }));
    document.body.append(frame);
    try {
        await loaded;
        const doc = frame.contentDocument;
        const view = frame.contentWindow as (Window & typeof globalThis) | null;
        if (!doc || !view) throw new Error('No stylesheet parser available');
        return await run((css) => {
            const style = doc.createElement('style');
            style.textContent = css;
            doc.head.append(style);
            const rules = [...(style.sheet?.cssRules ?? [])];
            style.remove();
            return { rules, view };
        });
    } finally {
        frame.remove();
    }
}

/** Whether a rule is an `@import` of a Google Fonts stylesheet. */
function isFontImport(rule: CSSRule, view: ParsedStylesheet['view']): rule is CSSImportRule {
    return (
        rule instanceof view.CSSImportRule &&
        URL.canParse(rule.href) &&
        new URL(rule.href).origin === FONT_STYLESHEET_ORIGIN
    );
}

/**
 * Replace the Google Fonts imports of a `style` element with their font faces, the fonts embedded. Other
 * imports are dropped, as an image would not load them. A style without a Google Fonts import is left as written.
 *
 * @returns whether the style was rewritten
 */
async function embedStyleFonts(style: Element, parse: ParseStylesheet, fetching: FontFetch): Promise<boolean> {
    const { rules, view } = parse(style.textContent ?? '');
    if (!rules.some((rule) => isFontImport(rule, view))) return false;
    const parts = await Promise.all(
        rules.map(async (rule) => {
            if (!(rule instanceof view.CSSImportRule)) return rule.cssText;
            // An SVG with no text draws no glyph: its fonts are not fetched.
            if (!isFontImport(rule, view) || fetching.text === '') return '';
            try {
                return await embeddedFontFaces(fontStylesheetUrl(rule.href, fetching.text), parse, fetching);
            } catch (error: unknown) {
                console.warn(`Could not embed the fonts of ${rule.href}`, error);
                return '';
            }
        }),
    );
    style.textContent = parts.join('\n');
    return true;
}

/** The stylesheet of a Google Fonts import, asked for the SVG's characters only when there are few enough. */
function fontStylesheetUrl(href: string, text: string): string {
    const url = new URL(href);
    if (url.searchParams.has('text') || [...text].length > SVG_FONT_MAX_TEXT_CHARS) return href;
    url.searchParams.set('text', text);
    return url.href;
}

/**
 * The font faces of a Google Fonts stylesheet, each font file embedded as a `data:` URL. A face whose
 * files cannot all be fetched, within the limits, is left out on its own.
 */
async function embeddedFontFaces(href: string, parse: ParseStylesheet, fetching: FontFetch): Promise<string> {
    const response = await fetch(href, { signal: fetching.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { rules, view } = parse(await response.text());
    const faces = rules.filter((rule): rule is CSSFontFaceRule => rule instanceof view.CSSFontFaceRule);
    const embedded = await Promise.allSettled(
        faces.map(async (face) => {
            // The browser serializes each source as `url("…") format("…")`; only Google's own files are fetched.
            const sources = face.style.getPropertyValue('src');
            const urls = [...sources.matchAll(/url\("([^"]+)"\)/g)].map((match) => match[1]);
            if (urls.some((url) => !URL.canParse(url) || new URL(url).origin !== FONT_FILE_ORIGIN)) return '';
            if (urls.length > fetching.filesLeft) throw new Error(`Over ${SVG_FONT_MAX_FILES} font files`);
            fetching.filesLeft -= urls.length;
            let src = sources;
            for (const url of urls) src = src.replace(`url("${url}")`, `url("${await dataUrl(url, fetching.signal)}")`);
            face.style.setProperty('src', src);
            // A browser that kept the old source would fetch nothing for an image: the face is of no use.
            if (!face.style.getPropertyValue('src').includes('data:')) return '';
            return face.cssText;
        }),
    );
    const failed = embedded.find((result) => result.status === 'rejected');
    if (failed) console.warn(`Some fonts of ${href} could not be embedded`, failed.reason);
    return embedded.map((result) => (result.status === 'fulfilled' ? result.value : '')).join('\n');
}

async function dataUrl(url: string, signal: AbortSignal): Promise<string> {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (Number(response.headers.get('content-length') ?? 0) > SVG_FONT_MAX_FILE_BYTES) {
        await response.body?.cancel();
        throw new Error(`${url} is over ${SVG_FONT_MAX_FILE_BYTES} bytes`);
    }
    const blob = await response.blob();
    if (blob.size > SVG_FONT_MAX_FILE_BYTES) throw new Error(`${url} is over ${SVG_FONT_MAX_FILE_BYTES} bytes`);
    return await blobDataUrl(blob);
}

/** A `data:` URL of a Blob's bytes. */
export async function blobDataUrl(blob: Blob): Promise<string> {
    return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error ?? new Error('Could not read the blob'));
        reader.readAsDataURL(blob);
    });
}
