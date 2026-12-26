// @vitest-environment jsdom

import { act, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@vertesia/ui/i18n';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => ({ client: {} }) }));
vi.mock('@vertesia/ui/chart-frame', () => ({ CHART_FRAME_SOURCE: 'the code of the frame' }));

import { CHART_FRAME_START_TIMEOUT_MS, ChartFrame, type ChartFrameHandle, type ChartFrameProps } from './ChartFrame';
import { buildChartFrameDocument } from './chartFrameDocument';
import type { ChartFrameEvent, ChartFrameRequest } from './chartFrameProtocol';
import { loadFrames, runChartFramesInPage } from './chartFrameTestUtils';
import { VegaLiteChart } from './VegaLiteChart';

type FrameSpec = ChartFrameProps['spec'];
const spec = (value: number): FrameSpec =>
    ({ data: { values: [{ a: value }] }, mark: 'point', encoding: { x: { field: 'a' } } }) as FrameSpec;

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('the document of a chart frame', () => {
    const policy = (allowsRequests: boolean) =>
        new DOMParser()
            .parseFromString(buildChartFrameDocument(allowsRequests), 'text/html')
            .querySelector('meta[http-equiv="Content-Security-Policy"]')
            ?.getAttribute('content');

    it('allows no request until the user accepted an external URL', () => {
        expect(policy(false)).not.toMatch(/https?:/);
        expect(policy(true)).toContain('img-src data: blob: https: http:');
    });
});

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
        vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue({
            postMessage,
        } as unknown as Window);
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
        const view = render(<ChartFrame {...frameProps} />);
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

    it('takes the size of its chart', async () => {
        await renderFrame(props());
        await send({ type: 'size', width: 640, height: 480 });
        await waitFor(() => expect(screen.getByTitle('Sales').style.height).toBe('480px'));
    });

    it('opens a link in a new tab, and only a web link', async () => {
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        await renderFrame(props());
        await send({ type: 'link', url: 'javascript:alert(1)' });
        await send({ type: 'link', url: 'https://link.example/page' });
        await waitFor(() => expect(open).toHaveBeenCalled());
        expect(open.mock.calls).toEqual([['https://link.example/page', '_blank', 'noopener,noreferrer']]);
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
        const onError = vi.fn();
        await renderFrame(props({ onError }));
        await send({ type: 'ready' });
        vi.useFakeTimers({ shouldAdvanceTime: true });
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

    it('shows the error of a spec that Vega cannot draw', async () => {
        render(chart({ data: { values: [] }, mark: 'point', transform: [{ filter: 'not an (expression' }] }));
        expect(await screen.findByText(/Cannot render Sales chart/)).not.toBeNull();
    });
});
