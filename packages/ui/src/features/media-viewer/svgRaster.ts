import { svgDimensions } from './SvgFrame.js';

/** Longest side of a rasterized SVG, in pixels, unless the caller sets its own. */
const DEFAULT_MAX_SIDE = 2048;
/** Size used when an SVG declares no intrinsic size. */
const FALLBACK_SIDE = 512;
/** The stylesheet host whose fonts are embedded: generated SVGs name their typefaces from Google Fonts. */
const FONT_STYLESHEET_ORIGIN = 'https://fonts.googleapis.com';
/** The host Google Fonts serves its font files from. */
const FONT_FILE_ORIGIN = 'https://fonts.gstatic.com';

export interface RasterizeSvgOptions {
    /** Longest side of the PNG, in pixels. The SVG is drawn at its declared size, scaled down to fit. */
    maxSide?: number;
    /**
     * Embed the Google Fonts the SVG imports, so its text is drawn in them: a browser loads nothing
     * for an SVG drawn as an image. A font that cannot be fetched is left out, and its text falls back
     * to another typeface. The page must be allowed to fetch both Google Fonts hosts.
     */
    embedFonts?: boolean;
}

/**
 * Draws an SVG into a PNG. The SVG is decoded as an image, where a browser runs no script and loads no
 * external resources, and the canvas output is inert pixels. The SVG's own blob: URL is never rendered
 * or handed to the page, and is revoked once decoded.
 */
export async function rasterizeSvg(svg: Blob | string, options: RasterizeSvgOptions = {}): Promise<Blob> {
    const { maxSide = DEFAULT_MAX_SIDE, embedFonts = false } = options;
    const prepared = await prepareSvg(typeof svg === 'string' ? svg : await svg.text(), embedFonts);
    const source = URL.createObjectURL(new Blob([prepared], { type: 'image/svg+xml' }));
    try {
        const image = new Image();
        image.decoding = 'async';
        image.src = source;
        await image.decode();
        const width = image.naturalWidth || FALLBACK_SIDE;
        const height = image.naturalHeight || FALLBACK_SIDE;
        const scale = Math.min(1, maxSide / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas 2D context unavailable');
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        return await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('SVG rasterization failed'))), 'image/png');
        });
    } finally {
        URL.revokeObjectURL(source);
    }
}

/**
 * Give the SVG root a size in pixels when it declares none, which an image of a root with only a `viewBox`
 * or a percentage size otherwise lacks, and embed its fonts when asked. A size the root declares is kept
 * as written. Text that is not a well-formed SVG is returned as it is, for the image decoder to reject.
 */
async function prepareSvg(xml: string, embedFonts: boolean): Promise<string> {
    const doc = new DOMParser().parseFromString(xml, 'image/svg+xml');
    const root = doc.documentElement;
    if (root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length > 0) return xml;
    const declared = (name: string) => {
        const value = root.getAttribute(name)?.trim();
        return !!value && !value.endsWith('%');
    };
    const dimensions = svgDimensions(root);
    if (dimensions && !declared('width') && !declared('height')) {
        root.setAttribute('width', String(dimensions.width));
        root.setAttribute('height', String(dimensions.height));
    }
    if (embedFonts) {
        await Promise.all([...root.getElementsByTagName('style')].map(embedStyleFonts));
    }
    return new XMLSerializer().serializeToString(root);
}

/** Whether an `@import` names a Google Fonts stylesheet. */
function isFontImport(rule: CSSRule): rule is CSSImportRule {
    return (
        rule instanceof CSSImportRule && URL.canParse(rule.href) && new URL(rule.href).origin === FONT_STYLESHEET_ORIGIN
    );
}

/** Parse a stylesheet with the browser's own parser, in a document that loads nothing. */
function parseStylesheet(css: string): CSSRuleList | undefined {
    const doc = document.implementation.createHTMLDocument('');
    const style = doc.createElement('style');
    style.textContent = css;
    doc.head.append(style);
    return style.sheet?.cssRules;
}

/**
 * Replace the Google Fonts imports of a `style` element with their font faces, the fonts embedded. A
 * style without one is left as written.
 */
async function embedStyleFonts(style: Element): Promise<void> {
    const rules = [...(parseStylesheet(style.textContent ?? '') ?? [])];
    if (!rules.some(isFontImport)) return;
    const parts = await Promise.all(
        rules.map(async (rule) => {
            if (!(rule instanceof CSSImportRule)) return rule.cssText;
            if (!isFontImport(rule)) return '';
            try {
                return await embeddedFontFaces(rule.href);
            } catch (error: unknown) {
                console.warn(`Could not embed the fonts of ${rule.href}`, error);
                return '';
            }
        }),
    );
    style.textContent = parts.join('\n');
}

/** The font faces of a Google Fonts stylesheet, each font file embedded as a `data:` URL. */
async function embeddedFontFaces(href: string): Promise<string> {
    const response = await fetch(href);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const faces = [...(parseStylesheet(await response.text()) ?? [])].filter(
        (rule): rule is CSSFontFaceRule => rule instanceof CSSFontFaceRule,
    );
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
