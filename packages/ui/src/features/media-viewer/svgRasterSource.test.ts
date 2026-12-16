/** @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareSvgSource } from './svgRasterSource.js';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Lobster';
const FONT_FILE = 'https://fonts.gstatic.com/s/lobster/v30/lobster.woff2';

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

    it('draws a Blob from its own bytes when no fonts are embedded', async () => {
        // UTF-16 with a byte order mark: decoding it as UTF-8 text would corrupt it.
        const bytes = new Uint8Array([0xff, 0xfe, ...[...`<svg ${NS}/>`].flatMap((char) => [char.charCodeAt(0), 0])]);
        const blob = await prepareSvgSource(new Blob([bytes]), false);
        expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
        expect(blob.type).toBe('image/svg+xml');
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
            if (url === FONT_CSS) {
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
        expect(fetchMock.mock.calls.map(([input]) => String(input)).sort()).toEqual([FONT_CSS, FONT_FILE].sort());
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
            `<svg ${NS} width="10" height="10"><style>@import url("${FONT_CSS}"); text { fill: red; }</style></svg>`,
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
