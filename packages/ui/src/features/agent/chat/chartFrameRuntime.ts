import * as vega from 'vega';
import embed, { type Result } from 'vega-embed';
import { acceptUrls, isHeldUrl } from '../../../widgets/markdown/externalUrlPolicy';
import type { ChartFrameEvent, ChartFrameFont, ChartFrameRequest } from './chartFrameProtocol';
import { heldUrlEmbedOptions } from './vegaExternalContent';

type DrawRequest = Extract<ChartFrameRequest, { type: 'draw' }>;

/** The resolution of a copied or exported chart, relative to its size on the page. */
const PNG_SCALE = 2;

/**
 * Draws the charts the page sends through `port` into `root`. This is the code of the sandboxed frame
 * (chartFrameDocument.ts): it has no access to the page, and what it asks of the page goes through the port.
 */
export function runChartFrame(port: MessagePort, root: HTMLElement): void {
    const doc = root.ownerDocument;
    const post = (event: ChartFrameEvent) => port.postMessage(event);
    let result: Result | undefined;
    let latestId = 0;
    let queue = Promise.resolve();

    const draw = async ({ id, spec, renderer, style, acceptedUrls }: DrawRequest) => {
        // A newer chart is already waiting.
        if (id !== latestId) return;
        result?.finalize();
        result = undefined;
        Object.assign(doc.documentElement.style, style);
        acceptUrls(acceptedUrls);
        try {
            result = await embed(root, spec, {
                actions: false,
                ...heldUrlEmbedOptions(vega, renderer, {
                    onHeldUrl: (url) => post({ type: 'held', url }),
                    onNewView: () => post({ type: 'view' }),
                    onLink: (url) => post({ type: 'link', url }),
                }),
            });
            post({ type: 'drawn', id });
        } catch (err: unknown) {
            post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
        }
    };

    const addFonts = async (fonts: ChartFrameFont[]) => {
        await Promise.all(
            fonts.map(async ({ family, data, ...descriptors }) => {
                try {
                    doc.fonts.add(await new FontFace(family, data, descriptors).load());
                } catch (err: unknown) {
                    console.warn(`The chart is drawn without the font ${family}:`, err);
                }
            }),
        );
    };

    const exportPng = async (id: number) => {
        let data: ArrayBuffer | undefined;
        try {
            const canvas = await result?.view.toCanvas(PNG_SCALE);
            const blob = await new Promise<Blob | null>((resolve) => {
                if (canvas) canvas.toBlob(resolve, 'image/png');
                else resolve(null);
            });
            data = await blob?.arrayBuffer();
        } catch (err: unknown) {
            console.error('Failed to export the chart:', err);
        }
        post({ type: 'png', id, data });
    };

    port.onmessage = ({ data }: MessageEvent<ChartFrameRequest>) => {
        if (data.type === 'draw') latestId = data.id;
        // One at a time: vega-embed draws into the same element.
        queue = queue.then(() => {
            switch (data.type) {
                case 'fonts':
                    return addFonts(data.fonts);
                case 'draw':
                    return draw(data);
                case 'png':
                    return exportPng(data.id);
            }
        });
    };

    new ResizeObserver(() => {
        const { width, height } = root.getBoundingClientRect();
        post({ type: 'size', width: Math.ceil(width), height: Math.ceil(height) });
    }).observe(root);

    doc.addEventListener('keydown', ({ key }) => {
        if (key === 'Escape') post({ type: 'escape' });
    });

    // The frame's own policy blocks a request that got past the checks of heldUrlEmbedOptions().
    doc.addEventListener('securitypolicyviolation', ({ blockedURI }) => {
        if (isHeldUrl(blockedURI)) post({ type: 'held', url: blockedURI });
    });

    post({ type: 'ready' });
}
