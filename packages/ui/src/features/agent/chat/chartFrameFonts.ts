import type { ChartFrameFont } from './chartFrameProtocol';

/** The weights of the text of a chart: labels, the title, and the titles of its axes. */
const CHART_FONT_WEIGHTS = ['400', '600', '700'];

/** How long a chart waits for its fonts. After that it is drawn with the next ones of the list. */
const FONTS_TIMEOUT_MS = 5_000;

const unquoted = (family: string) => family.trim().replace(/^(['"])(.*)\1$/, '$2');

/** The parts of a font face that tell it apart from the others of its family. */
const faceKey = (family: string, weight: string, style: string, unicodeRange: string) =>
    [unquoted(family), weight || 'normal', style || 'normal', unicodeRange || 'U+0-10FFFF'].join('|').toLowerCase();

/** The URL of the first source of each `@font-face` rule in the page's stylesheets. */
function fontFaceUrls(): Map<string, string> {
    const urls = new Map<string, string>();
    for (const sheet of document.styleSheets) {
        let rules: CSSRule[];
        try {
            rules = Array.from(sheet.cssRules);
        } catch {
            // The rules of a stylesheet from another origin cannot be read.
            continue;
        }
        for (const rule of rules) {
            if (!(rule instanceof CSSFontFaceRule)) continue;
            const property = (name: string) => rule.style.getPropertyValue(name);
            const url = /url\((['"]?)(.*?)\1\)/.exec(property('src'))?.[2];
            if (!url) continue;
            const key = faceKey(
                property('font-family'),
                property('font-weight'),
                property('font-style'),
                property('unicode-range'),
            );
            urls.set(key, new URL(url, sheet.href ?? document.baseURI).href);
        }
    }
    return urls;
}

/**
 * The faces of a web font that the page has loaded, for the frame of a chart, which cannot load them: an opaque
 * origin only gets a font that its server shares with every origin. A face that cannot be read is left out, and the
 * chart uses the next font of the list.
 */
export async function readLoadedFonts(fontFamily: string): Promise<ChartFrameFont[]> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<ChartFrameFont[]>((resolve) => {
        timer = setTimeout(() => resolve([]), FONTS_TIMEOUT_MS);
    });
    try {
        return await Promise.race([readFonts(fontFamily), timeout]);
    } finally {
        clearTimeout(timer);
    }
}

async function readFonts(fontFamily: string): Promise<ChartFrameFont[]> {
    if (!document.fonts) return [];
    // The page only loads the weights that its own text uses.
    await Promise.allSettled(CHART_FONT_WEIGHTS.map((weight) => document.fonts.load(`${weight} 12px ${fontFamily}`)));
    const family = unquoted(fontFamily.split(',')[0]);
    const faces = Array.from(document.fonts).filter(
        (face) => face.status === 'loaded' && unquoted(face.family) === family,
    );
    if (faces.length === 0) return [];

    const urls = fontFaceUrls();
    const fonts = await Promise.all(
        faces.map(async ({ weight, style, unicodeRange }): Promise<ChartFrameFont | undefined> => {
            const url = urls.get(faceKey(family, weight, style, unicodeRange));
            if (!url) return undefined;
            try {
                const response = await fetch(url);
                if (!response.ok) return undefined;
                return { family, weight, style, unicodeRange, data: await response.arrayBuffer() };
            } catch {
                return undefined;
            }
        }),
    );
    return fonts.filter((font) => font !== undefined);
}
