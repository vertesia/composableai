/**
 * Build-time generator for `lib/api-contract/validators.generated.js` (+ `.d.ts`).
 *
 * Emits AOT standalone AJV validators for every published component directly into `lib/` during
 * `pnpm build`, keeping the multi-megabyte generated module out of git while shipping it in the
 * built package under `@vertesia/common/api-contract/validators`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileStandaloneValidators } from '../lib/api-contract/standalone.js';

const componentsPath = fileURLToPath(new URL('../src/api-contract/components.generated.json', import.meta.url));
const outJs = fileURLToPath(new URL('../lib/api-contract/validators.generated.js', import.meta.url));
const outDts = fileURLToPath(new URL('../lib/api-contract/validators.generated.d.ts', import.meta.url));

const components = JSON.parse(readFileSync(componentsPath, 'utf8'));
const code = compileStandaloneValidators(components, {
    runtimeImportSpecifier: './runtime.js',
});

writeFileSync(outJs, code);
writeFileSync(
    outDts,
    "import type { PrecompiledApiValidators } from './engine.js';\n" +
        'export declare const precompiledValidators: PrecompiledApiValidators;\n',
);
