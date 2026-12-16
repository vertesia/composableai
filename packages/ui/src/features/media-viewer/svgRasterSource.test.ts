/** @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    prepareSvgSource,
    SVG_FONT_FETCH_TIMEOUT_MS,
    SVG_FONT_MAX_FILE_BYTES,
    SVG_FONT_MAX_FILES,
    SVG_FONT_MAX_TEXT_CHARS,
} from './svgRasterSource.js';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Lobster';
const FONT_FILE = 'https://fonts.gstatic.com/s/lobster/v30/lobster.woff2';
/** The stylesheet asked for the characters of `<text>Hi</text>`, in both cases. */
const FONT_CSS_HI = `${FONT_CSS}&text=HIhi`;
const face = (family: string, url: string) =>
    `@font-face { font-family: '${family}'; src: url(${url}) format('woff2'); }`;
const lobsterSvg = (text = 'Hi') =>
    `<svg ${NS} width="10" height="10"><style>@import url("${FONT_CSS}");</style><text>${text}</text></svg>`;
const styleOf = (svg: Element) => svg.getElementsByTagName('style')[0].textContent ?? '';

function root(xml: string): Element {
    return new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement;
}

async function prepared(svg: Blob | string, embedFonts = false): Promise<Element> {
    const blob = await prepareSvgSource(svg, embedFonts);
    expect(blob.type).toBe('image/svg+xml');
    return root(await blob.text());
}

