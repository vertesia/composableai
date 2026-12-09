import { describe, expect, it, vi } from 'vitest';
import { VertesiaClient } from './client.js';

function clientAnswering(body: unknown) {
    const requests: Request[] = [];
    const fetchMock = vi.fn(
        async () =>
            new Response(JSON.stringify(body), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
    );
    const client = new VertesiaClient({
        serverUrl: 'https://api.example.com',
        storeUrl: 'https://api.example.com',
        fetch: fetchMock,
        onRequest: (request) => requests.push(request),
    });
    return { client, requests };
}

const range = { start: '2026-01-01T00:00:00.000Z', end: '2026-01-31T00:00:00.000Z' };
const points = [{ timestamp: '2026-01-02T00:00:00.000Z', count: 3 }];

describe('AnalyticsApi', () => {
    it('keeps the bare time series array without the effective range option', async () => {
        const { client, requests } = clientAnswering(points);

        const result = await client.analytics.runsTimeSeries(range, 'env-1');

        expect(result).toEqual(points);
        const url = new URL(requests[0].url);
        expect(url.pathname).toBe('/api/v1/analytics/runs/time-series');
        expect(url.searchParams.get('environment')).toBe('env-1');
        expect(url.searchParams.has('effective_range')).toBe(false);
    });

    it('asks for and returns the effective range of the time series', async () => {
        const effectiveRange = { start: range.start, end: null };
        const { client, requests } = clientAnswering({ points, effectiveRange });

        const result = await client.analytics.runsTimeSeries(range, undefined, { effectiveRange: true });

        expect(result).toEqual({ points, effectiveRange });
        expect(new URL(requests[0].url).searchParams.get('effective_range')).toBe('true');
    });

    it('wraps the bare array of a server that predates the effective range', async () => {
        const { client } = clientAnswering(points);

        const result = await client.analytics.runsTimeSeries(range, undefined, { effectiveRange: true });

        expect(result).toEqual({ points });
    });

    it('sends the effective range option on the summary and token usage', async () => {
        const { client, requests } = clientAnswering({ byEnvironment: [], queryStats: { total: 0, failed: 0 } });

        await client.analytics.runsSummary(range, undefined, { effectiveRange: true });
        await client.analytics.runsTokenUsage(range, undefined, { effectiveRange: true });
        await client.analytics.runsTokenUsage(range);

        expect(requests.map((request) => new URL(request.url).searchParams.get('effective_range'))).toEqual([
            'true',
            'true',
            null,
        ]);
    });
});
