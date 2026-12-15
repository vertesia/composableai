import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { transformImports } from '../../import-transform/index.js';
import { wasmTransformer } from './wasm.js';

// A WebAssembly module exporting `add(i32, i32) -> i32`.
const ADD_WASM = Uint8Array.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f, 0x03, 0x02,
    0x01, 0x00, 0x07, 0x07, 0x01, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00, 0x0a, 0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x20,
    0x01, 0x6a, 0x0b,
]);

describe('wasmTransformer', () => {
    it('gives a .wasm import in the compiled output a WebAssembly.Module', async () => {
        const root = mkdtempSync(join(tmpdir(), 'wasm-transformer-'));
        try {
            mkdirSync(join(root, 'src'));
            mkdirSync(join(root, 'lib'));
            writeFileSync(join(root, 'package.json'), '{"type":"module"}');
            writeFileSync(join(root, 'src/add.wasm'), ADD_WASM);
            writeFileSync(
                join(root, 'lib/server.js'),
                "import adder from './add.wasm';\nexport const sum = new WebAssembly.Instance(adder).exports.add(2, 3);\n",
            );
            await transformImports({
                libDir: join(root, 'lib'),
                srcDir: join(root, 'src'),
                transformers: [wasmTransformer],
                assetsDir: false,
            });
            const server = await import(pathToFileURL(join(root, 'lib/server.js')).href);
            expect(server.sum).toBe(5);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
