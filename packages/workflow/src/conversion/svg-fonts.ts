import fs from 'node:fs';
import path from 'node:path';
import { log } from '@temporalio/activity';
// The self-contained build: the main entry loads its syntax data from JSON files at run time, which a bundle that
// inlines it does not carry (see css-tree-dist.d.ts).
import * as csstree from 'css-tree/dist/csstree.esm';
import { XMLBuilder, XMLParser } from 'fast-xml-parser';

/** The stylesheet host whose fonts are fetched: generated SVGs name their typefaces from Google Fonts. */
const FONT_STYLESHEET_ORIGIN = 'https://fonts.googleapis.com';
/** The host Google Fonts serves its font files from. */
const FONT_FILE_ORIGIN = 'https://fonts.gstatic.com';

/** The longest the fonts of one SVG may take to fetch, all of them; past it, the SVG is drawn with those it has. */
export const SVG_FONT_FETCH_TIMEOUT_MS = 10_000;
/** The most font files fetched for one SVG. */
export const SVG_FONT_MAX_FILES = 16;
/** The largest font file fetched. */
export const SVG_FONT_MAX_FILE_BYTES = 8 * 1024 * 1024;
/** The largest Google Fonts stylesheet read. */
const FONT_STYLESHEET_MAX_BYTES = 256 * 1024;
/** The largest SVG whose stylesheets are read for fonts: parsing runs on the worker's thread. */
export const SVG_FONT_MAX_SVG_BYTES = 8 * 1024 * 1024;

/** Where the system's own fontconfig configuration lives, which the render's configuration extends. */
const SYSTEM_FONTCONFIG = '/etc/fonts/fonts.conf';

/**
 * The Google Fonts stylesheets an SVG imports (`@import url("https://fonts.googleapis.com/css2?…")` in a `style`
 * element). The SVG is parsed as XML and each stylesheet as CSS; imports from any other address are not returned.
 */
export function googleFontStylesheets(svg: string): string[] {
    const parsed: unknown = new XMLParser({ ignoreAttributes: true, processEntities: true }).parse(svg);
    const urls = new Set<string>();
    for (const css of styleTexts(parsed)) {
        csstree.walk(csstree.parse(css), {
            visit: 'Atrule',
            enter(node) {
                if (node.name.toLowerCase() !== 'import' || !node.prelude || node.prelude.type !== 'AtrulePrelude') {
                    return;
                }
                const target = node.prelude.children.first;
                const href = target?.type === 'Url' || target?.type === 'String' ? target.value : undefined;
                if (href && URL.canParse(href) && new URL(href).origin === FONT_STYLESHEET_ORIGIN) urls.add(href);
            },
        });
    }
    return [...urls];
}

/** The text of every `style` element, whatever its prefix, in a document as `XMLParser` returns it. */
function styleTexts(node: unknown, name = ''): string[] {
    const isStyle = name === 'style' || name.endsWith(':style');
    if (typeof node === 'string' || typeof node === 'number') return isStyle ? [String(node)] : [];
    if (Array.isArray(node)) return node.flatMap((item) => styleTexts(item, name));
    if (node === null || typeof node !== 'object') return [];
    return Object.entries(node).flatMap(([key, value]) =>
        isStyle && key === '#text' ? [String(value)] : styleTexts(value, key),
    );
}

/** The font files a Google Fonts stylesheet names (`src: url(https://fonts.gstatic.com/…)` in `@font-face`). */
export function fontFiles(css: string): string[] {
    const urls = new Set<string>();
    csstree.walk(csstree.parse(css), {
        visit: 'Atrule',
        enter(node) {
            if (node.name.toLowerCase() !== 'font-face' || !node.block) return;
            csstree.walk(node.block, {
                visit: 'Declaration',
                enter(declaration) {
                    if (declaration.property.toLowerCase() !== 'src') return;
                    csstree.walk(declaration.value, {
                        visit: 'Url',
                        enter(url) {
                            if (URL.canParse(url.value) && new URL(url.value).origin === FONT_FILE_ORIGIN) {
                                urls.add(url.value);
                            }
                        },
                    });
                },
            });
        },
    });
    return [...urls];
}

