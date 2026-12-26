/** entry.ts with Vega and all it imports, as one script. Defined by rolldown.config.js. */
declare const __CHART_FRAME_SOURCE__: string;

/**
 * The code that draws a chart in its sandboxed frame, as text for the page to hand to the frame. It is a module
 * of its own because it holds Vega and its Vega-Lite compiler (~1 MB), which only a page with a chart needs.
 *
 * Only the bundle, `lib/vertesia-ui-chart-frame.js`, has the text. An app that aliases `@vertesia/ui` to its
 * sources must alias `@vertesia/ui/chart-frame` to that file.
 */
export const CHART_FRAME_SOURCE: string = __CHART_FRAME_SOURCE__;
