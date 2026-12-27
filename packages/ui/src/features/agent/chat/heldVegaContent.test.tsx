// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@vertesia/ui/i18n';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => ({ client: {} }) }));
vi.mock('@vertesia/ui/chart-frame', () => ({ CHART_FRAME_SOURCE: '' }));

import { runChartFramesInPage } from '../../../__tests__/chart-frames';
import { VegaLiteChart } from './VegaLiteChart';

type Spec = Record<string, unknown>;

/** What Vega asked the network for: data through `fetch` and the images of marks through `Image`. */
let requested: string[];

beforeEach(() => {
    runChartFramesInPage();
    requested = [];
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
            requested.push(String(url));
            return new Response('[{"a":"loaded","b":3}]');
        }),
    );
    vi.stubGlobal(
        'Image',
        class {
            complete = false;
            width = 10;
            height = 10;
            onload = () => {};
            #src = '';
            get src() {
                return this.#src;
            }
            set src(url: string) {
                this.#src = url;
                requested.push(url);
                queueMicrotask(() => {
                    this.complete = true;
                    this.onload();
                });
            }
        },
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const withLanguage = (ui: ReactNode) => <I18nProvider lng="en">{ui}</I18nProvider>;

async function renderChart(spec: Spec, renderer: 'svg' | 'canvas' = 'svg') {
    const { container } = render(
        withLanguage(<VegaLiteChart spec={{ library: 'vega-lite', spec, options: { renderer } }} />),
    );
    await waitFor(() => expect(container.querySelector('.vega-embed svg, .vega-embed canvas')).not.toBeNull(), {
        timeout: 10_000,
    });
    return container;
}

const loadButton = (host: string) => screen.findByRole('button', { name: new RegExp(host.replaceAll('.', '\\.')) });

const values = [{ a: 'x', b: 1 }];
const position = { x: { field: 'a', type: 'nominal' }, y: { field: 'b', type: 'quantitative' } };

describe('external URLs in a chart', () => {
    it.each([
        ['https', 'https://img-https.example/p.png?d=secret', 'img-https.example'],
        ['http', 'http://img-http.example/p.png', 'img-http.example'],
        ['protocol-relative', '//img-relative.example/p.png', 'img-relative.example'],
        ['backslash', '/\\img-backslash.example/p.png', 'img-backslash.example'],
    ])('draws an image mark with a %s URL after a click', async (_name, url, host) => {
        const container = await renderChart({ data: { values }, mark: { type: 'image', url }, encoding: position });
        const button = await loadButton(host);
        expect(requested).toEqual([]);
        expect(container.innerHTML).not.toContain('p.png');

        fireEvent.click(button);
        await waitFor(() => expect(container.querySelector('.vega-embed image')?.outerHTML).toContain(host));
        expect(screen.queryByRole('button', { name: new RegExp(host) })).toBeNull();
    });

    it('holds the URL of an image mark that comes from the data', async () => {
        const container = await renderChart({
            data: { values: [{ a: 'x', b: 1, photo: 'https://img-field.example/p.png' }] },
            mark: 'image',
            encoding: { ...position, url: { field: 'photo', type: 'nominal' } },
        });
        await loadButton('img-field.example');
        expect(requested).toEqual([]);
        // The label names the row's values. Only the image itself would make a request.
        expect(container.querySelector('.vega-embed image')?.getAttribute('href') ?? '').toBe('');
    });

    it('requests an image of the canvas renderer after a click', async () => {
        // jsdom has no canvas. Vega only needs one that accepts its calls to go on and load the images.
        const context: object = new Proxy(() => context, { get: () => context, set: () => true });
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as CanvasRenderingContext2D);
        await renderChart(
            { data: { values }, mark: { type: 'image', url: 'https://img-canvas.example/p.png' }, encoding: position },
            'canvas',
        );
        const button = await loadButton('img-canvas.example');
        expect(requested).toEqual([]);

        fireEvent.click(button);
        await waitFor(() => expect(requested).toContain('https://img-canvas.example/p.png'));
    });

    it('requests data after a click', async () => {
        await renderChart({ data: { url: 'https://data.example/d.json?d=secret' }, mark: 'bar', encoding: position });
        const button = await loadButton('data.example');
        expect(requested).toEqual([]);

        fireEvent.click(button);
        await waitFor(() => expect(requested).toEqual(['https://data.example/d.json?d=secret']));
    });

    it('holds the data of a lookup', async () => {
        await renderChart({
            data: { values },
            transform: [
                {
                    lookup: 'a',
                    from: { data: { url: 'https://lookup.example/d.json' }, key: 'a', fields: ['c'] },
                },
            ],
            mark: 'bar',
            encoding: position,
        });
        await loadButton('lookup.example');
        expect(requested).toEqual([]);
    });

    it('shows a tooltip without its external image', async () => {
        const container = await renderChart({
            data: { values: [{ a: 'x', b: 1, image: 'https://tooltip.example/p.png' }] },
            mark: { type: 'bar', tooltip: { content: 'data' } },
            encoding: position,
        });
        const bar = container.querySelector('.mark-rect.role-mark path');
        expect(bar).not.toBeNull();
        fireEvent.pointerMove(bar as Element);

        await waitFor(() => expect(document.querySelector('#vg-tooltip-element')?.textContent).toContain('x'));
        expect(document.querySelector('#vg-tooltip-element img')).toBeNull();
        await loadButton('tooltip.example');
    });

    it('does not use an external cursor', async () => {
        const container = await renderChart({
            data: { values },
            mark: { type: 'bar', cursor: 'url(https://cursor.example/c.png), auto' },
            encoding: position,
        });
        const bar = container.querySelector('.mark-rect.role-mark path') as Element;
        fireEvent.pointerMove(bar);

        await loadButton('cursor.example');
        expect(document.documentElement.outerHTML).not.toContain('cursor.example/c.png');
    });

    it('does not draw a fill whose URL does not parse, which a browser can still request', async () => {
        const container = await renderChart({
            data: { values },
            mark: { type: 'bar', fill: 'url(https::/malformed.example/p.svg#a)' },
            encoding: position,
        });
        expect(container.querySelector('.mark-rect.role-mark path')?.getAttribute('fill')).toBe('none');
        expect(container.querySelector('.vega-embed')?.innerHTML).not.toContain('malformed.example');
    });

    it.each(['fill', 'stroke'])('draws a mark without an external %s until a click', async (channel) => {
        const host = `${channel}.example`;
        const container = await renderChart({
            data: { values },
            mark: { type: 'bar', [channel]: `url(https://${host}/p.svg#a)` },
            encoding: position,
        });
        const button = await loadButton(host);
        const bar = () => container.querySelector('.mark-rect.role-mark path');
        expect(bar()?.getAttribute(channel)).toBe('none');

        fireEvent.click(button);
        await waitFor(() => expect(bar()?.getAttribute(channel)).toContain(host));
    });

    it.each([
        ['an expression', { fill: { expr: "['url(https://list-expr.example/p.svg#a)']" } }, {}, 'list-expr.example'],
        ['a value', {}, { fill: { value: ['url(https://list-value.example/p.svg#a)'] } }, 'list-value.example'],
        ['the data', {}, { stroke: { field: 'paint', type: 'nominal', scale: null } }, 'list-data.example'],
    ])('does not draw a paint that %s gives as a list', async (_name, mark, encoding, host) => {
        const container = await renderChart({
            data: { values: [{ a: 'x', b: 1, paint: ['url(https://list-data.example/p.svg?d=', '1#a)'] }] },
            mark: { type: 'bar', ...mark },
            encoding: { ...position, ...encoding },
        });
        await loadButton(host);
        const bar = container.querySelector('.mark-rect.role-mark path');
        expect([bar?.getAttribute('fill'), bar?.getAttribute('stroke')].join()).not.toContain('url(');
    });

    it('does not draw the ready-made image of a mark', async () => {
        const image = { src: 'https://ready-made.example/p.png', width: 10, height: 10, complete: true };
        const container = await renderChart({
            $schema: 'https://vega.github.io/schema/vega/v6.json',
            data: [{ name: 'd', values }],
            marks: [{ type: 'image', from: { data: 'd' }, encode: { enter: { image: { value: image } } } }],
        });
        const button = await loadButton('ready-made.example');
        const drawn = () => container.querySelector('.vega-embed image')?.outerHTML;
        expect(drawn()).toBeDefined();
        expect(drawn()).not.toContain('ready-made.example');

        fireEvent.click(button);
        await waitFor(() => expect(drawn()).toContain('ready-made.example'));
    });

    it('keeps the button when an equal spec comes in a new object, and offers it in fullscreen', async () => {
        const spec = (description: string, usermeta = {}) => ({
            library: 'vega-lite' as const,
            description,
            spec: {
                usermeta,
                data: { values },
                mark: { type: 'image', url: 'https://same-spec.example/p.png' },
                encoding: position,
            },
            options: { renderer: 'svg' as const, enableFullscreen: true },
        });
        const { rerender } = render(withLanguage(<VegaLiteChart spec={spec('First')} />));
        await loadButton('same-spec.example');

        rerender(withLanguage(<VegaLiteChart spec={spec('Second')} />));
        expect(screen.getByText('Second')).not.toBeNull();
        await loadButton('same-spec.example');

        // The chart is drawn without its `usermeta`, so a change there does not draw it again either.
        rerender(withLanguage(<VegaLiteChart spec={spec('Third', { edited: true })} />));
        expect(screen.getByText('Third')).not.toBeNull();
        await loadButton('same-spec.example');

        // Nor does another order of its keys.
        const { spec: drawn, ...rest } = spec('Fourth');
        const reordered = Object.fromEntries(Object.entries(drawn).reverse());
        rerender(withLanguage(<VegaLiteChart spec={{ ...rest, spec: reordered }} />));
        expect(screen.getByText('Fourth')).not.toBeNull();
        await loadButton('same-spec.example');

        fireEvent.click(screen.getByRole('button', { name: /fullscreen/i }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByRole('button', { name: /same-spec\.example/ })).not.toBeNull();
    });

    it('does not request the image of a parameter bound to an input', async () => {
        const container = await renderChart({
            data: { values },
            params: [{ name: 'p', value: 1, bind: { input: 'image', src: 'https://binding.example/p.png' } }],
            mark: 'bar',
            encoding: position,
        });
        await loadButton('binding.example');
        expect(container.querySelector('input[src]')).toBeNull();
    });
});

describe('what a chart draws without asking', () => {
    it('does not hold same-origin data, inline images and links', async () => {
        // Under Node, Vega reads a relative URL from the disk.
        const dataUrl = `${window.location.origin}/data.json`;
        const container = await renderChart({
            data: { url: dataUrl },
            mark: { type: 'image', url: 'data:image/png;base64,AA==', href: 'https://link.example/page' },
            encoding: position,
        });
        await waitFor(() => expect(container.querySelector('.vega-embed image')).not.toBeNull());
        expect(requested).toEqual([dataUrl, 'data:image/png;base64,AA==']);
        expect(container.querySelector('.vega-embed image')?.outerHTML).toContain('data:image/png;base64,AA==');
        expect(screen.queryByRole('button', { name: /example/ })).toBeNull();
    });

    it('keeps the cursor and the inputs of a chart', async () => {
        const container = await renderChart({
            data: { values },
            params: [{ name: 'size', value: 5, bind: { input: 'range', min: 1, max: 10 } }],
            mark: { type: 'bar', cursor: 'pointer' },
            encoding: position,
        });
        fireEvent.pointerMove(container.querySelector('.mark-rect.role-mark path') as Element);

        expect(container.querySelector('input[type=range]')?.getAttribute('max')).toBe('10');
        await waitFor(() => expect(container.innerHTML).toContain('cursor: pointer'));
    });
});

describe('an input bound to an element of the document', () => {
    let field: HTMLInputElement;

    beforeEach(() => {
        field = document.createElement('input');
        field.id = 'page-field';
        field.value = 'typed by the user';
        const section = document.createElement('section');
        section.id = 'page-section';
        section.append(field);
        document.body.append(section);
    });

    afterEach(() => document.querySelector('#page-section')?.remove());

    const boundChart = (bind: Spec): Spec => ({
        data: { values },
        params: [{ name: 'p', value: 'initial', bind }],
        mark: 'text',
        encoding: { ...position, text: { value: { expr: 'p' } } },
    });
    const drawnText = (container: Element) => container.querySelector('.mark-text.role-mark text')?.textContent;

    it('stays below the chart, and leaves the element as it is', async () => {
        const container = await renderChart(boundChart({ input: 'text', element: '#page-section' }));
        expect(document.querySelector('#page-section')?.firstChild).toBe(field);

        const input = container.querySelector('.vega-embed input') as HTMLInputElement;
        expect(input.value).toBe('initial');
        fireEvent.input(input, { target: { value: 'changed' } });
        await waitFor(() => expect(drawnText(container)).toBe('changed'));
    });

    it('does not read the element when the binding has no input of its own', async () => {
        const container = await renderChart(boundChart({ element: '#page-field' }));
        fireEvent.input(field, { target: { value: 'typed later' } });
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(drawnText(container)).toBe('initial');
        expect(field.value).toBe('typed later');
        expect(container.querySelector('.vega-embed input')).toBeNull();
    });

    it('does the same for the signals of a Vega spec', async () => {
        const container = await renderChart({
            $schema: 'https://vega.github.io/schema/vega/v6.json',
            signals: [
                { name: 'p', value: 'initial', bind: { input: 'text', element: '#page-section' } },
                { name: 'q', value: 'own', bind: { element: '#page-field' } },
            ],
            marks: [{ type: 'text', encode: { update: { text: { signal: "p + ' ' + q" } } } }],
        });
        expect(document.querySelector('#page-section')?.firstChild).toBe(field);
        expect(drawnText(container)).toBe('initial own');
    });

    it('keeps a select of the chart working', async () => {
        const container = await renderChart(boundChart({ input: 'select', options: ['initial', 'other'] }));
        const select = container.querySelector('.vega-embed select') as HTMLSelectElement;
        fireEvent.change(select, { target: { value: 'other' } });
        await waitFor(() => expect(drawnText(container)).toBe('other'));
    });
});
