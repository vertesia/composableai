// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@vertesia/ui/i18n';
import { describe, expect, it } from 'vitest';
import { ArtifactContentRenderer } from './ArtifactContentRenderer';
import { MarkdownRenderer } from './MarkdownRenderer';

function renderFence(svg: string) {
    return render(
        <I18nProvider lng="en">
            <MarkdownRenderer>{`\`\`\`mockup\n${svg}\n\`\`\``}</MarkdownRenderer>
        </I18nProvider>,
    ).container;
}

function renderArtifact(svg: string) {
    return render(
        <I18nProvider lng="en">
            <ArtifactContentRenderer renderType="mockup" path="files/drawing.svg" content={svg} />
        </I18nProvider>,
    ).container;
}

/** The markup of the drawing, without the button and the link text around it. */
function drawing(container: HTMLElement): string {
    return container.querySelector('svg:not(button svg)')?.outerHTML ?? '';
}

const svg = (body: string) => `<svg width="100" height="50"><text>Kept</text>${body}</svg>`;

/** Every way an inline SVG makes the browser request a URL without a click. The host is unique to each form. */
const EXTERNAL_FORMS: [form: string, body: string][] = [
    ['image href', '<image href="https://HOST/p.png?d=secret"/>'],
    ['image xlink:href', '<image xlink:href="https://HOST/p.png"/>'],
    ['http', '<image href="http://HOST/p.png"/>'],
    ['protocol-relative URL', '<image href="//HOST/p.png"/>'],
    ['backslash URL', '<image href="/\\HOST/p.png"/>'],
    ['feImage', '<filter id="f"><feImage href="https://HOST/p.png"/></filter>'],
    ['use of an external file', '<use href="https://HOST/s.svg#a"/>'],
    ['style attribute', '<rect style="fill:url(https://HOST/p.svg#a)"/>'],
    ['quoted url() in a style attribute', '<rect style="mask-image: url( \'https://HOST/p.png\' )"/>'],
    ['fill attribute', '<rect fill="url(https://HOST/p.svg#a)"/>'],
    ['filter attribute', '<rect filter="url(//HOST/p.svg#a)"/>'],
    ['mask attribute', '<rect mask="url(https://HOST/p.svg#a)"/>'],
    ['style element with @import', '<style>@import "https://HOST/a.css";</style>'],
    ['style element with url()', '<style>rect { background: url(https://HOST/p.png) }</style>'],
    ['style element with a font', '<style>@font-face { font-family: x; src: url("//HOST/f.woff2") }</style>'],
    ['style element with image-set()', '<style>rect { background: image-set("https://HOST/p.png" 1x) }</style>'],
    ['style element with an escaped URL', '<style>rect { background: url(\\68ttps://HOST/p.png) }</style>'],
    [
        'custom property used by another style element',
        '<style>:root { --u: "https://HOST/p.png" }</style><style>rect { mask-image: image-set(var(--u) 1x) }</style>',
    ],
    ['custom property of a style attribute', '<rect style="--u: \'https://HOST/p.png\'"/>'],
    ['a string after a comment with a quote', '<style>/* " */@import "https://HOST/a.css";</style>'],
    ['a string after an unusual token', '<style>a { --x: #url(x ")" ) } @import "https://HOST/a.css";</style>'],
    ['a string with an escaped quote', '<style>rect { background: image-set("//HOST/\\"/p.png" 1x) }</style>'],
    ['a URL with a user name', '<style>rect { background: url("//,@HOST/p.png") }</style>'],
    ['a URL whose user name looks like a host', '<style>@import "//localhost:3000,;(@HOST/a.css";</style>'],
    ['a line break after an escape', '<style>rect { background: url("\\2f\n/HOST/p.png") }</style>'],
    ['a line break after an escape in a fill', '<rect fill="url(\'\\2f&#10;/HOST/p.png\')"/>'],
    ['style element with an escaped function', '<style>rect { background: \\75rl(https://HOST/p.png) }</style>'],
];

