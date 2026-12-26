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
    /** Aborted when another chart replaces the one that is drawn. */
    let loading = new AbortController();

    const draw = async ({ id, spec, renderer, style, locale, acceptedUrls }: DrawRequest) => {
        // A newer chart is already waiting.
        if (id !== latestId) return;
        result?.finalize();
        result = undefined;
        const { colorScheme, ...textStyle } = style;
        Object.assign(doc.documentElement.style, textStyle);
        Object.assign(doc.documentElement, locale);
        // Not on the document: a frame is only transparent when its color scheme is the one of its document.
        root.style.colorScheme = colorScheme;
        const { signal } = loading;
        // Of its own, so that a chart that was replaced while it loaded cannot touch the next one.
        const container = doc.createElement('div');
        root.replaceChildren(container);
        acceptUrls(acceptedUrls);
        try {
            const embedding = embed(container, spec, {
                actions: false,
                // The images of a tooltip resolve against the location of the document, here `about:srcdoc`.
                tooltip: { baseURL: doc.baseURI },
                ...heldUrlEmbedOptions(vega, renderer, {
                    onHeldUrl: (url) => {
                        if (!signal.aborted) post({ type: 'held', url });
                    },
                    onNewView: () => {
                        if (!signal.aborted) post({ type: 'view' });
                    },
                    onLink: (url) => post({ type: 'link', url }),
                    onTooltip: () => fitTooltip(doc),
                    signal,
                }),
            });
            // Aborting its requests is not enough: Vega also waits for images.
            const replaced = new Promise<undefined>((resolve) => {
                signal.addEventListener('abort', () => resolve(undefined));
            });
            result = await Promise.race([embedding, replaced]);
            if (!result) {
                embedding.then(
                    (late) => late.finalize(),
                    () => {},
                );
                return;
            }
            post({ type: 'drawn', id });
            observeSize();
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
        if (data.type === 'draw') {
            latestId = data.id;
            // Or the new chart would wait for the data of the one it replaces.
            loading.abort();
            loading = new AbortController();
        }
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

    let chartWidth = 0;
    const resizeObserver = new ResizeObserver(() => {
        post({ type: 'size', width: chartWidth, height: Math.ceil(root.getBoundingClientRect().height) });
    });
    const observeSize = () => {
        // The root is as wide as the frame, whatever the chart needs, so this is the width of the drawing. Only the
        // first one: a chart that follows the width of the frame would make it wider without end.
        chartWidth = Math.ceil(root.querySelector('.marks')?.getBoundingClientRect().width ?? 0);
        resizeObserver.disconnect();
        resizeObserver.observe(root);
    };

    doc.addEventListener('keydown', ({ key }) => {
        if (key === 'Escape') post({ type: 'escape' });
    });

    // An image makes its tooltip larger once it has loaded. The event does not bubble.
    doc.addEventListener('load', () => fitTooltip(doc), true);

    // The frame's own policy blocks a request that got past the checks of heldUrlEmbedOptions().
    doc.addEventListener('securitypolicyviolation', ({ blockedURI }) => {
        if (isHeldUrl(blockedURI)) post({ type: 'held', url: blockedURI });
    });

    post({ type: 'ready' });
}

/**
 * Moves the tooltip into the frame, which would cut it off, and makes one that is larger than the frame smaller.
 * vega-tooltip puts one that fits on no side of the pointer above it, wherever that is.
 */
function fitTooltip(doc: Document): void {
    const tooltip = doc.getElementById('vg-tooltip-element');
    if (!tooltip) return;
    const { style } = tooltip;
    const { clientWidth, clientHeight } = doc.documentElement;
    const [left, top] = [style.left, style.top].map((value) => Number.parseFloat(value) || 0);
    // Its width depends on the space to its right.
    Object.assign(style, { left: '0', top: '0', transform: '', transformOrigin: '0 0', pointerEvents: 'none' });
    const { width, height } = tooltip.getBoundingClientRect();
    const scale = Math.min(1, clientWidth / width, clientHeight / height);
    style.left = `${Math.max(0, Math.min(left, clientWidth - width * scale))}px`;
    style.top = `${Math.max(0, Math.min(top, clientHeight - height * scale))}px`;
    if (scale < 1) style.transform = `scale(${scale})`;
}
