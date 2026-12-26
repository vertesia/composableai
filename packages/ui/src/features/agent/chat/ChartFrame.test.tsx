// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@vertesia/ui/i18n';
import { createRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => ({ client: {} }) }));
vi.mock('@vertesia/ui/chart-frame', () => ({ CHART_FRAME_SOURCE: 'the code of the frame' }));

import { loadFrames, runChartFramesInPage } from '../../../__tests__/chart-frames';
import { acceptUrls } from '../../../widgets/markdown/externalUrlPolicy';
import { CHART_FRAME_START_TIMEOUT_MS, ChartFrame, type ChartFrameHandle, type ChartFrameProps } from './ChartFrame';
import { buildChartFrameDocument } from './chartFrameDocument';
import * as chartFrameFonts from './chartFrameFonts';
import { type ChartFrameEvent, type ChartFrameRequest, readChartFrameEvent } from './chartFrameProtocol';
import { VegaLiteChart } from './VegaLiteChart';

type FrameSpec = ChartFrameProps['spec'];
const spec = (value: number): FrameSpec =>
    ({ data: { values: [{ a: value }] }, mark: 'point', encoding: { x: { field: 'a' } } }) as FrameSpec;

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('the document of a chart frame', () => {
    const parse = (allowsRequests: boolean, title = 'Sales') =>
        new DOMParser().parseFromString(buildChartFrameDocument(title, allowsRequests), 'text/html');
    const policy = (allowsRequests: boolean) =>
        parse(allowsRequests).querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content');

    it('allows no request until the user accepted an external URL', () => {
        expect(policy(false)).not.toMatch(/https?:/);
        expect(policy(true)).toContain('img-src data: blob: https: http:');
    });

    it('draws the chart in an inner frame, which the policy around it keeps from navigating', () => {
        for (const allowsRequests of [false, true]) {
            expect(policy(allowsRequests)).toContain("default-src 'none'");
            expect(policy(allowsRequests)).not.toMatch(/frame-src|child-src/);
            const doc = parse(allowsRequests);
            expect(doc.querySelector('script')).toBeNull();
            expect(doc.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-scripts');
            expect(doc.querySelector('iframe')?.getAttribute('srcdoc')).toContain('<div id="root">');
        }
    });

    it('keeps the title in its attribute', () => {
        const title = '"><script>alert(1)</script>&quot;';
        const doc = parse(false, title);
        expect(doc.querySelector('iframe')?.getAttribute('title')).toBe(title);
        expect(doc.querySelector('script')).toBeNull();
    });
});

describe('a message of a chart frame', () => {
    it('is ignored unless it has the shape of one', () => {
        const malformed = [
            null,
            'ready',
            { type: 'constructor' },
            { type: 'error', id: 1, message: { a: 1 } },
            { type: 'error', message: 'without id' },
            { type: 'held', url: ['https://a.example'] },
            { type: 'link' },
            { type: 'size', width: '5', height: 5 },
            { type: 'size', width: Number.NaN, height: 5 },
            { type: 'size', width: 5, height: -1 },
        ];
        expect(malformed.map(readChartFrameEvent)).toEqual(malformed.map(() => undefined));
        expect(readChartFrameEvent({ type: 'png', id: 1, data: 'text' })).toEqual({ type: 'png', id: 1 });
    });

    it('cannot make the page endless', () => {
        expect(readChartFrameEvent({ type: 'size', width: 5, height: 5e6 })).toEqual({
            type: 'size',
            width: 5,
            height: 10_000,
        });
    });
});

const English = ({ children }: { children: ReactNode }) => <I18nProvider lng="en">{children}</I18nProvider>;

describe('ChartFrame', () => {
    /** What the page sent to the frame, and the frame's side of the port. */
    let requests: ChartFrameRequest[];
    let start: { source: string } | undefined;
    let framePort: MessagePort | undefined;
    const send = (event: ChartFrameEvent) => act(async () => framePort?.postMessage(event));

    beforeEach(() => {
        requests = [];
        start = undefined;
        framePort = undefined;
        const postMessage = (message: { source: string }, _origin: string, [port]: [MessagePort]) => {
            start = message;
            framePort = port;
            port.onmessage = ({ data }) => requests.push(data);
        };
        // The frame draws the chart in a second one inside it.
        vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue([
            { postMessage },
        ] as unknown as Window);
        loadFrames();
    });
    afterEach(() => framePort?.close());

    function props(overrides: Partial<ChartFrameProps> = {}): ChartFrameProps {
        return {
            spec: spec(1),
            renderer: 'canvas',
            title: 'Sales',
            isDarkMode: false,
            onError: vi.fn(),
            onHeldUrl: vi.fn(),
            ...overrides,
        };
    }

    async function renderFrame(frameProps: ChartFrameProps) {
        const view = render(<ChartFrame {...frameProps} />, { wrapper: English });
        await waitFor(() => expect(requests).toHaveLength(1));
        return view;
    }

    it('runs its scripts without access to the page', async () => {
        await renderFrame(props());
        const frame = screen.getByTitle('Sales');
        expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
        expect(start).toEqual({ source: 'the code of the frame' });
    });

    it('draws a changed spec, and not an equal one in a new object', async () => {
        const { rerender } = await renderFrame(props());
        rerender(<ChartFrame {...props({ spec: spec(1) })} />);
        rerender(<ChartFrame {...props({ spec: spec(2) })} />);
        await waitFor(() => expect(requests).toHaveLength(2));
        expect(requests[1]).toMatchObject({ type: 'draw', spec: spec(2) });
    });

    it('ignores an error about a spec that was replaced', async () => {
        const onError = vi.fn();
        const { rerender } = await renderFrame(props({ onError }));
        rerender(<ChartFrame {...props({ onError, spec: spec(2) })} />);
        await waitFor(() => expect(requests).toHaveLength(2));

        await send({ type: 'error', id: 1, message: 'old' });
        await send({ type: 'error', id: 2, message: 'new' });
        await waitFor(() => expect(onError).toHaveBeenCalled());
        expect(onError.mock.calls).toEqual([['new']]);
    });

    it('takes the height of its chart, and its width only where the container scrolls', async () => {
        const { rerender } = await renderFrame(props());
        await send({ type: 'size', width: 640, height: 480 });
        const { style } = screen.getByTitle('Sales');
        await waitFor(() => expect(style.height).toBe('480px'));
        expect(style.minWidth).toBe('');
        rerender(<ChartFrame {...props({ fitsChartWidth: true })} />);
        expect(style.minWidth).toBe('640px');
    });

    it('opens a link in a new tab, and only a web link', async () => {
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        await renderFrame(props());
        screen.getByTitle('Sales').focus();
        await send({ type: 'link', url: 'javascript:alert(1)' });
        await send({ type: 'link', url: 'https://link.example/page' });
        await waitFor(() => expect(open).toHaveBeenCalled());
        expect(open.mock.calls).toEqual([['https://link.example/page', '_blank', 'noopener,noreferrer']]);
    });

    it('opens a link in a shadow root', async () => {
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        const host = document.body.appendChild(document.createElement('div'));
        onTestFinished(() => host.remove());
        const container = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('div'));
        render(<ChartFrame {...props()} />, { wrapper: English, container });
        const frame = container.querySelector('iframe') as HTMLIFrameElement;
        fireEvent.load(frame);
        await waitFor(() => expect(requests).toHaveLength(1));
        frame.focus();
        await send({ type: 'link', url: 'https://link.example/page' });
        await waitFor(() => expect(open).toHaveBeenCalledOnce());
    });

    it('connects each load of the frame to its own window', async () => {
        const windows = [vi.fn(), vi.fn()].map((postMessage) => ({ postMessage }));
        const contentWindow = vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get');
        contentWindow.mockReturnValue([windows[0]] as unknown as Window);
        const fonts = Promise.withResolvers<[]>();
        vi.spyOn(chartFrameFonts, 'readLoadedFonts').mockReturnValue(fonts.promise);
        render(<ChartFrame {...props()} />, { wrapper: English });
        // The effect of the first load runs, and waits for the fonts.
        await waitFor(() => expect(chartFrameFonts.readLoadedFonts).toHaveBeenCalledOnce());
        contentWindow.mockReturnValue([windows[1]] as unknown as Window);
        await act(async () => fonts.resolve([]));
        expect(windows[0].postMessage).toHaveBeenCalledOnce();
        expect(windows[1].postMessage).not.toHaveBeenCalled();
    });

    it('opens no link when the last click was not in the frame', async () => {
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        const onEscape = vi.fn();
        await renderFrame(props({ onEscape }));
        await send({ type: 'link', url: 'https://link.example/page' });
        await send({ type: 'escape' });
        await waitFor(() => expect(onEscape).toHaveBeenCalled());
        expect(open).not.toHaveBeenCalled();
    });

    it('draws again when the browser loads the frame again', async () => {
        await renderFrame(props());
        const firstPort = framePort;
        fireEvent.load(screen.getByTitle('Sales'));
        await waitFor(() => expect(requests).toHaveLength(2));
        expect(framePort).not.toBe(firstPort);
        expect(requests[1]).toMatchObject({ type: 'draw', spec: spec(1) });
    });

    it('sends the direction of the page', async () => {
        document.documentElement.lang = 'ar';
        document.body.style.direction = 'rtl';
        onTestFinished(() => {
            document.documentElement.lang = '';
            document.body.style.direction = '';
        });
        await renderFrame(props());
        expect(requests[0]).toMatchObject({ locale: { lang: 'ar', dir: 'rtl' } });
    });

    it('still holds a URL that was accepted in another chart, which its own policy blocks', async () => {
        const { rerender } = await renderFrame(props());
        acceptUrls(['https://accepted.example/data.json']);
        rerender(<ChartFrame {...props({ spec: spec(2) })} />);
        await waitFor(() => expect(requests).toHaveLength(2));
        expect(requests[1]).toMatchObject({ acceptedUrls: [] });
    });

    it('reports Escape pressed in the frame', async () => {
        const onEscape = vi.fn();
        await renderFrame(props({ onEscape }));
        await send({ type: 'escape' });
        await waitFor(() => expect(onEscape).toHaveBeenCalledOnce());
    });

    it('exports a PNG, and rejects when the frame has none', async () => {
        const ref = createRef<ChartFrameHandle>();
        await renderFrame(props({ ref }));

        const exportWith = async (data: ArrayBuffer | undefined) => {
            const png = ref.current?.toPng();
            png?.catch(() => {}); // Rejects before the test gets to await it.
            await waitFor(() => expect(requests.at(-1)?.type).toBe('png'));
            const { id } = requests.pop() as { id: number };
            await send({ type: 'png', id, data });
            return png;
        };

        const png = await exportWith(new Uint8Array([1, 2, 3]).buffer);
        expect(png?.type).toBe('image/png');
        expect(png?.size).toBe(3);
        await expect(exportWith(undefined)).rejects.toThrow('could not be exported');
    });

    it('reports a frame that never starts', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const onError = vi.fn();
        await renderFrame(props({ onError }));
        await act(() => vi.advanceTimersByTimeAsync(CHART_FRAME_START_TIMEOUT_MS));
        expect(onError).toHaveBeenCalledWith('The chart did not start');
    });

    it('waits for as long as it takes once the frame has started', async () => {
        // Before the frame starts its timer, or the test would not control it.
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const onError = vi.fn();
        const onEscape = vi.fn();
        await renderFrame(props({ onError, onEscape }));
        await send({ type: 'ready' });
        await send({ type: 'escape' });
        await waitFor(() => expect(onEscape).toHaveBeenCalled());
        await act(() => vi.advanceTimersByTimeAsync(2 * CHART_FRAME_START_TIMEOUT_MS));
        expect(onError).not.toHaveBeenCalled();
    });
});