describe.each([
    ['fence', renderFence],
    ['artifact', renderArtifact],
])('external URLs in a mockup %s', (kind, renderSvg) => {
    it.each(EXTERNAL_FORMS)('waits for a click: %s', (form, body) => {
        const host = `${kind}-${form.replace(/\W+/g, '-')}.example`.toLowerCase();
        const container = renderSvg(svg(body.replaceAll('HOST', host)));

        expect(drawing(container)).toContain('Kept');
        expect(drawing(container)).not.toContain(host);

        fireEvent.click(screen.getByRole('button', { name: new RegExp(host) }));
        expect(drawing(container)).toContain(host);
        expect(screen.queryByRole('button', { name: new RegExp(host) })).toBeNull();
    });
});

describe('what a mockup draws without asking', () => {
    it.each([
        ['a link', '<a href="https://link.example/page"><text>Go</text></a>', 'https://link.example/page'],
        ['an inline image', '<image href="data:image/png;base64,AA=="/>', 'data:image/png;base64,AA=='],
        ['a same-origin image', '<image href="/logo.png"/>', '/logo.png'],
        ['a gradient of the same drawing', '<rect fill="url(#gradient)"/>', 'url(#gradient)'],
        ['a symbol of the same drawing', '<use href="#icon"/>', '#icon'],
        ['plain styles', '<style>.a { fill: red }</style><rect class="a"/>', '.a { fill: red }'],
        [
            'local and inline URLs that contain two slashes',
            '<style>a { background: url(/assets//logo.png), url(data:image/png;base64,AA//BB==) }</style>',
            'url(/assets//logo.png), url(data:image/png;base64,AA//BB==)',
        ],
        [
            'a namespace with spaces around it',
            '<style>@namespace svg url( http://www.w3.org/2000/svg );</style>',
            'url( http://www.w3.org/2000/svg )',
        ],
        [
            'an embedded font with a generic type',
            '<style>@font-face { src: url(data:application/octet-stream;base64,AA==) }</style>',
            'url(data:application/octet-stream;base64,AA==)',
        ],
        [
            'an inline SVG in a stylesheet, with its namespace',
            '<style>rect { background: url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'/%3E") }</style>',
            'http://www.w3.org/2000/svg',
        ],
    ])('%s', (_name, body, expected) => {
        const container = renderFence(svg(body));
        expect(drawing(container)).toContain(expected);
        expect(container.querySelector('button')).toBeNull();
    });

    it('drops an inline stylesheet, which could request a URL itself', () => {
        const container = renderFence(svg('<style>@import "data:text/css;base64,QGltcG9ydA==";</style>'));
        expect(drawing(container)).toContain('@import "about:invalid"');
    });

    // Chromium requests `https://malformed.example/p.png` for each of these, although `new URL()` rejects them.
    it.each(['https::/malformed.example/p.png', '//:/malformed.example/p.png', 'https:@//malformed.example/p.png'])(
        'drops %s, which does not parse, from styles',
        (url) => {
            const container = renderFence(
                svg(`<style>a { mask: url(${url}) }</style><rect fill="url(${url})" style="cursor: url('${url}')"/>`),
            );
            expect(drawing(container)).toContain('Kept');
            expect(drawing(container)).not.toContain('malformed.example');
        },
    );

    it.each(['//( https://inner.example/")@outer.example/p.png', '//x(data:text/css,y)@outer.example/p.png'])(
        'drops %s, which becomes an external URL when only its inner part is replaced',
        (url) => {
            const container = renderFence(svg(`<style>rect { background: url("${url}") }</style>`));
            expect(drawing(container)).toContain('url("about:invalid"');
        },
    );

    it('names a URL in a text without holding the drawing', () => {
        const container = renderFence('<svg width="10" height="10"><text>See https://text.example/a</text></svg>');
        expect(drawing(container)).toContain('https://text.example/a');
        expect(container.querySelector('button')).toBeNull();
    });
});

it('asks once for all the hosts of a drawing, and not again when it is rendered again', () => {
    const drawn = svg('<image href="https://one.example/a.png"/><image href="https://two.example/b.png"/>');
    const { unmount } = render(
        <I18nProvider lng="en">
            <ArtifactContentRenderer renderType="mockup" path="files/drawing.svg" content={drawn} />
        </I18nProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /one\.example, two\.example/ }));
    unmount();

    const container = renderArtifact(drawn);
    expect(container.querySelectorAll('image')).toHaveLength(2);
    expect(container.querySelector('button')).toBeNull();
});
