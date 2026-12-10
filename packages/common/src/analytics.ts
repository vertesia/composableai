import type * as Wire from './wire-types.generated.js';

/**
 * The five run-analytics contract types, inferred from `./api-schemas/analytics.js`. Their
 * documentation moved with them — a doc comment here would be published on TOP of the schema's
 * `description` and the two would drift.
 */
export type AnalyticsAxis = Wire.AnalyticsAxis;

export type RunAnalyticsQuery = Wire.RunAnalyticsQuery;

export type RunAnalyticsGroupBy = Wire.RunAnalyticsGroupBy;

export type TimeResolution = Wire.TimeResolution;

export type RunAnalyticsResult = Wire.RunAnalyticsResult;

/** Entity with status breakdown */
export interface EntityStatusCounts {
    id: string;
    /* Optional human-readable name for the entity, if available */
    name?: string;
    /** For interactions: the published version number */
    version?: number;
    /** For interactions: the lifecycle status (draft, published, archived) */
    status?: string;
    /** Total count, or null if query failed */
    total: number | null;
    /** Counts by status, values are null if individual status query failed */
    byStatus: Record<string, number | null>;
    /** True if any query for this entity failed */
    hasErrors?: boolean;
}

/** Scalable analytics summary */
export interface RunsAnalyticsSummary {
    /** Total count of runs (from estimatedDocumentCount), null if failed */
    total: number | null;
    /** Counts by status, values are null if individual query failed */
    byStatus: Record<string, number | null>;
    /** Counts by environment with status breakdown */
    byEnvironment: EntityStatusCounts[];
    /** Counts by interaction with status breakdown */
    byInteraction: EntityStatusCounts[];
    /** Counts by code-based interaction with status breakdown */
    byCodeInteraction?: EntityStatusCounts[];
    /** Number of queries that failed out of total */
    queryStats: {
        total: number;
        failed: number;
    };
    /** The range the counts cover. Only returned when the request opts in with `effective_range=true`. */
    effectiveRange?: RunsAnalyticsEffectiveRange;
}

/**
 * The date range a runs analytics response covers, as the server applied it. It can differ from the
 * requested range: the time series defaults to the last 30 days when no range is given.
 */
export interface RunsAnalyticsEffectiveRange {
    /** Inclusive start in ISO format, or null when the range has no lower bound */
    start: string | null;
    /** Inclusive end in ISO format, or null when the range has no upper bound */
    end: string | null;
}

/** Options shared by the runs analytics requests */
export interface RunsAnalyticsOptions {
    /**
     * Ask the server for the range it applied (`effective_range=true`). The time series then returns a
     * {@link RunsTimeSeriesResult} instead of a bare array, and the other responses gain `effectiveRange`.
     */
    effectiveRange?: boolean;
}

/** Run count for one day of the runs time series */
export interface RunsTimeSeriesPoint {
    /** Start of the day (UTC) in ISO format: the JSON response carries a string, not a `Date` */
    timestamp: string;
    count: number;
}

/** Runs time series together with the range it covers */
export interface RunsTimeSeriesResult {
    points: RunsTimeSeriesPoint[];
    /** Absent when the server predates the effective range and returned a bare array */
    effectiveRange?: RunsAnalyticsEffectiveRange;
}

/** Date range filter for analytics queries */
export interface DateRangeQuery {
    /** Start date in ISO format, optional (unbounded if omitted) */
    start?: string;
    /** End date in ISO format, optional (unbounded if omitted) */
    end?: string;
}

/** Token usage for a single environment */
export interface TokenUsageByEnvironment {
    environmentId: string;
    environmentName: string;
    /** Total prompt tokens, null if query failed */
    totalPromptTokens: number | null;
}

/** Summary of token usage by environment (requires { environment: 1, created_at: -1, "token_use.prompt": 1 } index) */
export interface TokenUsageSummary {
    byEnvironment: TokenUsageByEnvironment[];
    queryStats: {
        total: number;
        failed: number;
    };
    /** The range the totals cover. Only returned when the request opts in with `effective_range=true`. */
    effectiveRange?: RunsAnalyticsEffectiveRange;
}
