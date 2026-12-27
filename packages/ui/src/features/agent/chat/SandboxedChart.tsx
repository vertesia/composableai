import { type Ref, useState } from 'react';
import type { VisualizationSpec } from 'vega-embed';
import { ExternalContentButton } from '../../../widgets/markdown/ExternalImageGate';
import { ChartFrame, type ChartFrameHandle } from './ChartFrame';
import { withoutEmbedUsermeta } from './vegaSpecSafety';

export type SandboxedChartHandle = ChartFrameHandle;

export interface SandboxedChartProps {
    /** A Vega or Vega-Lite spec, with its data. */
    spec: VisualizationSpec;
    renderer: 'canvas' | 'svg';
    /** The accessible name of the chart. */
    title: string;
    isDarkMode: boolean;
    /** Draws the chart without showing it, for its PNG image. */
    isHidden?: boolean;
    /** Called each time the chart was drawn, also after the user loaded its external content. */
    onDrawn?: () => void;
    onError: (message: string) => void;
    /** Called when the user presses Escape in the chart, where the page does not see it. */
    onEscape?: () => void;
    ref?: Ref<SandboxedChartHandle>;
}

/**
 * Draws a Vega or Vega-Lite spec that is not trusted, such as one an agent wrote, in a sandboxed iframe: it reaches
 * nothing of the page. What the spec loads from another host waits for the user, who gets a button below the chart.
 *
 * The chart is as wide as its container and scrolls sideways when it needs more. One that needs less is placed by the
 * `text-align` of the container.
 */
export function SandboxedChart({ spec, isHidden = false, ref, ...props }: SandboxedChartProps) {
    const [heldUrls, setHeldUrls] = useState<string[]>([]);
    const [loads, setLoads] = useState(0);

    return (
        <div className="flex w-full flex-col">
            <div className={isHidden ? 'relative h-0 overflow-hidden' : 'relative'} inert={isHidden}>
                <ChartFrame
                    key={loads}
                    ref={ref}
                    spec={withoutEmbedUsermeta(spec as Record<string, unknown>) as VisualizationSpec}
                    onHeldUrl={(url) => setHeldUrls((urls) => (urls.includes(url) ? urls : [...urls, url]))}
                    onNewView={() => setHeldUrls([])}
                    {...props}
                />
            </div>
            <ExternalContentButton
                urls={heldUrls}
                onLoad={() => {
                    setHeldUrls([]);
                    setLoads((count) => count + 1);
                }}
            />
        </div>
    );
}
