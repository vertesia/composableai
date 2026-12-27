import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type { ContentQueryPayload, ContentQueryResult } from '@vertesia/common';

/** @deprecated Use ContentQueryPayload from @vertesia/common. */
export type QueryPayload = ContentQueryPayload;
/** @deprecated Use ContentQueryResult from @vertesia/common. */
export type QueryResult = ContentQueryResult;

/** Elasticsearch Query DSL subset accepted by `POST /api/v1/query`. */
export type DslQuery = NonNullable<ContentQueryPayload['dsl']>;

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

/** Narrowed result returned when executing a SQL or ES|QL query. */
export interface TabularQueryResult {
    type: 'sql' | 'esql';
    columns: Array<{ name: string; type: string }>;
    rows: unknown[][];
    truncated?: boolean;
    /** @deprecated No longer populated; check `truncated` instead. */
    cursor?: string;
    took?: number;
}

export type DslQueryPayload = {
    dsl: DslQuery;
    collection_id?: string;
    all_revisions?: boolean;
    sql?: undefined;
    esql?: undefined;
};

export type SqlQueryPayload = {
    sql: string;
    all_revisions?: boolean;
    esql?: undefined;
    dsl?: undefined;
};

export type EsqlQueryPayload = {
    esql: string;
    all_revisions?: boolean;
    sql?: undefined;
    dsl?: undefined;
};

/**
 * API for querying indexed documents using an Elasticsearch Query DSL subset (recommended),
 * or deprecated SQL / ES|QL queries.
 * All queries are automatically filtered based on the authenticated user's permissions
 * and restricted to head revisions unless `all_revisions: true` is specified.
 */
export class QueryApi extends ApiTopic {
    constructor(parent: ClientBase, basePath: string = '/api/v1/query') {
        super(parent, basePath);
    }

    /**
     * Execute a query against the project's document index.
     *
     * @param payload - Query payload with `dsl` (recommended), or deprecated `sql` / `esql`
     * @returns Query result with `hits`/`total`/`aggregations` (DSL) or `columns`/`rows` (SQL/ES|QL)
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
     *
     * @example SQL query (deprecated)
     * ```typescript
     * const result = await client.query.execute({
     *   sql: "SELECT name, status FROM content WHERE status = 'completed' LIMIT 10",
     * });
     * ```
     *
     * @example ES|QL query (deprecated)
     * ```typescript
     * const result = await client.query.execute({
     *   esql: 'FROM content | WHERE status == "completed" | STATS count = COUNT(*) BY type.name',
     * });
     * ```
     */
    execute<S = Record<string, unknown>>(payload: DslQueryPayload): Promise<DslQueryResult<S>>;
    execute(payload: SqlQueryPayload): Promise<TabularQueryResult>;
    execute(payload: EsqlQueryPayload): Promise<TabularQueryResult>;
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

    /**
     * Execute a SQL query against the project index (`FROM content`).
     *
     * @deprecated Prefer `dsl()` for querying indexed documents.
     */
    async sql(query: string, options?: QueryOptions): Promise<TabularQueryResult> {
        return this.execute({
            sql: query,
            ...(options?.all_revisions === true ? { all_revisions: true } : {}),
        });
    }

    /**
     * Execute an ES|QL query against the project index (`FROM content`).
     *
     * @deprecated Prefer `dsl()` for querying indexed documents.
     */
    async esql(query: string, options?: QueryOptions): Promise<TabularQueryResult> {
        return this.execute({
            esql: query,
            ...(options?.all_revisions === true ? { all_revisions: true } : {}),
        });
    }
}