describe('prepareSvgSource', () => {
    const fetchMock = vi.fn<typeof fetch>();

    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('gives a viewBox-only root the size of its viewBox', async () => {
        const svg = await prepared(`<svg ${NS} viewBox="0 0 600 160"><rect width="10" height="10"/></svg>`);
        expect(svg.getAttribute('width')).toBe('600');
        expect(svg.getAttribute('height')).toBe('160');
        expect(svg.getAttribute('viewBox')).toBe('0 0 600 160');
    });

    it('keeps a size the root declares, in any unit, and adds no viewBox', async () => {
        const svg = await prepared(`<svg ${NS} width="100mm" height="50mm"><rect width="370" height="10"/></svg>`);
        expect(svg.getAttribute('width')).toBe('100mm');
        expect(svg.getAttribute('height')).toBe('50mm');
        expect(svg.hasAttribute('viewBox')).toBe(false);
    });

    it('sizes a root whose size is a percentage', async () => {
        const svg = await prepared(`<svg ${NS} width="100%" height="100%" viewBox="0 0 40 30"/>`);
        expect([svg.getAttribute('width'), svg.getAttribute('height')]).toEqual(['40', '30']);
    });

    it('draws bytes that are not UTF-8 as they are, with or without fonts', async () => {
        // UTF-16 with a byte order mark, and Latin-1 with an é: decoding either as UTF-8 text would corrupt it.
        const utf16 = new Uint8Array([0xff, 0xfe, ...[...`<svg ${NS}/>`].flatMap((char) => [char.charCodeAt(0), 0])]);
        const latin1 = new Uint8Array(
            [
                ...`<?xml version="1.0" encoding="ISO-8859-1"?><svg ${NS} viewBox="0 0 4 4"><text>caf\u00e9</text></svg>`,
            ].map((char) => char.charCodeAt(0)),
        );
        for (const bytes of [utf16, latin1]) {
            for (const embedFonts of [false, true]) {
                const blob = await prepareSvgSource(new Blob([bytes]), embedFonts);
                expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
                expect(blob.type).toBe('image/svg+xml');
            }
        }
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('draws a Blob with nothing to change from its own bytes', async () => {
        const bytes = new Uint8Array(
            [...`<svg ${NS} width="4" height="4"><!-- kept as written --></svg>`].map((char) => char.charCodeAt(0)),
        );
        const blob = await prepareSvgSource(new Blob([bytes]), true);
        expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
    });

    it('sizes a viewBox-only SVG the same, whether it is a Blob or text', async () => {
        const xml = `<svg ${NS} viewBox="0 0 600 160"/>`;
        for (const svg of [xml, new Blob([xml])]) {
            const sized = await prepared(svg);
            expect([sized.getAttribute('width'), sized.getAttribute('height')]).toEqual(['600', '160']);
        }
    });

    it('passes text that is not well-formed SVG through unchanged, for the decoder to reject', async () => {
        const broken = `<svg ${NS} width="10" height="10"><rect width="5" height="5"/><g`;
        expect(await (await prepareSvgSource(broken, true)).text()).toBe(broken);
        expect(await (await prepareSvgSource('<html/>', false)).text()).toBe('<html/>');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('embeds the Google Fonts an SVG imports and drops its other imports', async () => {
        fetchMock.mockImplementation(async (input) => {
            const url = String(input);
            if (url === FONT_CSS_HI) {
                return new Response(
                    `@font-face { font-family: 'Lobster'; src: url(${FONT_FILE}) format('woff2'); }` +
                        `@font-face { font-family: 'Other'; src: url(https://evil.example/x.woff2); }`,
                );
            }
            if (url === FONT_FILE) return new Response(new Uint8Array([1, 2, 3]));
            throw new Error(`unexpected fetch of ${url}`);
        });
        const svg = await prepared(
            `<svg ${NS} width="10" height="10"><style>@import url("${FONT_CSS}"); ` +
                `@import url("https://evil.example/a.css"); @import url("/same-origin.css"); ` +
                `text { font-family: Lobster; }</style><text>Hi</text></svg>`,
            true,
        );

        const css = svg.getElementsByTagName('style')[0].textContent ?? '';
        expect(css).toContain('font-family: Lobster');
        expect(css).toMatch(/src: url\("data:[^"]*;base64,AQID"\)/);
        expect(css).not.toContain('@import');
        expect(css).not.toContain('evil.example');
        expect(fetchMock.mock.calls.map(([input]) => String(input)).sort()).toEqual([FONT_CSS_HI, FONT_FILE].sort());
        for (const [, init] of fetchMock.mock.calls) expect(init?.signal).toBeInstanceOf(AbortSignal);
    });

    it('asks Google Fonts for the characters of the text only, unless there are too many', async () => {
        fetchMock.mockResolvedValue(new Response(''));
        await prepareSvgSource(lobsterSvg('Hello, world'), true);
        expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('text')).toBe(',DEHLORWdehlorw');

        // The text of an HTML label in a foreignObject counts; a stylesheet's does not.
        fetchMock.mockClear();
        await prepareSvgSource(
            `<svg ${NS} width="10" height="10"><style>@import url("${FONT_CSS}"); p { color: red }</style>` +
                '<foreignObject width="10" height="10"><p xmlns="http://www.w3.org/1999/xhtml">ok</p></foreignObject></svg>',
            true,
        );
        expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('text')).toBe('KOko');

        fetchMock.mockClear();
        const many = Array.from({ length: SVG_FONT_MAX_TEXT_CHARS + 1 }, (_, index) =>
            String.fromCodePoint(0x4e00 + index),
        ).join('');
        await prepareSvgSource(lobsterSvg(many), true);
        expect(String(fetchMock.mock.calls[0][0])).toBe(FONT_CSS);
    });

    it('fetches no font for an SVG without text', async () => {
        const svg = await prepared(
            `<svg ${NS} width="10" height="10"><style>@import url("${FONT_CSS}"); rect { fill: red; }</style></svg>`,
            true,
        );
        expect(styleOf(svg)).not.toContain('@import');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('leaves out only the faces whose file could not be fetched', async () => {
        const broken = 'https://fonts.gstatic.com/s/lobster/v30/broken.woff2';
        fetchMock.mockImplementation(async (input) => {
            const url = String(input);
            if (url === FONT_CSS_HI) return new Response(face('Lobster', FONT_FILE) + face('Lobster Two', broken));
            if (url === FONT_FILE) return new Response(new Uint8Array([1, 2, 3]));
            return new Response('', { status: 503 });
        });
        const css = styleOf(await prepared(lobsterSvg(), true));
        expect(css).toContain('font-family: Lobster;');
        expect(css).not.toContain('Lobster Two');
        expect(console.warn).toHaveBeenCalled();
    });

    it('embeds at most the file limit, and no file over the size limit', async () => {
        const files = Array.from(
            { length: SVG_FONT_MAX_FILES + 3 },
            (_, i) => `https://fonts.gstatic.com/s/f/${i}.woff2`,
        );
        fetchMock.mockImplementation(async (input) => {
            const url = String(input);
            if (url === FONT_CSS_HI) return new Response(files.map((file, i) => face(`F${i}`, file)).join(''));
            if (url === files[0]) {
                return new Response(new Uint8Array(1), {
                    headers: { 'content-length': String(SVG_FONT_MAX_FILE_BYTES + 1) },
                });
            }
            return new Response(new Uint8Array([1]));
        });
        const css = styleOf(await prepared(lobsterSvg(), true));
        expect(css.match(/@font-face/g)).toHaveLength(SVG_FONT_MAX_FILES - 1);
        expect(css).not.toContain('F0;');
    });

    it('gives up on the fonts at the time limit', async () => {
        const timeout = new AbortController();
        const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
        fetchMock.mockImplementation(async (_input, init) => {
            timeout.abort(new DOMException('The operation timed out.', 'TimeoutError'));
            throw init?.signal?.reason;
        });
        const css = styleOf(await prepared(lobsterSvg(), true));
        expect(timeoutSpy).toHaveBeenCalledWith(SVG_FONT_FETCH_TIMEOUT_MS);
        expect(css).not.toContain('@import');
        expect(console.warn).toHaveBeenCalled();
    });

    it('leaves a style without a Google Fonts import as written', async () => {
        const css = 'text { fill: red; -webkit-unknown: 1 }';
        const svg = await prepared(`<svg ${NS} width="10" height="10"><style>${css}</style></svg>`, true);
        expect(svg.getElementsByTagName('style')[0].textContent).toBe(css);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('draws the text in a fallback typeface when its font cannot be fetched', async () => {
        fetchMock.mockResolvedValue(new Response('', { status: 503 }));
        const svg = await prepared(
            `<svg ${NS} width="10" height="10"><style>@import url("${FONT_CSS}"); text { fill: red; }</style>` +
                '<text>Hi</text></svg>',
            true,
        );
        const css = svg.getElementsByTagName('style')[0].textContent ?? '';
        expect(css).not.toContain('@import');
        expect(css).toContain('fill: red');
        expect(console.warn).toHaveBeenCalled();
    });

    it('removes the frame that parsed the stylesheets', async () => {
        fetchMock.mockResolvedValue(new Response('', { status: 503 }));
        await prepareSvgSource(
            `<svg ${NS} width="1" height="1"><style>@import url("${FONT_CSS}");</style></svg>`,
            true,
        );
        expect(document.querySelectorAll('iframe')).toHaveLength(0);
    });
});
