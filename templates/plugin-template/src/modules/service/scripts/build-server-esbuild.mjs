// Option B — self-contained tool-server bundle via esbuild (drop-in for `rollup -c`).
// Bundles src/tool-server/{server,server-node,config}.ts into lib/ with ONLY Node builtins
// external, so the published lib/server.js runs with no node_modules. Ports the rollup
// vertesia import transformers (?skill/?template/?prompt/?raw) to esbuild so skill/interaction
// apps bundle too. write-app-package.mjs still emits dist/app-package*.json afterwards.

import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { renderTransformerModule, validateBuiltInteractionPrompts } from './build-server-support.mjs';

const sandbox = process.argv.includes('--sandbox');
const bt = await import('@vertesia/build-tools');
// Transformers are TransformerRule objects: { pattern: RegExp, transform: fn, virtual?: bool }.
const rules = [
    bt.skillCollectionTransformer,
    bt.skillTransformer,
    bt.templateCollectionTransformer,
    bt.templateTransformer,
    bt.promptTransformer,
    bt.rawTransformer,
].filter((r) => r && typeof r.transform === 'function' && r.pattern);

const ANY = new RegExp(rules.map((r) => r.pattern.source).join('|'));
// Widgets (.tsx) referenced by ?skills collections are reported by the transform as
// result.widgets = [{ name, path }]. The rollup build compiled them via build-tools'
// compileWidgets (rollup, react external); we collect them here and esbuild-compile them
// to dist/widgets/<name>.js after the server bundle so widget apps keep working.
const collectedWidgets = new Map();
const plugin = {
    name: 'vertesia-transforms',
    setup(b) {
        if (!rules.length) return;
        b.onResolve({ filter: ANY }, (args) => {
            // A transformed import may be suffixed (`./SKILL.md?skill`) OR bare (`./SKILL.md`,
            // `./TEMPLATE.md`) — handle both: no `?` means an empty query suffix, not slice(-1).
            const q = args.path.indexOf('?');
            const clean = q >= 0 ? args.path.slice(0, q) : args.path;
            const suffix = q >= 0 ? args.path.slice(q) : '';
            const abs = isAbsolute(clean) ? clean : resolve(args.resolveDir || dirname(args.importer), clean);
            return { path: abs + suffix, namespace: 'vtx' };
        });
        b.onLoad({ filter: /.*/, namespace: 'vtx' }, async (args) => {
            const q = args.path.indexOf('?');
            const clean = q >= 0 ? args.path.slice(0, q) : args.path;
            // Match the transformer against the FULL path (suffixed or bare filename).
            const rule = rules.find((r) => r.pattern.test(args.path));
            if (!rule) throw new Error(`no transformer for ${args.path}`);
            let content = '';
            if (!rule.virtual) {
                try {
                    content = readFileSync(clean, 'utf-8');
                } catch {}
            }
            const r = await rule.transform(content, clean);
            for (const w of r.widgets || []) {
                const wp = isAbsolute(w.path) ? w.path : resolve(dirname(clean), w.path);
                collectedWidgets.set(w.name, wp);
            }
            if (rule.schema) {
                const validation = rule.schema.safeParse(r.data);
                if (!validation.success) {
                    const errors = validation.error.issues
                        .map((error) => `  - ${error.path.join('.')}: ${error.message}`)
                        .join('\n');
                    throw new Error(`Validation failed for ${clean}:\n${errors}`);
                }
            }
            // Transformers also emit scripts, skill resource files and template assets.
            for (const asset of r.assets || []) {
                const destination = resolve('dist', asset.destPath);
                mkdirSync(dirname(destination), { recursive: true });
                copyFileSync(asset.sourcePath, destination);
            }
            return { contents: renderTransformerModule(r), loader: 'js', resolveDir: dirname(clean) };
        });
    },
};

