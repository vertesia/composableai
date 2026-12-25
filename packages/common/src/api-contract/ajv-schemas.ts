import { isPlainObject, type JsonObject } from '../api-schemas/adapter.js';

/** Canonical OpenAPI component `$ref` prefix used across published schemas. */
export const COMPONENT_REF_PREFIX = '#/components/schemas/';

/** The `$id` the whole component envelope is registered under, and the base of every `$ref` to it. */
export const AJV_SCHEMA_ID = 'vertesia://openapi';

export interface ToAjvComponentsOptions {
    /**
     * Strip non-validating documentation annotations (`description`, `deprecated`, `example`,
     * `examples`) from schema nodes in the AJV copy. Safe for validation and error attribution
     * (`parentSchema` keeps all structural keywords including `oneOf`/`anyOf` `$ref`s), and reduces
     * generated code size.
     */
    stripAnnotations?: boolean;
}

/** Schema keywords whose values are maps of arbitrary names to subschemas (never schemas themselves). */
const SCHEMA_MAP_KEYWORDS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);

/** Schema keywords whose values are a single subschema or an array of subschemas. */
const SUBSCHEMA_KEYWORDS = new Set([
    'items',
    'prefixItems',
    'additionalProperties',
    'contains',
    'propertyNames',
    'not',
    'if',
    'then',
    'else',
    'allOf',
    'anyOf',
    'oneOf',
    'unevaluatedProperties',
    'unevaluatedItems',
]);

/**
 * Visits every schema object in `schema`, parents before children, without mistaking property maps
 * (`properties`, `$defs`, ...) or literal data keywords (`const`, `enum`, `default`) for schemas.
 */
export function visitSchemaNodes(value: unknown, visit: (node: JsonObject) => void): void {
    if (Array.isArray(value)) {
        for (const item of value) visitSchemaNodes(item, visit);
        return;
    }
    if (!isPlainObject(value)) return;
    visit(value);
    for (const [key, item] of Object.entries(value)) {
        if (SCHEMA_MAP_KEYWORDS.has(key)) {
            if (isPlainObject(item)) {
                for (const subschema of Object.values(item)) visitSchemaNodes(subschema, visit);
            }
        } else if (SUBSCHEMA_KEYWORDS.has(key)) {
            visitSchemaNodes(item, visit);
        }
    }
}

/**
 * The published components as AJV can consume them: the same schemas, with the two adjustments
 * AJV's discriminator support requires and the OpenAPI document must not have.
 *
 * `discriminator: true` makes AJV validate a discriminated union through the branch its tag names,
 * instead of trying every branch and reporting all of their failures at once. AJV rejects `mapping`
 * outright ("discriminator: mapping is not supported"), because it derives the tag-to-branch map
 * from each branch's own `const`/`enum` instead, and AJV does not follow a `$ref` on `properties/<tag>`
 * to find that literal. Both fixups apply to AJV's copy only, leaving the published schemas untouched.
 */