describe('VegaLiteChart in its frame', () => {
    beforeEach(() => {
        runChartFramesInPage();
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    const chart = (chartSpec: object) => (
        <I18nProvider lng="en">
            <VegaLiteChart
                spec={{
                    library: 'vega-lite',
                    title: 'Sales',
                    spec: chartSpec as Record<string, unknown>,
                    options: { renderer: 'svg', enableFullscreen: true },
                }}
            />
        </I18nProvider>
    );

    it('does not wait for the data of a chart that was replaced', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        // Never answers, not even when it is aborted, like the image of a mark.
        const fetch = vi.fn((_url: string, _init: RequestInit) => new Promise(() => {}));
        vi.stubGlobal('fetch', fetch);
        onTestFinished(() => {
            vi.unstubAllGlobals();
        });
        const { container, rerender } = render(
            chart({ data: { url: `${window.location.origin}/slow.json` }, mark: 'point' }),
        );
        await waitFor(() => expect(fetch).toHaveBeenCalled(), { timeout: 10_000 });
        rerender(chart({ data: { values: [{ a: 1 }] }, mark: 'bar', encoding: { x: { field: 'a' } } }));
        await waitFor(() => expect(container.querySelector('.mark-rect.role-mark path')).not.toBeNull());
        expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
    });

    it('shows the error of a spec that Vega cannot draw', async () => {
        render(chart({ data: { values: [] }, mark: 'point', transform: [{ filter: 'not an (expression' }] }));
        expect(await screen.findByText(/Cannot render Sales chart/)).not.toBeNull();
    });
});