// The Vertesia sandbox runs the service bundle in workerd. Two optional features are declared to it in
// lib/server-sandbox.json, which the publish build archives with the bundle:
//   - Node.js compatibility: a Node built-in no npm package provides stays an import (`node:fs`, `node:crypto`…).
//     workerd implements most of them in memory; child_process, worker_threads and native addons do not work there.
//   - WebAssembly: `import engine from './engine.wasm'` gives a compiled WebAssembly.Module. Each file is copied to
//     lib/sandbox-modules/ and declared as a module; the sandbox refuses to compile WebAssembly from bytes at runtime.
// A bundle that needs neither gets no descriptor and runs with Node compatibility off, as before.
const SANDBOX_DESCRIPTOR = 'lib/server-sandbox.json';
const SANDBOX_MODULES = 'lib/sandbox-modules';
const NODE_BUILTINS = new Set(builtinModules.filter((name) => !name.startsWith('_')));
const WASM_IMPORT = /\.wasm(\?module)?$/;
const sandboxFeatures = { wasmModules: new Map() };

function wasmModuleName(file) {
    const stem =
        basename(file, '.wasm')
            .replace(/[^A-Za-z0-9_-]/g, '_')
            .slice(0, 48) || 'module';
    const digest = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 12);
    return `sandbox-modules/${stem}-${digest}.wasm`;
}

const sandboxRuntimePlugin = {
    name: 'vertesia-sandbox-runtime',
    setup(b) {
        b.onResolve({ filter: /^(node:)?[a-z_][a-z0-9_/]*$/ }, async (args) => {
            if (args.pluginData?.vertesiaSandbox) return undefined;
            const prefixed = args.path.startsWith('node:');
            const name = prefixed ? args.path.slice('node:'.length) : args.path;
            if (!NODE_BUILTINS.has(name)) return undefined;
            // A browser polyfill installed under the same name (`buffer`, `events`…), or a package's `browser` field
            // mapping (`"node:crypto": "./shim.js"`), is bundled as before; only an unresolved built-in goes to workerd.
            const installed = await b.resolve(args.path, {
                kind: args.kind,
                importer: args.importer,
                resolveDir: args.resolveDir,
                pluginData: { vertesiaSandbox: true },
            });
            if (!installed.errors.length && !installed.external) return installed;
            // workerd loads Node built-ins as ES modules: a CommonJS require() of one would stay a dynamic
            // require in the bundle and fail when the sandbox loads it.
            if (args.kind === 'require-call')
                return {
                    errors: [
                        {
                            text:
                                `require('${args.path}') cannot run in the Vertesia sandbox. Import the module ` +
                                'instead, or use a dependency that ships an ES module build.',
                        },
                    ],
                };
            return { path: `node:${name}`, external: true, sideEffects: false };
        });
        b.onResolve({ filter: WASM_IMPORT }, async (args) => {
            if (args.pluginData?.vertesiaSandbox) return undefined;
            const resolved = await b.resolve(args.path.replace(/\?module$/, ''), {
                kind: args.kind,
                importer: args.importer,
                resolveDir: args.resolveDir,
                pluginData: { vertesiaSandbox: true },
            });
            if (resolved.errors.length) return { errors: resolved.errors };
            const name = wasmModuleName(resolved.path);
            sandboxFeatures.wasmModules.set(name, resolved.path);
            copyFileSync(resolved.path, resolve('lib', name));
            return { path: `./${name}`, external: true, sideEffects: false };
        });
    },
};

// The Node build inlines each WebAssembly file, so lib/server.js stays self-contained.
const nodeWasmPlugin = {
    name: 'vertesia-node-wasm',
    setup(b) {
        b.onResolve({ filter: WASM_IMPORT }, async (args) => {
            if (args.pluginData?.vertesiaWasm) return undefined;
            // esbuild's resolver, so a module imported from a package (`pkg/engine.wasm`) resolves as in the sandbox.
            const resolved = await b.resolve(args.path.replace(/\?module$/, ''), {
                kind: args.kind,
                importer: args.importer,
                resolveDir: args.resolveDir,
                pluginData: { vertesiaWasm: true },
            });
            if (resolved.errors.length) return { errors: resolved.errors };
            return { path: resolved.path, namespace: 'vertesia-wasm' };
        });
        b.onLoad({ filter: /.*/, namespace: 'vertesia-wasm' }, (args) => ({
            contents: `export default new WebAssembly.Module(Buffer.from(${JSON.stringify(
                readFileSync(args.path).toString('base64'),
            )}, 'base64'));`,
            loader: 'js',
        }));
    },
};