export function toAjvComponents(
    apiSchemaComponents: Readonly<Record<string, JsonObject>>,
    options: ToAjvComponentsOptions = {},
): Record<string, JsonObject> {
    const schemas = structuredClone(apiSchemaComponents) as Record<string, JsonObject>;
    const stripAnnotations = options.stripAnnotations ?? false;
    const resolve = (value: unknown): JsonObject | undefined => {
        if (!isPlainObject(value)) return undefined;
        const ref = value.$ref;
        if (typeof ref !== 'string' || !ref.startsWith(COMPONENT_REF_PREFIX)) return value;
        return schemas[ref.slice(COMPONENT_REF_PREFIX.length)];
    };

    for (const componentSchema of Object.values(schemas)) {
        visitSchemaNodes(componentSchema, (node) => {
            if (stripAnnotations) {
                if (typeof node.description === 'string') delete node.description;
                if (typeof node.deprecated === 'boolean') delete node.deprecated;
                if ('example' in node) delete node.example;
                if (Array.isArray(node.examples)) delete node.examples;
            }

            const discriminator = node.discriminator;
            if (!isPlainObject(discriminator) || !Array.isArray(node.oneOf)) return;
            // AJV derives the tag-to-branch map from each branch's own literal, so `mapping` is both
            // redundant and rejected.
            delete discriminator.mapping;

            const tag = discriminator.propertyName;
            if (typeof tag !== 'string') return;
            for (const member of node.oneOf) {
                const branch = resolve(member);
                const properties = branch && isPlainObject(branch.properties) ? branch.properties : undefined;
                const tagSchema = properties?.[tag];
                if (!isPlainObject(tagSchema) || tagSchema.const !== undefined || tagSchema.enum !== undefined)
                    continue;
                // The tag is a `$ref` to a named literal component because the literal carries its own
                // `.meta({ id })`. AJV reads `properties/<tag>` looking for `const` or `enum` and does
                // not follow a `$ref` to find one, so restate the resolved literal alongside the `$ref`.
                const target = resolve(tagSchema);
                if (!target) continue;
                if (target.const !== undefined) tagSchema.const = target.const;
                else if (Array.isArray(target.enum)) tagSchema.enum = target.enum;
            }
        });
    }
    return schemas;
}

/** Collects every component name referenced via `#/components/schemas/<name>` in `value`. */
export function collectComponentRefs(value: unknown, out = new Set<string>()): Set<string> {
    if (Array.isArray(value)) {
        for (const item of value) collectComponentRefs(item, out);
        return out;
    }
    if (!value || typeof value !== 'object') return out;
    for (const [key, item] of Object.entries(value)) {
        if (key === '$ref' && typeof item === 'string' && item.startsWith(COMPONENT_REF_PREFIX)) {
            out.add(item.slice(COMPONENT_REF_PREFIX.length));
        } else {
            collectComponentRefs(item, out);
        }
    }
    return out;
}

/**
 * Returns the transitive `$ref` closure of `rootNames` within `components` (including `rootNames`
 * themselves when present in `components`).
 */
export function collectReachableComponents(
    components: Readonly<Record<string, JsonObject>>,
    rootNames: Iterable<string>,
): Set<string> {
    const seen = new Set<string>();
    const queue: string[] = [];
    for (const name of rootNames) {
        if (Object.hasOwn(components, name) && !seen.has(name)) {
            seen.add(name);
            queue.push(name);
        }
    }
    while (queue.length > 0) {
        const current = queue.pop() as string;
        for (const referenced of collectComponentRefs(components[current])) {
            if (Object.hasOwn(components, referenced) && !seen.has(referenced)) {
                seen.add(referenced);
                queue.push(referenced);
            }
        }
    }
    return seen;
}

/**
 * Collects every `$ref` member component of untagged `oneOf`/`anyOf` unions reachable from
 * `reachableNames`. Exporting these alongside the requested roots ensures `expandUnion` always
 * resolves candidate validators from the precompiled bundle without instantiating runtime AJV.
 */
export function collectUntaggedUnionMembers(
    components: Readonly<Record<string, JsonObject>>,
    reachableNames: Iterable<string>,
): Set<string> {
    const members = new Set<string>();
    for (const name of reachableNames) {
        const schema = components[name];
        if (!schema) continue;
        visitSchemaNodes(schema, (node) => {
            if (node.discriminator !== undefined) return;
            const branches = Array.isArray(node.oneOf)
                ? node.oneOf
                : Array.isArray(node.anyOf)
                  ? node.anyOf
                  : undefined;
            if (!branches?.length) return;
            const candidateRefs: string[] = [];
            for (const branch of branches) {
                const ref = isPlainObject(branch) && typeof branch.$ref === 'string' ? branch.$ref : undefined;
                if (!ref?.startsWith(COMPONENT_REF_PREFIX)) return;
                const target = ref.slice(COMPONENT_REF_PREFIX.length);
                if (!Object.hasOwn(components, target)) return;
                candidateRefs.push(target);
            }
            for (const target of candidateRefs) members.add(target);
        });
    }
    return members;
}