/** Fetch `url`, refusing redirects and a body over `maxBytes`. */
async function fetchLimited(url: string, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
    const response = await fetch(url, { redirect: 'error', signal });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
        throw new Error(`${url} is over ${maxBytes} bytes`);
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
        size += chunk.byteLength;
        if (size > maxBytes) throw new Error(`${url} is over ${maxBytes} bytes`);
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

/**
 * Make the Google Fonts an SVG imports available to rsvg-convert, which fetches nothing itself and finds a
 * `font-family` through fontconfig. The font files are written to `fontsDirectory`, and a fontconfig
 * configuration that adds them to the system's fonts is written beside it.
 *
 * Only Google's stylesheets and font files are fetched, without following redirects, within
 * {@link SVG_FONT_FETCH_TIMEOUT_MS} and the size and count limits. A font that cannot be had is left out and its
 * text drawn in another typeface: this never fails a render.
 *
 * @returns the path of the fontconfig file to give rsvg-convert as `FONTCONFIG_FILE`, or nothing when no font was
 * fetched
 */
export async function prepareSvgFonts(
    svgPath: string,
    fontsDirectory: string,
    signal?: AbortSignal,
): Promise<string | undefined> {
    try {
        const { size } = await fs.promises.stat(svgPath);
        if (size > SVG_FONT_MAX_SVG_BYTES) return undefined;
        const svg = await fs.promises.readFile(svgPath, 'utf8');
        // Most SVGs import no stylesheet: they are not parsed at all. Which imports count is decided below.
        if (!/@import/i.test(svg)) return undefined;
        const stylesheets = googleFontStylesheets(svg);
        if (stylesheets.length === 0) return undefined;

        const timeout = AbortSignal.timeout(SVG_FONT_FETCH_TIMEOUT_MS);
        const fetchSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
        // Without a browser's User-Agent, Google Fonts answers with whole TrueType files, which fontconfig reads.
        const sheets = await Promise.allSettled(
            stylesheets.map(async (url) =>
                (await fetchLimited(url, FONT_STYLESHEET_MAX_BYTES, fetchSignal)).toString('utf8'),
            ),
        );
        const files = [
            ...new Set(sheets.flatMap((sheet) => (sheet.status === 'fulfilled' ? fontFiles(sheet.value) : []))),
        ].slice(0, SVG_FONT_MAX_FILES);
        await fs.promises.mkdir(fontsDirectory, { recursive: true });
        const written = await Promise.allSettled(
            files.map(async (url, index) => {
                const font = await fetchLimited(url, SVG_FONT_MAX_FILE_BYTES, fetchSignal);
                await fs.promises.writeFile(
                    path.join(fontsDirectory, `font-${index}${path.extname(new URL(url).pathname)}`),
                    font,
                );
            }),
        );
        // A cancelled activity is no failure to report: the render stops with it.
        if (signal?.aborted) return undefined;
        const failures = [...sheets, ...written].filter((result) => result.status === 'rejected');
        if (failures.length > 0) {
            log.warn('Some fonts of an SVG could not be fetched; their text is drawn in another typeface', {
                failed: failures.length,
                reason: String((failures[0] as PromiseRejectedResult).reason),
            });
        }
        if (written.every((result) => result.status === 'rejected')) return undefined;
        return await writeFontconfig(fontsDirectory);
    } catch (error: unknown) {
        if (signal?.aborted) return undefined;
        log.warn('Could not prepare the fonts of an SVG; it is drawn in the system fonts', { error: String(error) });
        return undefined;
    }
}

/** Write a fontconfig configuration that adds `fontsDirectory` to the system's fonts, beside it. */
async function writeFontconfig(fontsDirectory: string): Promise<string> {
    const parent = path.dirname(fontsDirectory);
    const file = path.join(parent, 'fonts.conf');
    const config = new XMLBuilder({ ignoreAttributes: false, format: true }).build({
        fontconfig: {
            // fontconfig writes the cache of the new directory to the first cache directory it can.
            cachedir: path.join(parent, 'fontconfig-cache'),
            include: { '@_ignore_missing': 'yes', '#text': process.env.FONTCONFIG_FILE ?? SYSTEM_FONTCONFIG },
            dir: fontsDirectory,
        },
    });
    await fs.promises.writeFile(file, `<?xml version="1.0"?>\n${config}`);
    return file;
}
