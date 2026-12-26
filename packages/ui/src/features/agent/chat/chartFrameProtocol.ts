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
    | { type: 'drawn'; id: number }
    | { type: 'error'; id: number; message: string }
    /** The size of the chart with its inputs. */
    | { type: 'size'; width: number; height: number }
    | { type: 'png'; id: number; data?: ArrayBuffer }
    /** The user clicked a mark with a link. */
    | { type: 'link'; url: string }
    /** The user pressed Escape in the frame, where the page does not see it. */
    | { type: 'escape' };
