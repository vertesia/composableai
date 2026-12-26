import type { VertesiaClient } from '@vertesia/client';
import { FusionFragmentHandler } from '@vertesia/fusion-ux';
import { Env } from '@vertesia/ui/env';
import { useUserSession } from '@vertesia/ui/session';
import { type CodeBlockRendererProps, CodeBlockRendererProvider } from '@vertesia/ui/widgets';
import { memo, useEffect, useMemo, useState } from 'react';
import type { VegaLiteChartSpec } from './AgentChart';
import { ProposalCodeBlockHandler } from './ProposalCodeBlockHandler';
import { SandboxedWidgetFrame } from './SandboxedWidgetFrame';
import { getInstalledToolAppsShared } from './sharedReads';
import { type HostSkillWidgetIsolation, useSkillWidgetIsolation } from './skillWidgetIsolation';
import {
    isSandboxedWidget,
    parseSkillWidgets,
    type SkillWidget,
    type SkillWidgetIsolationPolicy,
    type SkillWidgetSource,
    skillWidgetSources,
} from './skillWidgetSources';
import { VegaLiteChart } from './VegaLiteChart';

interface SkillWidgetProviderProperties {
    children: React.ReactNode;
    /**
     * How remote skill widgets run. `descriptor` (the default) sandboxes the widgets whose descriptor asks for
     * `isolation: 'sandbox'` and imports the others into the page, as before; `sandbox` sandboxes them all.
     * A `SkillWidgetIsolationProvider` above that requires the sandbox wins over `descriptor`.
     */
    widgetIsolation?: SkillWidgetIsolationPolicy;
}

/**
 * Widget for rendering chart code blocks.
 * `chart` and `vega-lite` now both render through Vega-Lite.
 */
const ChartWidget = memo(function ChartWidget({ code }: { code: string }) {
    const spec = useMemo(() => {
        try {
            const parsed = JSON.parse(code);

            // Wrapped Vega-Lite format
            if (parsed?.library === 'vega-lite' && parsed?.spec && typeof parsed.spec === 'object') {
                return parsed as VegaLiteChartSpec;
            }

            // Native Vega-Lite spec format
            if (typeof parsed?.$schema === 'string' && parsed.$schema.includes('vega')) {
                return { library: 'vega-lite' as const, spec: parsed };
            }

            return null;
        } catch {
            // During streaming, code may be incomplete JSON - return null to skip rendering
            return null;
        }
    }, [code]);

    // Don't render anything while JSON is incomplete (during streaming)
    if (!spec) {
        return null;
    }

    return <VegaLiteChart spec={spec} />;
});

/**
 * Widget for rendering Vega-Lite charts directly
 * Used for `vega-lite` and `vegalite` code blocks
 */
const VegaLiteChartWidget = memo(function VegaLiteChartWidget({ code }: { code: string }) {
    const spec = useMemo(() => {
        try {
            const parsed = JSON.parse(code);
            // Wrap native Vega-Lite spec in the expected format
            return { library: 'vega-lite' as const, spec: parsed };
        } catch {
            // During streaming, code may be incomplete JSON - return null to skip rendering
            return null;
        }
    }, [code]);

    // Don't render anything while JSON is incomplete (during streaming)
    if (!spec) {
        return null;
    }

    // Render VegaLiteChart directly - bypass AgentChart routing
    return <VegaLiteChart spec={spec} />;
});

const defaultComponents: Record<string, React.FunctionComponent<CodeBlockRendererProps>> = {
    chart: ChartWidget,
    'vega-lite': VegaLiteChartWidget,
    vegalite: VegaLiteChartWidget,
    'fusion-fragment': FusionFragmentHandler,
    proposal: ProposalCodeBlockHandler,
    askuser: ProposalCodeBlockHandler,
};

function RemoteWidgetComponent({ url, code }: { url: string; code: string }) {
    const [Component, setComponent] = useState<React.FunctionComponent<{ code: string }> | null>(null);
    useEffect(() => {
        import(/* @vite-ignore */ url)
            .then((module) => {
                // register the component
                // Wrap in arrow function to prevent React from calling it as a state updater
                setComponent(() => module.default);
            })
            .catch((err) => {
                console.error('Failed to load remote widget component from ', url, err);
            });
    }, [url]);
    return Component ? <Component code={code} /> : null;
}

