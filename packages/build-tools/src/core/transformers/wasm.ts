/**
 * WebAssembly transformer preset: a `.wasm` import gives a compiled `WebAssembly.Module`
 */

import { readFileSync } from 'node:fs';
import type { TransformerPreset } from '../types.js';

/**
 * Inlines the module's bytes and compiles them when the server loads, so the post-`tsc` build gives
 * `import engine from './engine.wasm'` the same `WebAssembly.Module` as the Vertesia sandbox and the bundled
 * builds.
 *
 * @example
 * ```typescript
 * import engine from './engine.wasm';
 * const { exports } = await WebAssembly.instantiate(engine, imports);
 * ```
 */
export const wasmTransformer: TransformerPreset = {
    pattern: /\.wasm(\?module)?$/,
    transform: (_content: string, filePath: string) => ({
        data: null,
        code: `export default new WebAssembly.Module(Buffer.from(${JSON.stringify(
            readFileSync(filePath.replace(/\?module$/, '')).toString('base64'),
        )}, 'base64'));\n`,
    }),
};
