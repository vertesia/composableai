/**
 * Vite plugin set that mounts a Vertesia Hono tool server as middleware on
 * the Vite dev server. Includes the Vertesia import transformers needed by
 * `ssrLoadModule` to handle `?skill` / `?template` / `?prompt` / `?raw`
 * imports in the tool server source.
 *
 *   - `vite dev`     → loads the server entry via `ssrLoadModule` (source,
 *                      with HMR invalidation)
 *   - `vite preview` → loads the compiled server from `lib/` (validates
 *                      production output)
 *
 * The Hono app is served on the same port as Vite under `/api`.
 *
 * @example
 * ```typescript
 * // vite.config.ts
 * import { defineConfig } from 'vite';
 * import { apiServerPlugin } from '@vertesia/build-tools/vite';
 *
 * export default defineConfig({
 *     plugins: [
 *         apiServerPlugin({ entry: './src/tool-server/server.ts' }),
 *     ],
 * });
 * ```
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import * as nodeModule from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRequestListener } from '@hono/node-server';
import type { Plugin, ViteDevServer } from 'vite';
import { vertesiaDevServerPlugin } from './dev-server.js';

interface HonoApp {
    fetch: (request: Request, env?: unknown, executionCtx?: unknown) => Response | Promise<Response>;
}

const RUNTIME_CONFIG_MARKER = 'vertesia-runtime-config';
const RUNTIME_CONFIG_VERSION = 'v1';

export function injectRuntimeConfigMarker(html: string, authMode?: string): string {
    if (authMode && authMode !== 'central' && authMode !== 'firebase' && authMode !== 'federated') {
        throw new Error('VITE_AUTH_MODE must be firebase, central or federated');
    }
    // A federated app signs users in itself: the serving gateway has no sign-in to select for it.
    const gatewayAuthMode = authMode === 'federated' ? undefined : authMode;
    const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
    const markerName = new RegExp(`\\bname\\s*=\\s*(["'])${RUNTIME_CONFIG_MARKER}\\1`, 'i');
    const existing = metaTags.find((tag) => markerName.test(tag));
    const modeAttribute = gatewayAuthMode ? ` data-auth-mode="${gatewayAuthMode}"` : '';
    const marker = `<meta name="${RUNTIME_CONFIG_MARKER}" content="${RUNTIME_CONFIG_VERSION}"${modeAttribute} />`;
    if (existing) return gatewayAuthMode ? html.replace(existing, marker) : html;

    return html.replace(/<\/head>/i, `  ${marker}\n</head>`);
}

type NextHandleFunction = (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => void;

export interface ApiServerPluginOptions {
    /**
     * Tool server entry point (TypeScript source). Resolved by Vite from the
     * project root in dev mode.
     * @default './src/tool-server/server.ts'
     */
    entry?: string;

    /**
     * Compiled server module path used in preview mode. Resolved relative to
     * `process.cwd()` (the consuming project's root when running `vite preview`).
     *
     * Defaults to `entry` with `src/` swapped for `lib/` and the `.ts`
     * extension dropped, which is where a `rootDir: src` / `outDir: lib`
     * tsconfig emits it. Set this explicitly for any other output layout.
     */
    compiledEntry?: string;

    /**
     * Path prefix that routes requests to the Hono server. Requests whose URL
     * starts with this prefix are forwarded; others fall through to Vite.
     * @default '/api'
     */
    apiPrefix?: string;

    /**
     * Names of transformers to enable in dev mode. Defaults to all built-ins
     * (`skill`, `skills`, `template`, `templates`, `prompt`, `raw`).
     */
    transformers?: readonly string[];
}

/**
 * Maps a TypeScript source entry to the JavaScript file tsc emits for it under a
 * `rootDir: src` / `outDir: lib` layout, so the dev and preview entries cannot drift apart.
 */