async function loadSkillWidgets(
    client: VertesiaClient,
    source: SkillWidgetSource,
): Promise<Record<string, SkillWidget>> {
    const headers: Record<string, string> = {};
    if (source.type === 'package' && source.authenticated) {
        const jwt = await client.getRawJWT();
        if (jwt) headers.Authorization = `Bearer ${jwt}`;
    }
    const r = await fetch(source.url, { headers });
    // Most tool servers define no widgets. A gateway package always exists, so its 404 is a real failure.
    if (r.status === 404 && source.type === 'widgets') return {};
    if (!r.ok) {
        throw new Error(`Failed to fetch widgets: ${r.status} ${r.statusText}`);
    }
    return parseSkillWidgets(await r.json(), source.url);
}

/** The widgets the installed apps declare, by code-block language. Later sources win. */
async function fetchSkillWidgets(client: VertesiaClient): Promise<Record<string, SkillWidget>> {
    const installedApps = await getInstalledToolAppsShared(client);
    const sources = skillWidgetSources(
        installedApps.map((app) => app.manifest),
        { gateway: Env.endpoints.gateway },
    );
    const allWidgets = await Promise.all(
        sources.map((source) =>
            loadSkillWidgets(client, source).catch((err: unknown) => {
                // The chat still renders; only that app's custom widgets are missing.
                console.warn('Failed to fetch skill widgets from', source.url, err);
                return {};
            }),
        ),
    );
    return Object.assign({}, ...allWidgets);
}

/** One object, so that a policy that arrives when there is no remote widget re-renders nothing. */
const NO_RENDERERS: Record<string, React.FunctionComponent<CodeBlockRendererProps>> = {};

/**
 * The renderer for each widget, under the given isolation policy. Derived on every render from the current
 * policy, so a host that switches to `sandbox` never keeps an in-page renderer built under an older policy.
 * While the policy is pending there are none, and a widget's code block shows as it does before discovery ends.
 */
function widgetRenderers(
    widgets: Record<string, SkillWidget>,
    policy: HostSkillWidgetIsolation,
): Record<string, React.FunctionComponent<CodeBlockRendererProps>> {
    if (policy === 'pending' || Object.keys(widgets).length === 0) return NO_RENDERERS;
    const renderers: Record<string, React.FunctionComponent<CodeBlockRendererProps>> = {};
    for (const [name, widget] of Object.entries(widgets)) {
        renderers[name] = isSandboxedWidget(widget, policy)
            ? (props: CodeBlockRendererProps) => (
                  <SandboxedWidgetFrame url={widget.url} code={props.code} language={name} />
              )
            : (props: CodeBlockRendererProps) => <RemoteWidgetComponent url={widget.url} code={props.code} />;
    }
    return renderers;
}

/**
 * Provides code block components depending on lagauge form the installed skills
 * @param param0
 * @returns
 */
export function SkillWidgetProvider({ children, widgetIsolation }: SkillWidgetProviderProperties) {
    const { client } = useUserSession();
    const policy = useSkillWidgetIsolation(widgetIsolation);
    const [widgets, setWidgets] = useState<Record<string, SkillWidget>>({});
    useEffect(() => {
        // A discovery that finishes after a newer one started is dropped.
        let current = true;
        fetchSkillWidgets(client)
            .then((found) => {
                if (current) setWidgets(found);
            })
            .catch((err: unknown) => {
                // The built-in renderers stay; only the installed apps' widgets are missing.
                console.warn('Failed to discover skill widgets', err);
            });
        return () => {
            current = false;
        };
    }, [client]);
    const remoteRenderers = useMemo(() => widgetRenderers(widgets, policy), [widgets, policy]);
    const components = useMemo(() => ({ ...defaultComponents, ...remoteRenderers }), [remoteRenderers]);

    return <CodeBlockRendererProvider components={components}>{children}</CodeBlockRendererProvider>;
}