mkdirSync('lib', { recursive: true });
if (sandbox) {
    // Only what this build declares is archived: the publish check refuses a module the descriptor does not list.
    rmSync(SANDBOX_DESCRIPTOR, { force: true });
    rmSync(SANDBOX_MODULES, { recursive: true, force: true });
    mkdirSync(SANDBOX_MODULES);
}
const result = await build({
    entryPoints: sandbox
        ? { 'server-sandbox': 'src/tool-server/server.ts' }
        : {
              server: 'src/tool-server/server.ts',
              'server-node': 'src/tool-server/server-node.ts',
              config: 'src/tool-server/config.ts',
          },
    bundle: true,
    platform: sandbox ? 'browser' : 'node',
    alias: sandbox ? { '@vertesia/tools-sdk': '@vertesia/tools-sdk/sandbox' } : {},
    format: 'esm',
    target: sandbox ? 'es2022' : 'node24',
    outdir: 'lib',
    plugins: [plugin, sandbox ? sandboxRuntimePlugin : nodeWasmPlugin],
    logLevel: 'warning',
    metafile: sandbox,
});
if (sandbox) {
    // Resolution sees imports that tree-shaking later drops, so declare only what the emitted bundle still imports:
    // an unused feature would make the publish check require a runtime the bundle does not need.
    const emitted = new Set(
        Object.values(result.metafile.outputs).flatMap((output) =>
            output.imports.filter((entry) => entry.external).map((entry) => entry.path),
        ),
    );
    const usesNodejs = [...emitted].some((path) => path.startsWith('node:'));
    for (const name of sandboxFeatures.wasmModules.keys()) {
        if (emitted.has(`./${name}`)) continue;
        sandboxFeatures.wasmModules.delete(name);
        rmSync(resolve('lib', name), { force: true });
    }
    const wasmModules = [...sandboxFeatures.wasmModules.keys()].sort();
    if (!wasmModules.length) rmSync(SANDBOX_MODULES, { recursive: true, force: true });
    if (usesNodejs || wasmModules.length) {
        const descriptor = {
            descriptor_version: 1,
            ...(usesNodejs ? { nodejs_compat: true } : {}),
            ...(wasmModules.length ? { wasm_modules: wasmModules } : {}),
        };
        writeFileSync(SANDBOX_DESCRIPTOR, `${JSON.stringify(descriptor, null, 4)}\n`);
        console.log(`[sandbox] runtime features -> ${SANDBOX_DESCRIPTOR}: ${JSON.stringify(descriptor)}`);
    }
}
console.log(
    sandbox
        ? '[sandbox] browser bundle -> lib/server-sandbox.js'
        : '[B] esbuild self-contained bundle -> lib/server.js, lib/server-node.js, lib/config.js',
);

// Import the actual production bundle, not the TypeScript source. This catches transformer or
// bundler regressions that source-level interaction tests cannot see (for example a `?prompt`
// import silently becoming `{}` and reaching the model as an empty message list).
if (!sandbox) {
    const builtConfigUrl = pathToFileURL(resolve('lib/config.js')).href;
    const { ServerConfig: builtServerConfig } = await import(`${builtConfigUrl}?validation=${Date.now()}`);
    const interactionValidation = validateBuiltInteractionPrompts(builtServerConfig);
    console.log(
        `[B] validated ${interactionValidation.promptCount} prompt(s) across ${interactionValidation.interactionCount} interaction(s)`,
    );
}

// Compile skill widgets to dist/widgets/<name>.js (browser ESM, React provided by the host).
// Mirrors build-tools' compileWidgets DEFAULT_EXTERNALS so the widget loads in the app shell.
if (collectedWidgets.size > 0) {
    mkdirSync('dist/widgets', { recursive: true });
    const WIDGET_EXTERNAL = ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client'];
    for (const [name, path] of collectedWidgets) {
        await build({
            entryPoints: [path],
            bundle: true,
            platform: 'browser',
            format: 'esm',
            target: 'es2022',
            jsx: 'automatic',
            external: WIDGET_EXTERNAL,
            outfile: `dist/widgets/${name}.js`,
            logLevel: 'warning',
        });
    }
    console.log(`[B] compiled ${collectedWidgets.size} widget(s) -> dist/widgets/`);
}
