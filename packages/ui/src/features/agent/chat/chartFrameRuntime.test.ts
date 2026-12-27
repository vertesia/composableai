// @vitest-environment jsdom

import { View } from 'vega';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { ChartFrameEvent, ChartFrameRequest } from './chartFrameProtocol';
import { runChartFrame } from './chartFrameRuntime';

type DrawRequest = Extract<ChartFrameRequest, { type: 'draw' }>;

const TIMEOUT = { timeout: 10_000 };
const drawn: DrawRequest['spec'] = { data: { values: [{ a: 1 }] }, mark: 'point' };

/** The frame's own code, with the page's side of the port. */
function startFrame() {
    const { port1: page, port2: frame } = new MessageChannel();
    const root = document.createElement('div');
    document.body.append(root);
    const events: ChartFrameEvent[] = [];
    page.onmessage = ({ data }) => events.push(data);
    runChartFrame(frame, root);
    onTestFinished(() => {
        page.close();
        root.remove();
    });
    const post = (request: ChartFrameRequest) => page.postMessage(request);
    const draw = (id: number, spec: DrawRequest['spec']) =>
        post({
            type: 'draw',
            id,
            spec,
            renderer: 'svg',
            style: { colorScheme: 'light', color: 'black', fontFamily: 'serif', textAlign: 'start' },
            locale: { lang: 'en', dir: 'ltr' },
            acceptedUrls: [],
        });
    return { events, post, draw };
}

/** A chart that waits for its data, which `answer` sends. */
function slowChart(): { spec: DrawRequest['spec']; answer: () => void; fetch: ReturnType<typeof vi.fn> } {
    let answer = () => {};
    const rows = [{ image: 'https://images.example/late.png' }];
    const response = new Promise<Response>((resolve) => {
        answer = () => resolve(new Response(JSON.stringify(rows)));
    });
    const fetch = vi.fn(() => response);
    vi.stubGlobal('fetch', fetch);
    const url = `${window.location.origin}/slow.json`;
    return {
        spec: { data: { url }, mark: 'image', encoding: { url: { field: 'image', type: 'nominal' } } },
        answer,
        fetch,
    };
}

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const canvas = { toBlob: (done: (blob: Blob) => void) => done(new Blob(['png'])) };
    vi.spyOn(View.prototype, 'toCanvas').mockResolvedValue(canvas as unknown as HTMLCanvasElement);
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it('exports the chart that was the last one when the page asked, or none', async () => {
    const { events, post, draw } = startFrame();
    const { spec, answer, fetch } = slowChart();
    draw(1, spec);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled(), TIMEOUT);
    draw(2, drawn);
    post({ type: 'png', id: 10 });
    draw(3, drawn);
    post({ type: 'png', id: 11 });
    answer();

    await vi.waitFor(() => expect(events.filter(({ type }) => type === 'png')).toHaveLength(2), TIMEOUT);
    const [replaced, last] = events.filter((event) => event.type === 'png');
    // The second chart was never drawn. The first one is not what the page asked for.
    expect(replaced).toMatchObject({ id: 10, data: undefined });
    expect(last.id).toBe(11);
    expect(last.data).toBeDefined();
});

it('holds a URL that a chart finds late, and not when another chart already waits', async () => {
    const held = { type: 'held', url: 'https://images.example/late.png' };
    for (const isReplaced of [false, true]) {
        const { events, draw } = startFrame();
        const { spec, answer, fetch } = slowChart();
        draw(1, spec);
        await vi.waitFor(() => expect(fetch).toHaveBeenCalled(), TIMEOUT);
        if (isReplaced) draw(2, drawn);
        // The frame has the request before the data arrives.
        await new Promise((resolve) => setTimeout(resolve, 20));
        answer();
        await vi.waitFor(() => expect(events).toContainEqual({ type: 'drawn', id: isReplaced ? 2 : 1 }), TIMEOUT);
        if (isReplaced) expect(events).not.toContainEqual(held);
        else expect(events).toContainEqual(held);
    }
});
