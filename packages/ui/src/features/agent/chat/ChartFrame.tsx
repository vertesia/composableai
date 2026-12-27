import { useUITranslation } from '@vertesia/ui/i18n';
import { isEqual } from 'lodash-es';
import { Loader2 } from 'lucide-react';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { VisualizationSpec } from 'vega-embed';
import { cn } from '../../../core/components/libs/utils';
import { listAcceptedUrls } from '../../../widgets/markdown/externalUrlPolicy';
import {
    buildChartFrameDocument,
    CHART_FRAME_SANDBOX_FLAGS,
    type ChartFrameStart,
    chartWindow,
} from './chartFrameDocument';
import { readLoadedFonts } from './chartFrameFonts';
import {
    type ChartFrameEvent,
    type ChartFrameFont,
    type ChartFrameRequest,
    readChartFrameEvent,
} from './chartFrameProtocol';
import { safeLinkUrl } from './widgetSandboxBridge';

/**
 * How long the frame has to start once it was sent its code. A page whose Content-Security-Policy does not
 * allow the script of the frame gets no other sign that it never will.
 */
export const CHART_FRAME_START_TIMEOUT_MS = 15_000;

/**
 * How long a chart waits for the one it replaces, or for its export, which can wait for data or an image. After that
 * it gets a new frame: Vega cannot stop a view that is loading, and the old document takes all of it along.
 */
export const CHART_FRAME_STUCK_TIMEOUT_MS = 2_000;

export interface ChartFrameHandle {
    /** The chart as a PNG image. */
    toPng(): Promise<Blob>;
}

export interface ChartFrameProps {
    spec: VisualizationSpec;
    renderer: 'canvas' | 'svg';
    /** The accessible name of the frame. */
    title: string;
    isDarkMode: boolean;
    /** Called each time a spec was drawn. */
    onDrawn?: () => void;
    onError: (message: string) => void;
    /** Reports a URL that waits for the user. Once the user accepted it, a new frame (`key`) loads it. */
    onHeldUrl: (url: string) => void;
    /** Called before a new view of the chart reports its held URLs. */
    onNewView?: () => void;
    /** Called when the user presses Escape in the frame, where the page does not see it. */
    onEscape?: () => void;
    ref?: Ref<ChartFrameHandle>;
}

let frameSource: Promise<string> | undefined;

/** The code of the frame, loaded with the first chart. */
function loadFrameSource(): Promise<string> {
    frameSource ??= import('@vertesia/ui/chart-frame').then(
        ({ CHART_FRAME_SOURCE }) => CHART_FRAME_SOURCE,
        (err: unknown) => {
            // The next chart tries again.
            frameSource = undefined;
            throw err;
        },
    );
    return frameSource;
}

/** The connection to one loaded frame. */
class ChartFrameConnection {
    private readonly port: MessagePort;
    private lastId = 0;
    private startedId = 0;
    private answeredId = 0;
    private readonly pngs = new Map<number, (data: ArrayBuffer | undefined) => void>();

    constructor(frame: Window, source: string, fonts: ChartFrameFont[], onEvent: (event: ChartFrameEvent) => void) {
        const { port1, port2 } = new MessageChannel();
        this.port = port1;
        port1.onmessage = ({ data }: MessageEvent<unknown>) => {
            const event = readChartFrameEvent(data);
            if (event?.type === 'png') {
                this.pngs.get(event.id)?.(event.data);
                this.pngs.delete(event.id);
            } else if (event && (!('id' in event) || event.id === this.lastId)) {
                if (event.type === 'drawing') this.startedId = event.id;
                else if ('id' in event) this.answeredId = event.id;
                onEvent(event);
            }
        };
        const start: ChartFrameStart = { source };
        // The frame has an opaque origin, which no target origin names. The window is the target.
        frame.postMessage(start, '*', [port2]);
        if (fonts.length > 0) this.post({ type: 'fonts', fonts });
    }

    draw(request: Omit<Extract<ChartFrameRequest, { type: 'draw' }>, 'type' | 'id'>) {
        this.lastId += 1;
        this.post({ ...request, type: 'draw', id: this.lastId });
    }

    /** Whether the frame has not answered the last draw. */
    get isDrawing() {
        return this.answeredId !== this.lastId;
    }

    /** Whether the last draw still waits for its turn. */
    get isWaiting() {
        return this.startedId !== this.lastId;
    }

    get isExporting() {
        return this.pngs.size > 0;
    }

    async toPng(): Promise<Blob> {
        const id = Math.random();
        const data = await new Promise<ArrayBuffer | undefined>((resolve) => {
            this.pngs.set(id, resolve);
            this.post({ type: 'png', id });
        });
        if (!data) throw new Error('The chart could not be exported');
        return new Blob([data], { type: 'image/png' });
    }

    close() {
        this.port.close();
        for (const resolve of this.pngs.values()) resolve(undefined);
        this.pngs.clear();
    }

    private post(request: ChartFrameRequest) {
        this.port.postMessage(request);
    }
}

/** The last value that was not equal to the one before it. */
function useStable<T>(value: T): T {
    const ref = useRef(value);
    if (!isEqual(ref.current, value)) ref.current = value;
    return ref.current;
}

