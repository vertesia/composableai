import { z } from 'zod';
import { conditional, nonEmpty } from './schema-primitives.js';

const sql = nonEmpty('sql');
const esql = nonEmpty('esql');

export const ContentQueryPayloadSchema = z
    .strictObject({
        sql: z
            .string()
            .meta({
                deprecated: true,
                description: 'Deprecated. SQL query against the project index (`FROM content`). Prefer `dsl`.',
            })
            .optional(),
        esql: z
            .string()
            .meta({
                deprecated: true,
                description: 'Deprecated. ES|QL query against the project index (`FROM content`). Prefer `dsl`.',
            })
            .optional(),
        dsl: z
            .strictObject({
                query: z
                    .record(z.string(), z.unknown())
                    .meta({ description: 'Elasticsearch query clause (for example `{ "match_all": {} }`).' })
                    .optional(),
                aggs: z
                    .record(z.string(), z.unknown())
                    .meta({ description: 'Elasticsearch aggregations object.' })
                    .optional(),
                size: z
                    .number()
                    .meta({
                        description:
                            'Maximum number of hits to return (default 100). `from + size` must be at most 10000.',
                    })
                    .optional(),
                from: z
                    .number()
                    .meta({
                        description: 'Pagination offset (default 0). `from + size` must be at most 10000.',
                    })
                    .optional(),
                sort: z
                    .array(z.record(z.string(), z.unknown()))
                    .meta({ description: 'Sort clauses (for example `[{ "created_at": "desc" }]`).' })
                    .optional(),
                _source: z
                    .strictObject({
                        includes: z
                            .array(z.string())
                            .meta({
                                description:
                                    'Field paths or wildcard patterns to include in each hit source (for example `["name", "properties.year"]`).',
                            })
                            .optional(),
                        excludes: z
                            .array(z.string())
                            .meta({
                                description:
                                    'Field paths or wildcard patterns to exclude from each hit source. Server-excluded internal fields are always excluded.',
                            })
                            .optional(),
                    })
                    .meta({
                        description:
                            'Restrict the fields returned in each hit source. Server-excluded internal fields (text, embeddings, security) are always excluded.',
                    })
                    .optional(),
            })
            .meta({
                description:
                    'Elasticsearch Query DSL subset supporting `query`, `aggs`, `size`, `from`, `sort`, and `_source`.',
            })
            .optional(),
        format: z
            .enum(['json', 'csv', 'table'])
            .meta({
                deprecated: true,
                description: 'Deprecated and ignored by the server.',
            })
            .optional(),
        collection_id: z
            .string()
            .meta({
                description:
                    'Optional collection ID to restrict a DSL query to the collection members (static or dynamic).',
            })
            .optional(),
        all_revisions: z
            .boolean()
            .meta({
                description:
                    'Include superseded document revisions across all query modes. Defaults to false (head revisions only).',
            })
            .optional(),
    })
    .meta({
        id: 'ContentQueryPayload',
        description:
            'Query the project content index. Provide `dsl` (recommended Elasticsearch Query DSL subset), or the deprecated `sql` or `esql` string. Exactly one of `dsl`, `sql`, or `esql` must be provided; an empty `sql` or `esql` counts as absent.',
        allOf: [
            conditional({ not: { anyOf: [sql, esql] } }, { required: ['dsl'] }),
            conditional(sql, { not: { anyOf: [esql, { required: ['dsl'] }] } }),
            conditional(esql, { not: { required: ['dsl'] } }),
        ],
    });

export const ContentQueryResultSchema = z
    .strictObject({
        type: z.enum(['sql', 'esql', 'dsl']),
        columns: z.array(z.strictObject({ name: z.string(), type: z.string() })).optional(),
        rows: z.array(z.array(z.unknown())).optional(),
        hits: z.array(z.strictObject({ id: z.string(), score: z.number(), source: z.unknown() })).optional(),
        total: z.number().optional(),
        aggregations: z.record(z.string(), z.unknown()).optional(),
        cursor: z
            .string()
            .meta({
                deprecated: true,
                description: 'Deprecated. No longer populated; check `truncated` instead.',
            })
            .optional(),
        truncated: z
            .boolean()
            .meta({
                description:
                    'True when the backend truncated tabular results before returning (for example SQL fetch_size or ES|QL is_partial).',
            })
            .optional(),
        took: z.number().optional(),
    })
    .meta({ id: 'ContentQueryResult' });
