import type {
    AppDashboardDefinition,
    AppPackage,
    AppPackageScope,
    AppWidgetInfo,
    CatalogInteractionRef,
    InCodeProcessDefinition,
    InCodeTypeDefinition,
    RemoteActivityDefinition,
} from '@vertesia/common';
import { TOOL_SECRETS_DISCOVERY_HEADER } from '@vertesia/common';
import type { Context, Hono } from 'hono';
import type { ToolUseContext } from '../types.js';
import type { ToolServerConfig } from './types.js';

function getRequestPayload<T>(c: Context): Promise<T | undefined> {
    return c.req.method === 'POST' ? c.req.json<T>() : Promise.resolve(undefined);
}

export interface BuildAppPackageOptions {
    scope?: AppPackageScope | AppPackageScope[] | string;
    origin?: string;
    toolUseContext?: ToolUseContext;
    includeToolSecrets?: boolean;
}

type AppPackageBuilder = (pkg: AppPackage, config: ToolServerConfig, options: BuildAppPackageOptions) => Promise<void>;

const builders: Record<Exclude<AppPackageScope, 'all'>, AppPackageBuilder> = {
    async tools(pkg: AppPackage, config: ToolServerConfig, options: BuildAppPackageOptions) {
        const { tools: toolCollections = [], skills: skillCollections = [] } = config;

        const filterContext = options.toolUseContext;

        // Aggregate all tools from all collections
        const allTools = toolCollections.flatMap((collection) =>
            collection.getToolDefinitions(filterContext, options.includeToolSecrets),
        );

        // same for skills
        const allSkills = skillCollections.flatMap((collection) => collection.getToolDefinitions(filterContext));

        // Deduplicate by tool name (skills listed first take priority)
        const seen = new Set<string>();
        const combined = allSkills.concat(allTools);
        pkg.tools = combined.filter((tool) => {
            if (seen.has(tool.name)) {
                console.warn(`[app-package] Duplicate tool name "${tool.name}", skipping`);
                return false;
            }
            seen.add(tool.name);
            return true;
        });
    },
    async interactions(pkg: AppPackage, config: ToolServerConfig) {
        const allInteractions: CatalogInteractionRef[] = [];
        for (const coll of config.interactions || []) {
            for (const inter of coll.interactions) {
                allInteractions.push({
                    type: 'app',
                    id: `${coll.name}:${inter.name}`,
                    name: inter.name,
                    title: inter.title || inter.name,
                    description: inter.description,
                    tags: inter.tags || [],
                });
            }
        }
        pkg.interactions = allInteractions;
    },
    async types(pkg: AppPackage, config: ToolServerConfig) {
        // A type's public id is its BARE name: stored objects reference it as the portable
        // `app:<app>:<type>` string, so the in-code collection (a code-organization grouping,
        // unlike tool/skill collections which are semantic) must NOT leak into the id.
        // Names must therefore be unique across collections — fail the package build otherwise.
        const allTypes: InCodeTypeDefinition[] = [];
        const seen = new Map<string, string>();
        for (const coll of config.types || []) {
            for (const type of coll.types) {
                const existing = seen.get(type.name);
                if (existing) {
                    throw new Error(
                        `Duplicate content type name '${type.name}' (collections '${existing}' and '${coll.name}'). ` +
                            `Type names must be unique across collections so the portable 'app:<app>:${type.name}' ref resolves.`,
                    );
                }
                seen.set(type.name, coll.name);
                allTypes.push({ ...type, id: type.name });
            }
        }
        pkg.types = allTypes;
    },
    async processes(pkg: AppPackage, config: ToolServerConfig) {
        const allProcesses: InCodeProcessDefinition[] = [];
        for (const process of config.processes || []) {
            allProcesses.push(process);
        }
        pkg.processes = allProcesses;
    },
    async views(pkg: AppPackage, config: ToolServerConfig) {
        pkg.views = [...(config.views ?? [])];
    },
    async templates(pkg: AppPackage, config: ToolServerConfig) {
        const basePath = `${config.prefix || '/api'}/templates`;
        pkg.templates = (config.templates || []).flatMap((coll) =>
            coll.templates.map(({ instructions: _, ...ref }) => ({
                ...ref,
                path: `${basePath}/${coll.name}/${ref.name}`,
            })),
        );
    },
    async dashboards(pkg: AppPackage, config: ToolServerConfig) {
        const seen = new Set<string>();
        const dashboards: AppDashboardDefinition[] = [];
        for (const dashboard of config.dashboards || []) {
            if (seen.has(dashboard.id)) {
                console.warn(`[app-package] Duplicate dashboard id "${dashboard.id}", skipping`);
                continue;
            }
            seen.add(dashboard.id);
            dashboards.push(dashboard);
        }
        pkg.dashboards = dashboards;
    },
    async widgets(pkg: AppPackage, config: ToolServerConfig) {
        const { skills: skillCollections = [] } = config;
        const widgets: Record<string, AppWidgetInfo> = {};
        // Keyed by widget name, the code block language the agent chat renders it for (same as /api/widgets).
        for (const coll of skillCollections) {
            for (const widget of coll.getWidgets()) {
                widgets[widget.name] = {
                    skill: widget.skill,
                    collection: coll.name,
                    url: `/widgets/${widget.name}.js`,
                } satisfies AppWidgetInfo;
            }
        }
        pkg.widgets = widgets;
    },
    async ui(pkg: AppPackage, config: ToolServerConfig, options: BuildAppPackageOptions) {
        if (config.uiConfig) {
            pkg.ui = { ...config.uiConfig };
            const origin = options.origin || 'http://localhost';
            pkg.ui.src = new URL(pkg.ui.src, origin).toString();
            if (!pkg.ui.isolation) {
                pkg.ui.isolation = 'shadow';
            }
        }
    },
    async settings(pkg: AppPackage, config: ToolServerConfig) {
        if (config.settings) {
            pkg.settings_schema = { ...config.settings };
        }
    },
    async activities(pkg: AppPackage, config: ToolServerConfig) {
        const allActivities: RemoteActivityDefinition[] = [];
        for (const coll of config.activities || []) {
            for (const def of coll.getActivityDefinitions()) {
                allActivities.push({ ...def, collection: coll.name });
            }
        }
        pkg.activities = allActivities;
    },
    async hooks(pkg: AppPackage, config: ToolServerConfig) {
        const prefix = config.prefix || '/api';
        const lifecycleHooks = new Set(
            config.hooks?.filter((hook) => hook.kind === 'lifecycle').map((hook) => hook.name),
        );
        const eventHooks = (config.hooks ?? [])
            .filter((hook) => hook.kind === 'event')
            .map((hook) => ({
                name: hook.name,
                path: `${prefix}/hooks/${hook.name}`,
                ...(hook.description ? { description: hook.description } : {}),
            }));
        if (lifecycleHooks.size > 0 || eventHooks.length > 0) {
            pkg.hooks = {
                ...(lifecycleHooks.has('install') && { install: `${prefix}/hooks/install` }),
                ...(lifecycleHooks.has('uninstall') && { uninstall: `${prefix}/hooks/uninstall` }),
                ...(eventHooks.length > 0 && { events: eventHooks }),
            };
        }
    },
    async subscriptions(pkg: AppPackage, config: ToolServerConfig) {
        const subscriptions = config.subscriptions ?? [];
        const seenIds = new Set<string>();
        const hooksByName = new Map((config.hooks ?? []).map((hook) => [hook.name, hook]));

        for (const subscription of subscriptions) {
            if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(subscription.id)) {
                throw new Error(
                    `Invalid app event subscription id '${subscription.id}'. Subscription ids must be kebab case.`,
                );
            }
            if (seenIds.has(subscription.id)) {
                throw new Error(`Duplicate app event subscription id '${subscription.id}'.`);
            }
            seenIds.add(subscription.id);

            const hook = hooksByName.get(subscription.hook);
            if (!hook) {
                throw new Error(
                    `App event subscription '${subscription.id}' references missing hook '${subscription.hook}'.`,
                );
            }
            if (hook.kind !== 'event') {
                throw new Error(
                    `App event subscription '${subscription.id}' must reference an event hook; '${subscription.hook}' is a lifecycle hook.`,
                );
            }
        }

        pkg.subscriptions = subscriptions.map((subscription) => ({ ...subscription }));
    },
};

