import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    DateRangeQuery,
    RunsAnalyticsOptions,
    RunsAnalyticsSummary,
    RunsTimeSeriesPoint,
    RunsTimeSeriesResult,
    TokenUsageSummary,
} from '@vertesia/common';

/**
 * The point type the time series has always declared without the effective range option. The response
 * carries the timestamp as an ISO string, not a `Date`; the type is kept so existing callers still compile.
 * Use the `effectiveRange` option for points typed as they arrive ({@link RunsTimeSeriesPoint}).
 */
type LegacyRunsTimeSeriesPoint = { timestamp: Date; count: number };

export default class AnalyticsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/analytics');
    }

    /**
     * Run counts by status, environment and interaction. With `options.effectiveRange`, the response also
     * carries the range the server applied (`effectiveRange`).
     */
    runsSummary(
        query?: DateRangeQuery,
        environmentId?: string,
        options?: RunsAnalyticsOptions,
    ): Promise<RunsAnalyticsSummary> {
        return this.get(`/runs/summary${runsQueryString(query, environmentId, options)}`);
    }

    /**
     * Daily run counts. With `options.effectiveRange`, returns the points together with the range the
     * server applied; a server that predates the effective range answers with the points only.
     */
    runsTimeSeries(
        query: DateRangeQuery | undefined,
        environmentId: string | undefined,
        options: RunsAnalyticsOptions & { effectiveRange: true },
    ): Promise<RunsTimeSeriesResult>;
    runsTimeSeries(
        query?: DateRangeQuery,
        environmentId?: string,
        options?: RunsAnalyticsOptions & { effectiveRange?: false },
    ): Promise<LegacyRunsTimeSeriesPoint[]>;
    runsTimeSeries(
        query?: DateRangeQuery,
        environmentId?: string,
        options?: RunsAnalyticsOptions,
    ): Promise<LegacyRunsTimeSeriesPoint[] | RunsTimeSeriesResult>;
    async runsTimeSeries(
        query?: DateRangeQuery,
        environmentId?: string,
        options?: RunsAnalyticsOptions,
    ): Promise<RunsTimeSeriesPoint[] | LegacyRunsTimeSeriesPoint[] | RunsTimeSeriesResult> {
        const result: RunsTimeSeriesPoint[] | RunsTimeSeriesResult = await this.get(
            `/runs/time-series${runsQueryString(query, environmentId, options)}`,
        );
        if (options?.effectiveRange && Array.isArray(result)) {
            return { points: result };
        }
        return result;
    }

    /**
     * Prompt tokens by environment. With `options.effectiveRange`, the response also carries the range the
     * server applied (`effectiveRange`).
     */
    runsTokenUsage(
        query?: DateRangeQuery,
        environmentId?: string,
        options?: RunsAnalyticsOptions,
    ): Promise<TokenUsageSummary> {
        return this.get(`/runs/token-usage${runsQueryString(query, environmentId, options)}`);
    }
}

function runsQueryString(query?: DateRangeQuery, environmentId?: string, options?: RunsAnalyticsOptions): string {
    const params = new URLSearchParams();
    if (query?.start) params.set('start', query.start);
    if (query?.end) params.set('end', query.end);
    if (environmentId) params.set('environment', environmentId);
    if (options?.effectiveRange) params.set('effective_range', 'true');
    const qs = params.toString();
    return qs ? `?${qs}` : '';
}
