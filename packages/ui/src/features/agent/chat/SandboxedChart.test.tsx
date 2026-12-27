// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@vertesia/ui/i18n';
import { createRef } from 'react';
import type { VisualizationSpec } from 'vega-embed';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@vertesia/ui/chart-frame', () => ({ CHART_FRAME_SOURCE: 'the code of the frame' }));

import { loadFrames, runChartFramesInPage } from '../../../__tests__/chart-frames';
import type { ChartFrameRequest } from './chartFrameProtocol';
import { SandboxedChart, type SandboxedChartHandle, type SandboxedChartProps } from './SandboxedChart';

const TIMEOUT = { timeout: 10_000 };
const spec = (extra: object = {}) =>
    ({ data: { values: [{ a: 1 }] }, mark: 'point', encoding: { x: { field: 'a' } }, ...extra }) as VisualizationSpec;

function renderChart(props: Partial<SandboxedChartProps>) {
    return render(
        <I18nProvider lng="en">
            <SandboxedChart
                spec={spec()}
                renderer="svg"
                title="Sales"
                isDarkMode={false}
                onError={vi.fn()}
                {...props}
            />
        </I18nProvider>,
    );
}

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('SandboxedChart', () => {
    it('leaves the page alone when an input names one of its elements', async () => {
        runChartFramesInPage();
        const onDrawn = vi.fn();
        const params = [{ name: 'size', value: 5, bind: { input: 'range', element: 'body' } }];
        renderChart({ spec: spec({ params }), onDrawn });
        await waitFor(() => expect(onDrawn).toHaveBeenCalled(), TIMEOUT);
        const input = document.querySelector('input[type="range"]');
        expect(input?.closest('iframe')).toBe(screen.getByTitle('Sales'));
    });

    it('draws without an external URL until the user loads it, and then draws again', async () => {
        runChartFramesInPage();
        const onDrawn = vi.fn();
        const url = 'https://images.example/logo.png';
        renderChart({
            spec: spec({ mark: 'image', encoding: { url: { value: url } } }),
            onDrawn,
        });
        const button = await screen.findByRole('button', { name: /images\.example/ }, TIMEOUT);
        await waitFor(() => expect(onDrawn).toHaveBeenCalledTimes(1), TIMEOUT);
        const frame = screen.getByTitle('Sales');

        fireEvent.click(button);
        expect(screen.queryByRole('button')).toBeNull();
        // The policy of the first frame allows no request.
        expect(screen.getByTitle('Sales')).not.toBe(frame);
        expect(screen.getByTitle('Sales').getAttribute('srcdoc')).toContain('img-src data: blob: https: http:');
    });

    describe('with the page side only', () => {
        let requests: ChartFrameRequest[];
        beforeEach(() => {
            requests = [];
            const postMessage = (_start: unknown, _origin: string, [port]: [MessagePort]) => {
                port.onmessage = ({ data }) => {
                    requests.push(data);
                    if (data.type === 'png') port.postMessage({ type: 'png', id: data.id, data: new ArrayBuffer(3) });
                };
            };
            vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue([
                { postMessage },
            ] as unknown as Window);
            loadFrames();
        });

        it('does not let the spec choose the options of vega-embed', async () => {
            renderChart({ spec: spec({ usermeta: { embedOptions: { renderer: 'canvas' } } }) });
            await waitFor(() => expect(requests).toHaveLength(1));
            expect(requests[0]).toMatchObject({ type: 'draw', spec: spec() });
            expect(requests[0]).not.toHaveProperty('spec.usermeta');
        });

        it('sends the alignment of the page', async () => {
            document.body.style.textAlign = 'center';
            renderChart({});
            await waitFor(() => expect(requests).toHaveLength(1));
            document.body.style.textAlign = '';
            expect(requests[0]).toMatchObject({ style: { textAlign: 'center' } });
        });

        it('exports a hidden chart, whose inputs take no focus', async () => {
            const ref = createRef<SandboxedChartHandle>();
            renderChart({ ref, isHidden: true });
            await waitFor(() => expect(requests).toHaveLength(1));
            expect(screen.getByTitle('Sales').closest('[inert]')).not.toBeNull();
            const png = await act(async () => ref.current?.toPng());
            expect(png?.size).toBe(3);
        });
    });
});
