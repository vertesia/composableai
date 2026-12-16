import fs from 'node:fs';
import path from 'node:path';
import { dir } from 'tmp-promise';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@temporalio/activity', () => ({
    log: { warn: vi.fn(), debug: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { log } from '@temporalio/activity';
import {
    fontFiles,
    googleFontStylesheets,
    prepareSvgFonts,
    SVG_FONT_MAX_FILE_BYTES,
    SVG_FONT_MAX_FILES,
    SVG_FONT_MAX_SVG_BYTES,
} from './svg-fonts.js';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const LOBSTER_CSS = 'https://fonts.googleapis.com/css2?family=Lobster';
const PLAYFAIR_CSS = 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700&display=swap';
const LOBSTER_TTF = 'https://fonts.gstatic.com/s/lobster/v32/lobster.ttf';
const PLAYFAIR_TTF = 'https://fonts.gstatic.com/s/playfairdisplay/v40/playfair-700.ttf';

const face = (family: string, url: string) =>
    `@font-face { font-family: '${family}'; src: url(${url}) format('truetype'); }`;

describe('googleFontStylesheets', () => {
    it('finds Google Fonts imports, as url() or a string, with entities decoded', () => {
        const svg =
            `<svg ${NS}><style>@import url("https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700&amp;display=swap");` +
            ` @import '${LOBSTER_CSS}'; text { fill: red }</style></svg>`;
        expect(googleFontStylesheets(svg).sort()).toEqual([LOBSTER_CSS, PLAYFAIR_CSS].sort());
    });

    it('reads every style element: CDATA, a prefixed one, nested ones', () => {
        const svg =
            `<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:defs><svg:style><![CDATA[@import url(${LOBSTER_CSS}); a > b {}]]></svg:style></svg:defs>` +
            `<svg:g><svg:style>@import url("${PLAYFAIR_CSS.replaceAll('&', '&amp;')}");</svg:style></svg:g></svg:svg>`;
        expect(googleFontStylesheets(svg).sort()).toEqual([LOBSTER_CSS, PLAYFAIR_CSS].sort());
    });

    it('returns no other import: other hosts, look-alikes, relative and plain http addresses', () => {
        const svg =
            `<svg ${NS}><style>@import url("https://evil.example/a.css"); @import url("https://fonts.googleapis.com.evil.example/b.css");` +
            ' @import url("/fonts.googleapis.com/c.css"); @import url("http://fonts.googleapis.com/css2?family=X");' +
            ' @import url("file:///etc/passwd");</style><text font-family="Lobster">fonts.googleapis.com</text></svg>';
        expect(googleFontStylesheets(svg)).toEqual([]);
    });
});

describe('fontFiles', () => {
    it('lists the Google font files of the font faces, once each, and nothing else', () => {
        const css =
            face('Lobster', LOBSTER_TTF) +
            face('Lobster', LOBSTER_TTF) +
            face('Other', 'https://evil.example/x.ttf') +
            `body { background: url(${PLAYFAIR_TTF}) }`;
        expect(fontFiles(css)).toEqual([LOBSTER_TTF]);
    });
});

describe('prepareSvgFonts', () => {
    const fetchMock = vi.fn<typeof fetch>();
    let directory: string;
    let cleanup: () => Promise<void>;

    const stage = async (svg: string) => {
        const svgPath = path.join(directory, 'svg', 'input.svg');
        await fs.promises.mkdir(path.dirname(svgPath), { recursive: true });
        await fs.promises.writeFile(svgPath, svg);
        return svgPath;
    };
    const fontsDirectory = () => path.join(directory, 'fonts');
    const fetched = () => fetchMock.mock.calls.map(([input]) => String(input)).sort();

    beforeEach(async () => {
        ({ path: directory, cleanup } = await dir({ unsafeCleanup: true }));
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        vi.mocked(log.warn).mockClear();
    });

    afterEach(async () => {
        vi.unstubAllGlobals();
        await cleanup();
    });

    const serveFonts = () =>
        fetchMock.mockImplementation(async (input) => {
            const url = String(input);
            if (url === LOBSTER_CSS) return new Response(face('Lobster', LOBSTER_TTF));
            if (url === PLAYFAIR_CSS) return new Response(face('Playfair Display', PLAYFAIR_TTF));
            if (url === LOBSTER_TTF) return new Response(new Uint8Array([1, 2, 3]));
            if (url === PLAYFAIR_TTF) return new Response(new Uint8Array([4, 5]));
            throw new Error(`unexpected fetch of ${url}`);
        });

    it('fetches the imported fonts beside the SVG and writes a fontconfig file that adds them', async () => {
        serveFonts();
        const svgPath = await stage(
            `<svg ${NS}><style>@import url("${LOBSTER_CSS}"); @import url("${PLAYFAIR_CSS.replaceAll('&', '&amp;')}");</style></svg>`,
        );

        const config = await prepareSvgFonts(svgPath, fontsDirectory());

        expect(config).toBe(path.join(directory, 'fonts.conf'));
        expect(fetched()).toEqual([LOBSTER_CSS, LOBSTER_TTF, PLAYFAIR_CSS, PLAYFAIR_TTF].sort());
        for (const [, init] of fetchMock.mock.calls) expect(init).toMatchObject({ redirect: 'error' });
        const fonts = (await fs.promises.readdir(fontsDirectory())).sort();
        expect(fonts).toEqual(['font-0.ttf', 'font-1.ttf']);
        const sizes = await Promise.all(
            fonts.map(async (font) => (await fs.promises.stat(path.join(fontsDirectory(), font))).size),
        );
        expect(sizes.sort()).toEqual([2, 3]);

        const conf = await fs.promises.readFile(config as string, 'utf8');
        expect(conf).toContain(`<dir>${fontsDirectory()}</dir>`);
        expect(conf).toContain('<include ignore_missing="yes">/etc/fonts/fonts.conf</include>');
        expect(conf).toContain(`<cachedir>${path.join(directory, 'fontconfig-cache')}</cachedir>`);
        // The fonts are out of the reach of the SVG, which rsvg-convert lets load files from its own directory only.
        expect(path.relative(path.dirname(svgPath), fontsDirectory()).startsWith('..')).toBe(true);
    });

    it('fetches nothing for an SVG that imports no Google font', async () => {
        const svgPath = await stage(`<svg ${NS}><style>@import url("https://evil.example/a.css");</style></svg>`);
        expect(await prepareSvgFonts(svgPath, fontsDirectory())).toBeUndefined();
        expect(await prepareSvgFonts(await stage(`<svg ${NS}><rect/></svg>`), fontsDirectory())).toBeUndefined();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('reads no SVG over the size limit', async () => {
        const svgPath = await stage(
            `<svg ${NS}><style>@import url("${LOBSTER_CSS}");</style><!--${'x'.repeat(SVG_FONT_MAX_SVG_BYTES)}--></svg>`,
        );
        expect(await prepareSvgFonts(svgPath, fontsDirectory())).toBeUndefined();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('keeps the fonts it could fetch, and warns about the others', async () => {
        fetchMock.mockImplementation(async (input) => {
            const url = String(input);
            if (url === LOBSTER_CSS) return new Response(face('Lobster', LOBSTER_TTF));
            if (url === LOBSTER_TTF) return new Response(new Uint8Array([1]));
            return new Response('', { status: 503 });
        });
        const svgPath = await stage(
            `<svg ${NS}><style>@import url("${LOBSTER_CSS}"); @import url("${PLAYFAIR_CSS.replaceAll('&', '&amp;')}");</style></svg>`,
        );

        expect(await prepareSvgFonts(svgPath, fontsDirectory())).toBeDefined();
        expect(await fs.promises.readdir(fontsDirectory())).toEqual(['font-0.ttf']);
        expect(log.warn).toHaveBeenCalledTimes(1);
    });

    it('draws with the system fonts when no font can be fetched, a font is too large, or fetching fails', async () => {
        const svgPath = await stage(`<svg ${NS}><style>@import url("${LOBSTER_CSS}");</style></svg>`);

        fetchMock.mockRejectedValue(new Error('network down'));
        expect(await prepareSvgFonts(svgPath, fontsDirectory())).toBeUndefined();

        fetchMock.mockReset();
        fetchMock.mockImplementation(async (input) =>
            String(input) === LOBSTER_CSS
                ? new Response(face('Lobster', LOBSTER_TTF))
                : new Response(new Uint8Array(SVG_FONT_MAX_FILE_BYTES + 1)),
        );
        expect(await prepareSvgFonts(svgPath, fontsDirectory())).toBeUndefined();
        expect(log.warn).toHaveBeenCalled();
    });

    it('fetches at most the file limit', async () => {
        const many = Array.from({ length: SVG_FONT_MAX_FILES + 4 }, (_, index) =>
            face(`F${index}`, `https://fonts.gstatic.com/s/f/${index}.ttf`),
        ).join('');
        fetchMock.mockImplementation(async (input) =>
            String(input) === LOBSTER_CSS ? new Response(many) : new Response(new Uint8Array([1])),
        );
        const svgPath = await stage(`<svg ${NS}><style>@import url("${LOBSTER_CSS}");</style></svg>`);

        await prepareSvgFonts(svgPath, fontsDirectory());
        expect(await fs.promises.readdir(fontsDirectory())).toHaveLength(SVG_FONT_MAX_FILES);
    });

    it('stops fetching when the activity is cancelled', async () => {
        fetchMock.mockImplementation(
            (_input, init) =>
                new Promise((_resolve, reject) => {
                    // As fetch does: a signal aborted already rejects at once.
                    if (init?.signal?.aborted) reject(init.signal.reason);
                    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
                }),
        );
        const svgPath = await stage(`<svg ${NS}><style>@import url("${LOBSTER_CSS}");</style></svg>`);
        const cancel = new AbortController();
        const pending = prepareSvgFonts(svgPath, fontsDirectory(), cancel.signal);
        cancel.abort(new Error('cancelled'));
        expect(await pending).toBeUndefined();
        expect(log.warn).not.toHaveBeenCalled();
    });
});
