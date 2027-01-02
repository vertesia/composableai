import fs from 'node:fs';
import path from 'node:path';
import { build, defineConfig } from 'rolldown';
// Imported from source: @vertesia/build-tools depends on this workspace's packages, so a package
// dependency on it would be a build cycle.
import { thirdPartyLicenses } from '../build-tools/src/licenses/index.ts';
import { EXTERNALS } from './externals.js';

const outputDir = path.resolve('lib');

// Get all directories with an index.js (each becomes a CDN-bundled named export).
const entries = fs.readdirSync(outputDir).filter((name) => {
    const dir = path.join(outputDir, name);
    try {
        if (fs.statSync(dir).isDirectory()) {
            return fs.existsSync(path.join(dir, 'index.js'));
        }
    } catch {
        // ignore
    }
    return false;
});

// Sub-paths whose dynamic imports must stay lazy. i18n imports each locale bundle on first use —
// inlining them costs ~800 KB of JSON in the startup graph for translations the user never reads.
// These entries emit `<stem>.<hash>.chunk.js` siblings next to the entry file; a consuming app
// that copies the entry file must copy the chunks verbatim (they are referenced by relative
// import and already content-hashed).
const CHUNKED_ENTRIES = new Set(['i18n']);

/**
 * The script that draws a chart in its sandboxed frame, which can import nothing: one file with all it needs.
 * Its text becomes the content of the `chart-frame` entry, whose notices then have to list these modules.
 */
async function buildChartFrame() {
    const { output } = await build({
        input: path.join(outputDir, 'chart-frame', 'entry.js'),
        write: false,
        platform: 'browser',
        transform: { define: { 'process.env.NODE_ENV': JSON.stringify('production') } },
        output: { format: 'iife', minify: true, codeSplitting: false },
    });
    return { source: output[0].code, modules: Object.keys(output[0].modules) };
}
const chartFrame = await buildChartFrame();

/**
 * A CommonJS dependency that requires React gets it from an import: rolldown leaves the `require` of an external package
 * as it is, which throws in a browser, when the bundle is loaded.
 */
const REACT_REQUIRE = /\brequire\(\s*(["'])(react|react-dom|react\/jsx-runtime)\1\s*\)/g;
const REACT_IMPORT = 'react-import:';
const reactInCommonJs = {
    name: 'react-in-common-js',
    transform: {
        // By name, because a text that looks like one can be in any file: the runtime of the player's components, and the
        // `react-dom/client` that the sign-in preview loads.
        filter: { id: /react-compiler-runtime|react-dom/, code: REACT_REQUIRE },
        handler: (code) => ({ code: code.replace(REACT_REQUIRE, `require("${REACT_IMPORT}$2")`), map: null }),
    },
    resolveId: (id) => (id.startsWith(REACT_IMPORT) ? `\0${id}` : undefined),
    load(id) {
        if (!id.startsWith(`\0${REACT_IMPORT}`)) return undefined;
        const name = JSON.stringify(id.slice(REACT_IMPORT.length + 1));
        return `import * as all from ${name};\nexport * from ${name};\nexport default all;`;
    },
    generateBundle(_options, bundle) {
        for (const file of Object.values(bundle)) {
            if (file.type === 'chunk' && file.code.includes('Calling `require` for')) {
                throw new Error(`${file.fileName} requires an external package, which throws in a browser`);
            }
        }
    },
};

const jsEntries = entries.map((name) => ({
    input: path.join(outputDir, name, 'index.js'),
    output: {
        format: 'es',
        sourcemap: true,
        minify: true,
        ...(CHUNKED_ENTRIES.has(name)
            ? {
                  dir: outputDir,
                  entryFileNames: `vertesia-ui-${name}.js`,
                  chunkFileNames: `vertesia-ui-${name}.[hash].chunk.js`,
              }
            : {
                  file: path.join(outputDir, `vertesia-ui-${name}.js`),
                  // Each sub-path is published as exactly one file, addressed by the consuming
                  // app's import map, so a dynamic import of an in-package module has nowhere to
                  // emit a chunk. Inline those instead; dynamic imports of *external* packages
                  // are unaffected and still resolve lazily through the import map.
                  codeSplitting: false,
              }),
    },
    // Writes the notices of the packages each sub-path bundle inlines beside it.
    plugins: [
        reactInCommonJs,
        thirdPartyLicenses({
            title: `vertesia-ui-${name}.js`,
            noticesFileName: `vertesia-ui-${name}.THIRD-PARTY-NOTICES.txt`,
            jsonFileName: `vertesia-ui-${name}.third-party-licenses.json`,
            modules: name === 'chart-frame' ? chartFrame.modules : [],
        }),
    ],
    external: EXTERNALS,
    // Substitute `process.env.NODE_ENV` at build time so the published bundle never
    // references the Node-only `process` global (browser consumers would otherwise
    // crash). Pinning to "production" also lets minification drop dev-only branches.
    transform: {
        define: {
            'process.env.NODE_ENV': JSON.stringify('production'),
            ...(name === 'chart-frame' ? { __CHART_FRAME_SOURCE__: JSON.stringify(chartFrame.source) } : {}),
        },
    },
    resolve: {
        mainFields: ['browser', 'module', 'main'],
        conditionNames: ['browser', 'import', 'default'],
    },
    // Inlined dependencies (Radix, framer-motion, ...) start with "use client", which bundling
    // drops and warns about, once per file. It only means something to a React Server Components
    // bundler, and these files are loaded in the browser through an import map.
    checks: {
        moduleLevelDirective: false,
    },
}));

export default defineConfig([...jsEntries]);
