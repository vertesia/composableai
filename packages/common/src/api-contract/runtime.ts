/**
 * ESM runtime helpers imported by AOT precompiled AJV standalone validators.
 *
 * `ajv/dist/standalone` emits CommonJS `require("ajv/dist/runtime/...")` and
 * `require("ajv-formats/dist/formats")` calls even with `code: { esm: true }`. Rewriting those
 * imports to target this module keeps generated validators 100% pure ESM, eliminates CJS/ESM
 * default-export discrepancies across Node and bundlers, and avoids requiring downstream consumers
 * to declare `ajv` or `ajv-formats` as direct dependencies under strict package managers.
 */
import equalModule from 'ajv/dist/runtime/equal.js';
import ucs2lengthModule from 'ajv/dist/runtime/ucs2length.js';
import uriModule from 'ajv/dist/runtime/uri.js';
import * as formatsModule from 'ajv-formats/dist/formats.js';

function unwrapDefault<T>(mod: T): T {
    if (typeof mod === 'function') return mod;
    const record = mod as { default?: unknown } | null | undefined;
    if (record && typeof record === 'object' && 'default' in record) {
        const inner = record.default;
        if (typeof inner === 'function') return inner as T;
        if (inner && typeof inner === 'object' && 'default' in inner) {
            return (inner as { default: T }).default;
        }
    }
    return mod;
}

function unwrapFormats<T>(mod: T): T {
    const record = mod as { fullFormats?: unknown; default?: { fullFormats?: unknown } } | null | undefined;
    if (record?.fullFormats !== undefined) return mod;
    if (record?.default?.fullFormats !== undefined) return record.default as T;
    return mod;
}

export const ajvStandaloneRuntime = {
    equal: unwrapDefault(equalModule),
    ucs2length: unwrapDefault(ucs2lengthModule),
    uri: unwrapDefault(uriModule),
    formats: unwrapFormats(formatsModule),
} as const;
