import { Ajv2020 } from 'ajv/dist/2020.js';
import standaloneCodeModule from 'ajv/dist/standalone/index.js';
import ajvFormats from 'ajv-formats';
import type { JsonObject } from '../api-schemas/adapter.js';
import {
    AJV_SCHEMA_ID,
    COMPONENT_REF_PREFIX,
    collectReachableComponents,
    collectUntaggedUnionMembers,
    toAjvComponents,
} from './ajv-schemas.js';

const addFormats = ajvFormats.default;
type StandaloneCodeFn = (ajv: Ajv2020, refs: Record<string, string>) => string;
const standaloneCode: StandaloneCodeFn =
    typeof standaloneCodeModule === 'function'
        ? (standaloneCodeModule as unknown as StandaloneCodeFn)
        : (standaloneCodeModule as unknown as { default: StandaloneCodeFn }).default;

export interface CompileStandaloneValidatorsOptions {
    /**
     * Subset of component names to export validators for. Defaults to every component in
     * `components`.
     *
     * Transitive `$ref` dependencies are included in the compilation graph automatically, and
     * `$ref` member components of reachable untagged `oneOf`/`anyOf` unions are also exported so
     * runtime union error attribution (`expandUnion`) never instantiates runtime AJV.
     */
    componentNames?: Iterable<string>;
    /**
     * Strip non-validating documentation annotations (`description`, `deprecated`, `example`,
     * `examples`) before compiling. Defaults to `true`.
     */
    stripAnnotations?: boolean;
    /**
     * ESM module specifier exporting `ajvStandaloneRuntime`. Defaults to
     * `'@vertesia/common/api-contract/runtime'`.
     */
    runtimeImportSpecifier?: string;
    /**
     * Export name for the combined map object. Defaults to `'precompiledValidators'`.
     */
    mapExportName?: string;
}

const RUNTIME_HELPER_REPLACEMENTS: ReadonlyArray<{
    pattern: RegExp;
    replacement: string;
}> = [
    {
        pattern: /require\("ajv\/dist\/runtime\/ucs2length(?:\.js)?"\)\.default/g,
        replacement: '__ajvRuntime.ucs2length',
    },
    {
        pattern: /require\("ajv\/dist\/runtime\/equal(?:\.js)?"\)\.default/g,
        replacement: '__ajvRuntime.equal',
    },
    {
        pattern: /require\("ajv\/dist\/runtime\/uri(?:\.js)?"\)\.default/g,
        replacement: '__ajvRuntime.uri',
    },
    {
        pattern: /require\("ajv-formats\/dist\/formats(?:\.js)?"\)/g,
        replacement: '__ajvRuntime.formats',
    },
];

function rewriteStandaloneRequires(source: string, runtimeImportSpecifier: string): string {
    let rewritten = source;
    let usesRuntime = false;
    for (const { pattern, replacement } of RUNTIME_HELPER_REPLACEMENTS) {
        const next = rewritten.replace(pattern, () => {
            usesRuntime = true;
            return replacement;
        });
        rewritten = next;
    }

    const remainingRequire = rewritten.match(/\brequire\([^)]*\)/);
    if (remainingRequire) {
        throw new Error(
            `Standalone AJV codegen emitted an unsupported require() call: ${remainingRequire[0]}. ` +
                'Add the helper to api-contract/runtime.ts and RUNTIME_HELPER_REPLACEMENTS.',
        );
    }

    if (!usesRuntime) return rewritten;
    return `import { ajvStandaloneRuntime as __ajvRuntime } from ${JSON.stringify(runtimeImportSpecifier)};\n${rewritten}`;
}

/**
 * Compiles canonical API schema components into a standalone pure-ESM JavaScript module exporting
 * precompiled AJV validator functions.
 *
 * Preserves the exact runtime AJV semantics (`allErrors: true`, `discriminator: true`,
 * `verbose: true`, `ajv-formats`, and the `starts_with` no-op format) while avoiding runtime
 * schema cloning, discriminator tree walks, and `new Function` compilation on cold requests.
 */
export function compileStandaloneValidators(
    components: Readonly<Record<string, JsonObject>>,
    options: CompileStandaloneValidatorsOptions = {},
): string {
    const mapExportName = options.mapExportName ?? 'precompiledValidators';
    const requestedNames = options.componentNames
        ? [...new Set([...options.componentNames].filter((name) => Object.hasOwn(components, name)))]
        : Object.keys(components);

    if (requestedNames.length === 0) {
        return `export const ${mapExportName} = {};\n`;
    }

    const reachableNames = options.componentNames
        ? collectReachableComponents(components, requestedNames)
        : new Set(Object.keys(components));

    const exportSet = new Set(requestedNames);
    for (const member of collectUntaggedUnionMembers(components, reachableNames)) {
        exportSet.add(member);
    }
    const exportNames = [...exportSet].sort();

    const subset: Record<string, JsonObject> = {};
    for (const name of reachableNames) {
        const schema = components[name];
        if (schema) subset[name] = schema;
    }

    const ajv = new Ajv2020({
        strictSchema: false,
        strictTypes: false,
        allErrors: true,
        discriminator: true,
        verbose: true,
        inlineRefs: false,
        code: { source: true, esm: true },
    });
    addFormats(ajv);
    ajv.addFormat('starts_with', true);
    ajv.addSchema({
        $id: AJV_SCHEMA_ID,
        components: {
            schemas: toAjvComponents(subset, { stripAnnotations: options.stripAnnotations ?? true }),
        },
    });

    const refs: Record<string, string> = {};
    for (const name of exportNames) {
        refs[name] = `${AJV_SCHEMA_ID}${COMPONENT_REF_PREFIX}${name}`;
    }

    const rawCode = standaloneCode(ajv, refs);
    const runtimeImportSpecifier = options.runtimeImportSpecifier ?? '@vertesia/common/api-contract/runtime';
    const esmCode = rewriteStandaloneRequires(rawCode, runtimeImportSpecifier);

    // Strip the redundant `"use strict";` directive when prepending ESM imports, and append a
    // combined map export so callers can register all validators without namespace-object overhead.
    const mapEntries = exportNames.map((name) => `${JSON.stringify(name)}:${name}`).join(',');
    return `${esmCode}\nexport const ${mapExportName} = {${mapEntries}};\n`;
}
