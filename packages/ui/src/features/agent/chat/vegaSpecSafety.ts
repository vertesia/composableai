/**
 * Removes the top-level `usermeta` of a Vega or Vega-Lite spec before it reaches vega-embed.
 *
 * vega-embed merges `usermeta.embedOptions` into its own options, and some of them (`editorUrl`,
 * `sourceHeader`, `sourceFooter`, the loader) reach the DOM or load scripts (GHSA-vfxc-gx6q-hc7f). An agent
 * writes the specs this component draws, so none of them may choose embed options: the host sets them through
 * the `options` prop. vega-embed reads `embedOptions` from the top-level `usermeta` only, and Vega-Lite drops
 * `usermeta` when it compiles, so removing that key changes nothing else about the chart.
 */
export function withoutEmbedUsermeta<T extends Record<string, unknown>>(spec: T): T {
    if (!('usermeta' in spec)) return spec;
    const { usermeta: _usermeta, ...rest } = spec;
    return rest as T;
}