function normalizeScopes(scope: BuildAppPackageOptions['scope']): Set<AppPackageScope> {
    const values = Array.isArray(scope) ? scope : typeof scope === 'string' ? scope.split(',') : [scope || 'all'];
    return new Set(values.filter(Boolean) as AppPackageScope[]);
}

export async function buildAppPackage(
    config: ToolServerConfig,
    options: BuildAppPackageOptions = {},
): Promise<AppPackage> {
    const pkg: AppPackage = {
        oauth_scopes: config.oauth_scopes ? [...config.oauth_scopes] : undefined,
        oauth_client: config.oauth_client ? { redirect_uris: [...config.oauth_client.redirect_uris] } : undefined,
    };

    const scopes = normalizeScopes(options.scope);
    if (scopes.has('all')) {
        await builders.tools(pkg, config, options);
        await builders.interactions(pkg, config, options);
        await builders.types(pkg, config, options);
        await builders.processes(pkg, config, options);
        await builders.views(pkg, config, options);
        await builders.templates(pkg, config, options);
        await builders.dashboards(pkg, config, options);
        await builders.widgets(pkg, config, options);
        await builders.ui(pkg, config, options);
        await builders.settings(pkg, config, options);
        await builders.activities(pkg, config, options);
        await builders.hooks(pkg, config, options);
        await builders.subscriptions(pkg, config, options);
    } else {
        if (scopes.has('tools')) {
            await builders.tools(pkg, config, options);
        }
        if (scopes.has('interactions')) {
            await builders.interactions(pkg, config, options);
        }
        if (scopes.has('types')) {
            await builders.types(pkg, config, options);
        }
        if (scopes.has('processes')) {
            await builders.processes(pkg, config, options);
        }
        if (scopes.has('views')) {
            await builders.views(pkg, config, options);
        }
        if (scopes.has('templates')) {
            await builders.templates(pkg, config, options);
        }
        if (scopes.has('dashboards')) {
            await builders.dashboards(pkg, config, options);
        }
        if (scopes.has('widgets')) {
            await builders.widgets(pkg, config, options);
        }
        if (scopes.has('ui')) {
            await builders.ui(pkg, config, options);
        }
        if (scopes.has('settings')) {
            await builders.settings(pkg, config, options);
        }
        if (scopes.has('activities')) {
            await builders.activities(pkg, config, options);
        }
        if (scopes.has('hooks')) {
            await builders.hooks(pkg, config, options);
        }
        if (scopes.has('subscriptions')) {
            await builders.subscriptions(pkg, config, options);
        }
    }

    return pkg;
}

async function handlePackageRequest(c: Context, config: ToolServerConfig) {
    const pkg = await buildAppPackage(config, {
        scope: c.req.query('scope') || 'all',
        origin: new URL(c.req.url).origin,
        toolUseContext: await getRequestPayload<ToolUseContext>(c),
        includeToolSecrets: c.req.header(TOOL_SECRETS_DISCOVERY_HEADER) === 'true',
    });
    c.header('Vary', TOOL_SECRETS_DISCOVERY_HEADER, { append: true });
    return c.json(pkg);
}

export function createPackageRoute(app: Hono, basePath: string, config: ToolServerConfig) {
    app.get(basePath, (c: Context) => {
        return handlePackageRequest(c, config);
    });

    app.post(basePath, (c: Context) => {
        return handlePackageRequest(c, config);
    });
}
