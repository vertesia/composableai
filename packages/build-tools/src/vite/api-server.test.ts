import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { describe, expect, it } from 'vitest';
import { apiServerPlugin, injectRuntimeConfigMarker, wasmModulePlugin } from './api-server.js';

describe('apiServerPlugin runtime configuration marker', () => {
    it('injects the versioned marker into application HTML', () => {
        expect(injectRuntimeConfigMarker('<html><head><title>App</title></head></html>')).toContain(
            '<meta name="vertesia-runtime-config" content="v1" />',
        );
    });

    it('does not duplicate an existing runtime configuration marker', () => {
        const html = '<html><head><meta content="v1" name="vertesia-runtime-config"><title>App</title></head></html>';

        expect(injectRuntimeConfigMarker(html)).toBe(html);
    });

    it('records the explicit app auth mode for the serving gateway', () => {
        expect(injectRuntimeConfigMarker('<head></head>', 'firebase')).toContain('data-auth-mode="firebase"');
        expect(injectRuntimeConfigMarker('<head></head>', 'central')).toContain('data-auth-mode="central"');
        expect(() => injectRuntimeConfigMarker('<head></head>', 'typo')).toThrow('VITE_AUTH_MODE');
    });

    it('records no gateway auth mode for a federated app', () => {
        const result = injectRuntimeConfigMarker('<head></head>', 'federated');
        expect(result).toContain('<meta name="vertesia-runtime-config" content="v1" />');
        expect(result).not.toContain('data-auth-mode');
    });

    it('updates an existing marker with the build mode without duplicating it', () => {
        const html = '<head><meta name="vertesia-runtime-config" content="v1" /></head>';
        const result = injectRuntimeConfigMarker(html, 'firebase');
        expect(result.match(/vertesia-runtime-config/g)).toHaveLength(1);
        expect(result).toContain('data-auth-mode="firebase"');
    });

    it('includes marker emission in the existing API server plugin set', () => {
        expect(apiServerPlugin().map((plugin) => plugin.name)).toContain('vertesia-runtime-config-marker');
    });
});

// A WebAssembly module exporting `add(i32, i32) -> i32`.
const ADD_WASM = Uint8Array.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f, 0x03, 0x02,
    0x01, 0x00, 0x07, 0x07, 0x01, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00, 0x0a, 0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x20,
    0x01, 0x6a, 0x0b,
]);

describe('wasmModulePlugin', () => {
    it('loads a tool-server .wasm import as a compiled WebAssembly module', async () => {
        const root = mkdtempSync(join(tmpdir(), 'wasm-module-plugin-'));
        writeFileSync(join(root, 'add.wasm'), ADD_WASM);
        writeFileSync(
            join(root, 'server.js'),
            "import adder from './add.wasm'; export const sum = new WebAssembly.Instance(adder).exports.add(2, 3);",
        );
        const server = await createServer({
            root,
            configFile: false,
            logLevel: 'silent',
            server: { middlewareMode: true, hmr: false, ws: false },
            plugins: [wasmModulePlugin()],
        });
        try {
            expect((await server.ssrLoadModule(join(root, 'server.js'))).sum).toBe(5);
        } finally {
            await server.close();
            rmSync(root, { recursive: true, force: true });
        }
    });
    it('loads a .wasm import made by an installed package listed in ssr.noExternal', async () => {
        const root = mkdtempSync(join(tmpdir(), 'wasm-module-package-'));
        const pkg = join(root, 'node_modules', 'adder');
        mkdirSync(pkg, { recursive: true });
        writeFileSync(join(pkg, 'add.wasm'), ADD_WASM);
        writeFileSync(
            join(pkg, 'package.json'),
            JSON.stringify({ name: 'adder', version: '1.0.0', type: 'module', exports: './index.js' }),
        );
        writeFileSync(join(pkg, 'index.js'), "import adder from './add.wasm'; export default adder;");
        writeFileSync(
            join(root, 'server.js'),
            "import adder from 'adder'; export const sum = new WebAssembly.Instance(adder).exports.add(2, 3);",
        );
        const server = await createServer({
            root,
            configFile: false,
            logLevel: 'silent',
            server: { middlewareMode: true, hmr: false, ws: false },
            ssr: { noExternal: ['adder'] },
            plugins: [wasmModulePlugin()],
        });
        try {
            expect((await server.ssrLoadModule(join(root, 'server.js'))).sum).toBe(5);
        } finally {
            await server.close();
            rmSync(root, { recursive: true, force: true });
        }
    });
});