/**
 * A Vega or Vega-Lite chart in a sandboxed iframe. An agent writes the spec, and Vega gives a spec ways to reach the
 * document it is drawn in: bindings and event sources with a selector, and expressions that read DOM objects. In
 * the frame, that document holds only the chart.
 */
export function ChartFrame({ spec, renderer, title, isDarkMode, ref, ...handlers }: ChartFrameProps) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const { t } = useUITranslation();
    const handlersRef = useRef({ ...handlers, t });
    handlersRef.current = { ...handlers, t };
    // The browser loads the document again when the element moves in the page.
    const [loadCount, setLoadCount] = useState(0);
    const [frameKey, setFrameKey] = useState(0);
    const [connection, setConnection] = useState<ChartFrameConnection>();
    const [isDrawn, setIsDrawn] = useState(false);
    const [height, setHeight] = useState<number>();
    // An equal spec in a new object must not draw the chart again, which would reset what the user did in it.
    const stableSpec = useStable(spec);
    // The policy of the document is fixed, so a URL accepted later, in another chart, is still held in this one.
    const [acceptedUrls] = useState(listAcceptedUrls);
    // Another title would load the document again.
    const [srcDoc] = useState(() => buildChartFrameDocument(title, acceptedUrls.length > 0));

    useImperativeHandle(
        ref,
        () => ({
            toPng: async () => {
                if (!connection) throw new Error('The chart is not drawn yet');
                return connection.toPng();
            },
        }),
        [connection],
    );

    useEffect(() => {
        if (loadCount === 0) return;
        const fail = (message: string) => handlersRef.current.onError(message);
        let current: ChartFrameConnection | undefined;
        let isClosed = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const handleEvent = (event: ChartFrameEvent) => {
            switch (event.type) {
                case 'ready':
                    clearTimeout(timer);
                    break;
                case 'view':
                    handlersRef.current.onNewView?.();
                    break;
                case 'held':
                    handlersRef.current.onHeldUrl(event.url);
                    break;
                case 'drawn':
                    setIsDrawn(true);
                    handlersRef.current.onDrawn?.();
                    break;
                case 'error':
                    fail(event.message);
                    break;
                case 'size':
                    setHeight(event.height);
                    break;
                case 'link': {
                    // The browser only opens it after a click, but one anywhere in the page counts. One in the frame
                    // focuses it.
                    const root = iframeRef.current?.getRootNode() as Document | ShadowRoot | undefined;
                    if (!root || root.activeElement !== iframeRef.current) break;
                    const url = safeLinkUrl(event.url);
                    if (url) window.open(url, '_blank', 'noopener,noreferrer');
                    break;
                }
                case 'escape':
                    handlersRef.current.onEscape?.();
                    break;
            }
        };

        // The window of this load: the one of a later load waits for its own connection.
        const frame = chartWindow(iframeRef.current);
        const { fontFamily } = getComputedStyle(iframeRef.current as HTMLIFrameElement);
        Promise.all([loadFrameSource(), readLoadedFonts(fontFamily)]).then(
            ([source, fonts]) => {
                if (isClosed || !frame) return;
                timer = setTimeout(
                    () => fail(handlersRef.current.t('agent.chartDidNotStart')),
                    CHART_FRAME_START_TIMEOUT_MS,
                );
                current = new ChartFrameConnection(frame, source, fonts, handleEvent);
                setConnection(current);
            },
            (err: unknown) => {
                if (isClosed) return;
                fail(err instanceof Error ? err.message : String(err));
            },
        );
        return () => {
            isClosed = true;
            clearTimeout(timer);
            current?.close();
            setConnection(undefined);
        };
    }, [loadCount]);

    useEffect(() => {
        if (!connection || !iframeRef.current) return;
        const mustWait = connection.isDrawing || connection.isExporting;
        const { color, fontFamily, textAlign, direction } = getComputedStyle(iframeRef.current);
        connection.draw({
            spec: stableSpec,
            renderer,
            style: { colorScheme: isDarkMode ? 'dark' : 'light', color, fontFamily, textAlign },
            locale: { lang: document.documentElement.lang, dir: direction },
            acceptedUrls,
        });
        if (!mustWait) return;
        const timer = setTimeout(() => {
            if (connection.isWaiting) setFrameKey((key) => key + 1);
        }, CHART_FRAME_STUCK_TIMEOUT_MS);
        return () => clearTimeout(timer);
    }, [connection, stableSpec, renderer, isDarkMode, acceptedUrls]);

    return (
        <>
            {!isDrawn && (
                <output className="absolute inset-0 flex items-center justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-muted" />
                </output>
            )}
            <iframe
                key={frameKey}
                ref={iframeRef}
                title={title}
                sandbox={CHART_FRAME_SANDBOX_FLAGS}
                srcDoc={srcDoc}
                onLoad={() => setLoadCount((count) => count + 1)}
                referrerPolicy="no-referrer"
                allow=""
                className={cn('block w-full border-0', !isDrawn && 'invisible')}
                style={{
                    height,
                    // A frame is only transparent when its color scheme is the one of its document.
                    colorScheme: 'light',
                }}
            />
        </>
    );
}
