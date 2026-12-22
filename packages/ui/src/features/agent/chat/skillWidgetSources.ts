import { type AppManifestData, type Endpoints, normalizeToolCollection } from '@vertesia/common';
import { parseGatewayAppEndpoint, resolveAppEndpoint, resolveAppResource } from '@vertesia/studio-utils/apps';

type WidgetSourceManifest = Pick<
    AppManifestData,
    'endpoint' | 'endpoint_overrides' | 'capabilities' | 'tool_collections'
>;

/** Where to read the skill widgets of an installed tool app. */
export type SkillWidgetSource =
    /**
     * An App Gateway app's package descriptor. The gateway hides private apps from anonymous callers, so the
     * request carries the user's token, but only when the descriptor is on the configured gateway origin.
     */
    | { type: 'package'; url: string; authenticated: boolean }
    /** Any other tool server: its public `/api/widgets` route. */
    | { type: 'widgets'; url: string };

/**
 * The sources listing the skill widgets of the installed tool apps.
 *
 * App Gateway apps are mounted under a path (`/tenants/<t>/apps/<a>`) on dev branches and under their own
 * hostname on the production tiers, and do not serve `/api/widgets` unless they run a service. Their widgets
 * are read from the package descriptor instead, whose widget URLs the gateway remounts under the app.
 * Other tool servers keep serving `/api/widgets` next to their package endpoint.
 */
export function skillWidgetSources(manifests: WidgetSourceManifest[], vars?: Endpoints): SkillWidgetSource[] {
    const sources = new Map<string, SkillWidgetSource>();
    for (const manifest of manifests) {
        for (const item of manifest.tool_collections ?? []) {
            // An A2A collection names a remote agent's card, not a tool server: its host supplies no widgets.
            if (item.type === 'a2a') continue;
            const collUrl = normalizeToolCollection(item, vars).url;
            if (collUrl.startsWith('http://') || collUrl.startsWith('https://')) {
                const i = collUrl.indexOf('/api/');
                if (i > 0) {
                    addSource(sources, `${collUrl.substring(0, i)}/api/package`, vars);
                }
            }
        }
        if (manifest.endpoint && manifest.capabilities?.includes('tools')) {
            addSource(sources, resolveAppEndpoint(manifest, { vars }), vars);
        }
    }
    return Array.from(sources.values());
}

function addSource(sources: Map<string, SkillWidgetSource>, packageEndpoint: string | undefined, vars?: Endpoints) {
    if (!packageEndpoint) return;
    try {
        if (parseGatewayAppEndpoint(packageEndpoint)) {
            const url = new URL(packageEndpoint);
            url.searchParams.set('scope', 'widgets');
            const authenticated = !!vars?.gateway && url.origin === new URL(vars.gateway).origin;
            sources.set(url.toString(), { type: 'package', url: url.toString(), authenticated });
        } else {
            const url = new URL(resolveAppResource(packageEndpoint, 'widgets')).toString();
            sources.set(url, { type: 'widgets', url });
        }
    } catch {
        // An unresolved `{{placeholder}}` endpoint: this app's widgets cannot be located.
    }
}

/**
 * How a remote widget runs in the chat.
 * - `module`: its ES module is imported into the Studio page and rendered in the page's React tree, with the
 *   page's privileges, including the signed-in session. The behaviour of every widget published so far.
 * - `sandbox`: it runs in a sandboxed iframe with an opaque origin and reaches the page only through the
 *   host-mediated bridge (`SandboxedWidgetFrame`).
 */
export type SkillWidgetIsolation = 'module' | 'sandbox';

export interface SkillWidget {
    /** Absolute URL of the widget's ES module. */
    url: string;
    /** The isolation the widget's descriptor asks for, when it names one. */
    isolation?: SkillWidgetIsolation;
}

/**
 * Maps each widget name (the code block language it renders) to its absolute module URL and requested
 * isolation. Package descriptors carry root-relative widget URLs, resolved here against the origin that
 * served them. `isolation` is read leniently: the published `AppWidgetInfo` schema does not declare it yet,
 * and an unknown value is ignored.
 */
export function parseSkillWidgets(data: unknown, sourceUrl: string): Record<string, SkillWidget> {
    const widgets = (
        data as { widgets?: Record<string, { url?: unknown; isolation?: unknown } | undefined> } | undefined
    )?.widgets;
    const out: Record<string, SkillWidget> = {};
    for (const [name, info] of Object.entries(widgets ?? {})) {
        if (typeof info?.url === 'string' && info.url) {
            const isolation = info.isolation === 'sandbox' || info.isolation === 'module' ? info.isolation : undefined;
            out[name] = { url: new URL(info.url, sourceUrl).toString(), ...(isolation ? { isolation } : {}) };
        }
    }
    return out;
}

/**
 * Whether a widget runs sandboxed. The host's policy wins when it forces the sandbox; otherwise the
 * widget's descriptor decides, and a widget that names no isolation keeps today's in-page module.
 */
export function isSandboxedWidget(widget: SkillWidget, policy: SkillWidgetIsolationPolicy = 'descriptor'): boolean {
    return policy === 'sandbox' || widget.isolation === 'sandbox';
}

/**
 * The host's policy for remote widgets: `descriptor` lets each widget's descriptor choose (opt-in sandbox),
 * `sandbox` sandboxes every remote widget.
 */
export type SkillWidgetIsolationPolicy = 'descriptor' | 'sandbox';
