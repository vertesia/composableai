// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { svgDimensions, svgFramePage } from './SvgFrame.js';

const root = (attributes: string) =>
    new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" ${attributes}/>`, 'image/svg+xml')
        .documentElement;

describe('svgDimensions', () => {
    it.each([
        ['width="900" height="1200"', { width: 900, height: 1200, viewBox: [0, 0, 900, 1200] }],
        ['viewBox="10 20 450 600"', { width: 450, height: 600, viewBox: [10, 20, 450, 600] }],
        [
            'width="900px" height="1200px" viewBox="0,0,450,600"',
            { width: 900, height: 1200, viewBox: [0, 0, 450, 600] },
        ],
        // A percentage is of a viewport this code does not know, so the viewBox gives the size.
        ['width="100%" height="100%" viewBox="0 0 30 40"', { width: 30, height: 40, viewBox: [0, 0, 30, 40] }],
        ['width="900" height="1200" viewBox="0 0 0 600"', { width: 900, height: 1200, viewBox: [0, 0, 900, 1200] }],
    ])('reads %s', (attributes, expected) => {
        expect(svgDimensions(root(attributes))).toEqual(expected);
    });

    it.each(['', 'width="100%" height="100%"', 'width="0" height="10"', 'viewBox="0 0 -1 5"', 'width="x" height="y"'])(
        'finds no size in <svg %s>',
        (attributes) => {
            expect(svgDimensions(root(attributes))).toBeUndefined();
        },
    );
});

describe('svgFramePage', () => {
    it('scales the document to the frame under a policy that only lets its fonts load', () => {
        const page = svgFramePage(
            '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200">' +
                '<style>@import url("https://fonts.googleapis.com/css2?family=Syne");</style><text>A &amp; B</text></svg>',
        );
        expect(page).toMatchObject({ width: 900, height: 1200 });
        const document = new DOMParser().parseFromString(page?.html ?? '', 'text/html');
        const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content');
        expect(policy).toContain("default-src 'none'");
        expect(policy).toContain('https://fonts.googleapis.com');
        expect(policy).not.toMatch(/script-src|connect-src|https:(?!\/\/fonts\.)/);
        const svg = document.querySelector('svg');
        expect(svg?.getAttribute('viewBox')).toBe('0 0 900 1200');
        expect(svg?.getAttribute('width')).toBe('100%');
        expect(svg?.querySelector('text')?.textContent).toBe('A & B');
        // The policy comes before the document, so it governs everything the document loads.
        expect(page?.html.indexOf('Content-Security-Policy')).toBeLessThan(page?.html.indexOf('<svg') ?? 0);
    });

    it.each([
        '',
        'not xml <',
        '<html xmlns="http://www.w3.org/1999/xhtml"/>',
        '<svg xmlns="http://www.w3.org/2000/svg"/>',
    ])('returns nothing for %j', (text) => {
        expect(svgFramePage(text)).toBeUndefined();
    });
});
