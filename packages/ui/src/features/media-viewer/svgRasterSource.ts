import { svgDimensions } from './SvgFrame.js';

/** The stylesheet host whose fonts are embedded: generated SVGs name their typefaces from Google Fonts. */
const FONT_STYLESHEET_ORIGIN = 'https://fonts.googleapis.com';
/** The host Google Fonts serves its font files from. */
const FONT_FILE_ORIGIN = 'https://fonts.gstatic.com';
const SVG_MIME = 'image/svg+xml';
/**
 * The policy of the document that parses an SVG's stylesheets: its own inline styles apply, and nothing
 * loads, so an `@import` in the SVG is never fetched by parsing it.
 */
const PARSER_POLICY = "default-src 'none'; style-src 'unsafe-inline'";

/**
 * The SVG to draw into a picture. A root that declares no absolute size takes the size of its `viewBox`,
 * which an image of it otherwise lacks, and the Google Fonts it imports are embedded when asked. A Blob
 * drawn without its fonts, and text that does not read as a well-formed SVG (such as one in an encoding
 * other than UTF-8), are drawn from their own bytes, as they are.
 */
export async function prepareSvgSource(svg: Blob | string, embedFonts: boolean): Promise<Blob> {
    const original = typeof svg === 'string' ? new Blob([svg], { type: SVG_MIME }) : svg.slice(0, svg.size, SVG_MIME);
    if (typeof svg !== 'string' && !embedFonts) return original;
    const doc = new DOMParser().parseFromString(typeof svg === 'string' ? svg : await svg.text(), SVG_MIME);
    const root = doc.documentElement;
    if (root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length > 0) return original;
    const declared = (name: string) => {
        const value = root.getAttribute(name)?.trim();
        return !!value && !value.endsWith('%');
    };
    const dimensions = svgDimensions(root);
    if (dimensions && !declared('width') && !declared('height')) {
        root.setAttribute('width', String(dimensions.width));
        root.setAttribute('height', String(dimensions.height));
    }
    const styles = [...root.getElementsByTagName('style')];
    if (embedFonts && styles.length > 0) {
        await withStylesheetParser((parse) => Promise.all(styles.map((style) => embedStyleFonts(style, parse))));
    }
    return new Blob([new XMLSerializer().serializeToString(root)], { type: SVG_MIME });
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
 */
async function embedStyleFonts(style: Element, parse: ParseStylesheet): Promise<void> {
    const { rules, view } = parse(style.textContent ?? '');
    if (!rules.some((rule) => isFontImport(rule, view))) return;
    const parts = await Promise.all(
        rules.map(async (rule) => {
            if (!(rule instanceof view.CSSImportRule)) return rule.cssText;
            if (!isFontImport(rule, view)) return '';
            try {
                return await embeddedFontFaces(rule.href, parse);
            } catch (error: unknown) {
                console.warn(`Could not embed the fonts of ${rule.href}`, error);
                return '';
            }
        }),
    );
    style.textContent = parts.join('\n');
}

/** The font faces of a Google Fonts stylesheet, each font file embedded as a `data:` URL. */
async function embeddedFontFaces(href: string, parse: ParseStylesheet): Promise<string> {
    const response = await fetch(href);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { rules, view } = parse(await response.text());
    const faces = rules.filter((rule): rule is CSSFontFaceRule => rule instanceof view.CSSFontFaceRule);
    const embedded = await Promise.all(
        faces.map(async (face) => {
            // The browser serializes each source as `url("…") format("…")`; only Google's own files are fetched.
            const sources = face.style.getPropertyValue('src');
            const urls = [...sources.matchAll(/url\("([^"]+)"\)/g)].map((match) => match[1]);
            let src = sources;
            for (const url of urls) {
                if (!URL.canParse(url) || new URL(url).origin !== FONT_FILE_ORIGIN) return '';
                src = src.replace(`url("${url}")`, `url("${await dataUrl(url)}")`);
            }
            face.style.setProperty('src', src);
            return face.cssText;
        }),
    );
    return embedded.join('\n');
}

async function dataUrl(url: string): Promise<string> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error ?? new Error('Could not read the font'));
        reader.readAsDataURL(blob);
    });
}
