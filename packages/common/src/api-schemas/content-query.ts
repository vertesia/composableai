import { z } from 'zod';

export const ContentQueryPayloadSchema = z
    .strictObject({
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
            }),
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
                description: 'Include superseded document revisions. Defaults to false (head revisions only).',
            })
            .optional(),
    })
    .meta({
        id: 'ContentQueryPayload',
        description: 'Query the project content index using Vertesia Elasticsearch Query DSL (`dsl`).',
    });

export const ContentQueryResultSchema = z
    .strictObject({
        type: z.enum(['dsl']),
        hits: z.array(z.strictObject({ id: z.string(), score: z.number(), source: z.unknown() })).optional(),
        total: z.number().optional(),
        aggregations: z.record(z.string(), z.unknown()).optional(),
        took: z.number().optional(),
    })
    .meta({ id: 'ContentQueryResult' });
