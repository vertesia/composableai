// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readLoadedFonts } from './chartFrameFonts';

const face = (weight: string, status: string) => ({
    family: '"Inter"',
    weight,
    style: 'normal',
    unicodeRange: 'U+0-FF',
    status,
});

/** A stand-in for the rule class, which jsdom does not have. */
class FontFaceRule {
    constructor(private readonly properties: Record<string, string>) {}
    readonly style = { getPropertyValue: (name: string) => this.properties[name] ?? '' };
}
const rule = (weight: string, src: string) =>
    new FontFaceRule({ 'font-family': 'Inter', 'font-weight': weight, 'unicode-range': 'U+0-FF', src });

describe('readLoadedFonts', () => {
    let requested: string[];

    beforeEach(() => {
        requested = [];
        vi.stubGlobal('CSSFontFaceRule', FontFaceRule);
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string) => {
                requested.push(url);
                return new Response(new Uint8Array([1]));
            }),
        );
        const unreadable = {
            get cssRules(): never {
                throw new DOMException('cross-origin', 'SecurityError');
            },
        };
        const readable = {
            href: 'https://page.example/assets/app.css',
            cssRules: [
                rule('400', 'url("./inter-400.woff2") format("woff2"), url("./inter-400.woff")'),
                rule('600', 'url(/inter-600.woff2)'),
            ],
        };
        vi.spyOn(document, 'styleSheets', 'get').mockReturnValue([unreadable, readable] as unknown as StyleSheetList);
        Object.defineProperty(document, 'fonts', {
            configurable: true,
            value: Object.assign([face('400', 'loaded'), face('600', 'unloaded')], { load: vi.fn(async () => []) }),
        });
    });

    afterEach(() => {
        Reflect.deleteProperty(document, 'fonts');
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('reads the faces of the first font that the page has loaded, and no others', async () => {
        const fonts = await readLoadedFonts('Inter, sans-serif');
        expect(requested).toEqual(['https://page.example/assets/inter-400.woff2']);
        expect(fonts).toMatchObject([{ family: 'Inter', weight: '400', unicodeRange: 'U+0-FF' }]);
    });

    it('reads nothing for a font that is not a web font of the page', async () => {
        expect(await readLoadedFonts('system-ui, Inter')).toEqual([]);
        expect(requested).toEqual([]);
    });

    it('does not wait for a font that takes too long', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));
        const fonts = readLoadedFonts('Inter');
        await vi.advanceTimersByTimeAsync(5_000);
        expect(await fonts).toEqual([]);
        vi.useRealTimers();
    });

    it('leaves out a font that does not load', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
        expect(await readLoadedFonts('Inter')).toEqual([]);
    });
});
