import type { VisualizationSpec } from 'vega-embed';

/*
 * The messages between the page and the sandboxed frame that draws a chart, over a MessagePort that only the two
 * hold. Whatever the chart needs from the page, or does to it, is one of these.
 */

/** How the page looks around the chart, for what the spec does not style, such as the labels of its inputs. */
export interface ChartFrameStyle {
    colorScheme: 'light' | 'dark';
    color: string;
    fontFamily: string;
    /** Places a chart that is narrower than the frame. */
    textAlign: string;
}

/** The language of the page and its direction, which the inputs of the chart follow. */
export interface ChartFrameLocale {
    lang: string;
    dir: string;
}

/** One face of a web font of the page. */
export interface ChartFrameFont {
    family: string;
    weight: string;
    style: string;
    unicodeRange: string;
    data: ArrayBuffer;
}

/** Page to frame. */
export type ChartFrameRequest =
    /** Sent before the first draw: Vega measures its text to place it. */
    | { type: 'fonts'; fonts: ChartFrameFont[] }
    | {
          type: 'draw';
          /** Grows with each draw, so that an answer about an earlier one is ignored. */
          id: number;
          spec: VisualizationSpec;
          renderer: 'canvas' | 'svg';
          style: ChartFrameStyle;
          locale: ChartFrameLocale;
          /** The external URLs the user accepted. The others are held. */
          acceptedUrls: string[];
      }
    | { type: 'png'; id: number };

/** Frame to page. */
export type ChartFrameEvent =
    /** The frame runs, and draws what it is sent. */
    | { type: 'ready' }
    /** A new view replaces the last one. The held URLs that follow are its own. */
    | { type: 'view' }
    | { type: 'held'; url: string }
    /** The turn of this draw has come: the ones before it are done. */
    | { type: 'drawing'; id: number }
    | { type: 'drawn'; id: number }
    | { type: 'error'; id: number; message: string }
    /** The height of the chart with its inputs. */
    | { type: 'size'; height: number }
    | { type: 'png'; id: number; data?: ArrayBuffer }
    /** The user clicked a mark with a link. */
    | { type: 'link'; url: string }
    /** The user pressed Escape in the frame, where the page does not see it. */
    | { type: 'escape' };

/** No chart needs more, and a page this long still scrolls. */
const MAX_FRAME_HEIGHT = 10_000;

/**
 * A message of the frame, or undefined for one that its code does not send. The frame is there to contain a chart
 * that gets to run its own code, which can also use the port.
 */
export function readChartFrameEvent(data: unknown): ChartFrameEvent | undefined {
    if (!data || typeof data !== 'object') return undefined;
    const { type, id, url, message, height, data: png } = data as Record<string, unknown>;
    switch (type) {
        case 'ready':
        case 'view':
        case 'escape':
            return { type };
        case 'held':
        case 'link':
            return typeof url === 'string' ? { type, url } : undefined;
        case 'drawing':
        case 'drawn':
            return typeof id === 'number' ? { type, id } : undefined;
        case 'error':
            return typeof id === 'number' && typeof message === 'string' ? { type, id, message } : undefined;
        case 'size':
            return typeof height === 'number' && height >= 0
                ? { type, height: Math.min(height, MAX_FRAME_HEIGHT) }
                : undefined;
        case 'png':
            if (typeof id !== 'number') return undefined;
            return { type, id, data: isArrayBuffer(png) ? png : undefined };
        default:
            return undefined;
    }
}

/** By its tag, because `instanceof` fails for a buffer that another realm made. */
const isArrayBuffer = (value: unknown): value is ArrayBuffer =>
    Object.prototype.toString.call(value) === '[object ArrayBuffer]';
