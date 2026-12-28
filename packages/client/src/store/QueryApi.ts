import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type { ContentQueryPayload, ContentQueryResult } from '@vertesia/common';

/** @deprecated Use ContentQueryPayload from @vertesia/common. */
export type QueryPayload = ContentQueryPayload;
/** @deprecated Use ContentQueryResult from @vertesia/common. */
export type QueryResult = ContentQueryResult;

/** Elasticsearch Query DSL subset accepted by `POST /api/v1/query`. */
export type DslQuery = ContentQueryPayload['dsl'];

/** Options accepted by all query helpers. */
export interface QueryOptions {
    /** Include superseded document revisions. Defaults to false (head revisions only). */
    all_revisions?: boolean;
}

/** Options accepted by `dsl()`. */
export interface DslQueryOptions extends QueryOptions {
    /** Optional collection ID to restrict the query to collection members (static or dynamic). */
    collection_id?: string;
}

/** A single hit returned by a DSL query. */
export interface DslQueryHit<S = Record<string, unknown>> {
    id: string;
    score: number;
    source: S;
}

/** Narrowed result returned when executing a DSL query. */
export interface DslQueryResult<S = Record<string, unknown>> {
    type: 'dsl';
    hits: DslQueryHit<S>[];
    total: number;
    aggregations?: Record<string, unknown>;
    took?: number;
}

export type DslQueryPayload = ContentQueryPayload;

/**
 * API for querying indexed documents using an Elasticsearch Query DSL subset.
 * All queries are automatically filtered based on the authenticated user's permissions
 * and restricted to head revisions unless `all_revisions: true` is specified.
 */
export class QueryApi extends ApiTopic {
    constructor(parent: ClientBase, basePath: string = '/api/v1/query') {
        super(parent, basePath);
    }

    /**
     * Execute a DSL query against the project's document index.
     *
     * @param payload - Query payload with `dsl` (and optional `collection_id` / `all_revisions`)
     * @returns Query result with `hits`, `total`, and optional `aggregations`
     *
     * @example DSL query with aggregations
     * ```typescript
     * const result = await client.query.execute({
     *   dsl: {
     *     query: { match: { text: 'machine learning' } },
     *     aggs: { by_type: { terms: { field: 'type.name' } } },
     *     _source: { includes: ['name', 'status', 'properties.year'] },
     *     size: 10,
     *   },
     * });
     * ```
     */
    execute<S = Record<string, unknown>>(payload: DslQueryPayload): Promise<DslQueryResult<S>>;
    execute(payload: ContentQueryPayload): Promise<ContentQueryResult>;
    async execute(payload: ContentQueryPayload): Promise<ContentQueryResult> {
        return this.post('/', { payload });
    }

    /**
     * Execute an Elasticsearch Query DSL subset query.
     *
     * @example
     * ```typescript
     * const { total, hits } = await client.query.dsl({
     *   query: { term: { status: 'completed' } },
     *   _source: { includes: ['name', 'properties.year'] },
     *   size: 10,
     * });
     * ```
     */
    async dsl<S = Record<string, unknown>>(query: DslQuery, options?: DslQueryOptions): Promise<DslQueryResult<S>> {
        return this.execute<S>({
            dsl: query,
            ...(options?.collection_id ? { collection_id: options.collection_id } : {}),
            ...(options?.all_revisions === true ? { all_revisions: true } : {}),
        });
    }
}