function compiledEntryFor(entry: string): string {
    return entry.replace(/(^|\/)src\//, '$1lib/').replace(/\.tsx?$/, '.js');
}

export function apiServerPlugin(options: ApiServerPluginOptions = {}): Plugin[] {
    const {
        entry = './src/tool-server/server.ts',
        compiledEntry = compiledEntryFor(entry),
        apiPrefix = '/api',
        transformers,
    } = options;

    // Resolve compiled entry relative to the consumer's cwd. Vite is run from
    // the project root by convention, so this lands at the right file.
    const absoluteCompiledEntry = path.resolve(process.cwd(), compiledEntry);

    let authMode: string | undefined;

    return [
        {
            name: 'vertesia-runtime-config-marker',
            configResolved(config) {
                authMode = config.env.VITE_AUTH_MODE?.trim() || undefined;
            },
            transformIndexHtml(html) {
                return injectRuntimeConfigMarker(html, authMode);
            },
        },

        // Vertesia query-import transformer (skill / raw / prompt / template etc.).
        vertesiaDevServerPlugin(transformers ? { transformers } : undefined),

        // `import engine from './engine.wasm'` gives a WebAssembly.Module, as in the template's service builds.
        wasmModulePlugin(),

        // Hono middleware bridge for dev + preview.
        {
            name: 'vertesia-api-server',

            configureServer(server: ViteDevServer) {
                server.middlewares.use(createDevListener(server, entry, apiPrefix));
            },

            configurePreviewServer(server) {
                server.middlewares.use(createPreviewListener(absoluteCompiledEntry, apiPrefix));
            },
        },
    ];
}

/**
 * Loads a `.wasm` import of the tool server as a compiled `WebAssembly.Module` under `ssrLoadModule`, the way the
 * template's service builds do: the Vertesia sandbox declares the file as a WebAssembly module, and the Node build
 * inlines it. Vite's own handling only covers `?init` imports in browser code.
 */
export function wasmModulePlugin(): Plugin {
    return {
        name: 'vertesia-wasm-module',
        enforce: 'pre',
        configResolved() {
            registerNodeWasmModuleHook();
        },
        load(id, options) {
            if (!options?.ssr) return null;
            const file = id.replace(/\?module$/, '');
            if (!file.endsWith('.wasm')) return null;
            return [
                "import { readFileSync } from 'node:fs';",
                `export default new WebAssembly.Module(readFileSync(${JSON.stringify(file)}));`,
            ].join('\n');
        },
    };
}

let nodeWasmModuleHookRegistered = false;

/**
 * Vite leaves installed packages to Node, so a package's own `import engine from './engine.wasm'` never reaches the
 * plugin's `load` hook. This Node module hook gives those imports the same default export, a compiled
 * `WebAssembly.Module`, as the service builds, which bundle the package and apply their own WebAssembly loaders.
 */
export function registerNodeWasmModuleHook(): void {
    if (nodeWasmModuleHookRegistered || typeof nodeModule.registerHooks !== 'function') return;
    nodeWasmModuleHookRegistered = true;
    nodeModule.registerHooks({
        load(url, context, nextLoad) {
            const file = url.startsWith('file:') ? fileURLToPath(url.replace(/[?#].*$/, '')) : '';
            if (!file.endsWith('.wasm')) return nextLoad(url, context);
            return {
                format: 'module',
                shortCircuit: true,
                source: [
                    "import { readFileSync } from 'node:fs';",
                    `export default new WebAssembly.Module(readFileSync(${JSON.stringify(file)}));`,
                ].join('\n'),
            };
        },
    });
}

/**
 * Connect-compatible middleware that loads the Hono app from source via
 * Vite's `ssrLoadModule` (preserving HMR invalidation on changes).
 */
function createDevListener(server: ViteDevServer, entry: string, apiPrefix: string): NextHandleFunction {
    return async (req, res, next) => {
        if (!req.url?.startsWith(apiPrefix)) {
            return next();
        }
        try {
            const mod = await server.ssrLoadModule(entry);
            const app = mod.default as HonoApp;
            const requestListener = getRequestListener(app.fetch);
            void requestListener(req, res);
        } catch (e) {
            next(e);
        }
    };
}

/**
 * Connect-compatible middleware that loads the compiled Hono app from `lib/`
 * for production validation. The compiled module is cached after first load
 * (no HMR in preview mode).
 */
function createPreviewListener(compiledEntry: string, apiPrefix: string): NextHandleFunction {
    let appPromise: Promise<HonoApp> | null = null;
    return async (req, res, next) => {
        if (!req.url?.startsWith(apiPrefix)) {
            return next();
        }
        try {
            if (!appPromise) {
                appPromise = import(compiledEntry).then((mod) => mod.default);
            }
            const app = await appPromise;
            const requestListener = getRequestListener(app.fetch);
            void requestListener(req, res);
        } catch (e) {
            next(e);
        }
    };
}
