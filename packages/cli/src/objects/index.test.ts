import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerObjectsCommand } from './index.js';

const mocks = vi.hoisted(() => ({
    getIntakeCost: vi.fn(),
    getIntakeCostSummary: vi.fn(),
    queryExecute: vi.fn(),
}));
vi.mock('../client.js', () => ({
    getClient: async () => ({
        objects: { getIntakeCost: mocks.getIntakeCost },
        query: { execute: mocks.queryExecute },
        store: { cost: { getIntakeCostSummary: mocks.getIntakeCostSummary } },
    }),
}));

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

async function command(...args: string[]) {
    const program = new Command();
    registerObjectsCommand(program);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await program.parseAsync(['content', ...args], { from: 'user' });
}

const COST = {
    object_id: 'obj',
    versions: [{ object_id: 'obj', created_at: '2026-11-01T00:00:00.000Z', head: true }],
    run_count: 2,
    cost_usd: 0.0123,
    priced_calls: 5,
    unpriced_calls: 1,
    runs: [
        {
            root_run_id: 'run-2',
            object_id: 'obj',
            outcome: 'completed',
            content_type_name: 'Invoice',
            started_at: '2026-11-10T12:00:00.000Z',
            last_event_at: '2026-11-10T12:01:00.000Z',
            cost_usd: 0.01,
            priced_calls: 4,
            unpriced_calls: 1,
            failed_calls: 0,
            calls: { inference: 5 },
            tokens: { input: 1000 },
        },
    ],
};

describe('content intake-cost CLI', () => {
    it('prints the total and one line per run', async () => {
        mocks.getIntakeCost.mockResolvedValue(COST);
        await command('intake-cost', 'obj');
        expect(mocks.getIntakeCost).toHaveBeenCalledWith('obj', undefined);
        const lines = vi.mocked(console.log).mock.calls.map((call) => String(call[0]));
        expect(lines[0]).toBe('$0.0123 over 2 intake run(s), 5 priced call(s), 1 unpriced');
        expect(lines[1]).toContain('completed');
        expect(lines[1]).toContain('Invoice');
    });

    it('names the version of each run when the cost covers several, and says when it covers one earlier version', async () => {
        mocks.getIntakeCost.mockResolvedValue({
            ...COST,
            versions: [
                { object_id: 'obj', created_at: '2026-11-02T00:00:00.000Z', head: true },
                { object_id: 'obj-v1', created_at: '2026-11-01T00:00:00.000Z', head: false },
            ],
        });
        await command('intake-cost', 'obj');
        let lines = vi.mocked(console.log).mock.calls.map((call) => String(call[0]));
        expect(lines[0]).toContain('over 2 intake run(s) across 2 versions');
        expect(lines[1]).toMatch(/Invoice {2}obj$/);

        vi.mocked(console.log).mockClear();
        mocks.getIntakeCost.mockResolvedValue({
            ...COST,
            versions: [{ object_id: 'obj', created_at: '2026-11-01T00:00:00.000Z', head: false }],
        });
        await command('intake-cost', 'obj');
        lines = vi.mocked(console.log).mock.calls.map((call) => String(call[0]));
        expect(lines[1]).toContain('An earlier version');
    });

    it('forwards the limit and prints raw JSON on request', async () => {
        mocks.getIntakeCost.mockResolvedValue(COST);
        await command('intake-cost', 'obj', '--limit', '10', '--json');
        expect(mocks.getIntakeCost).toHaveBeenCalledWith('obj', { limit: 10 });
        expect(JSON.parse(String(vi.mocked(console.log).mock.calls[0][0]))).toEqual(COST);
    });

    it('rejects an invalid limit before calling the API', async () => {
        await expect(command('intake-cost', 'obj', '--limit', '0')).rejects.toThrow('Invalid limit');
        expect(mocks.getIntakeCost).not.toHaveBeenCalled();
    });
});

const SUMMARY = {
    from: '2026-10-11T00:00:00.000Z',
    to: '2026-11-10T00:00:00.000Z',
    resolution: 'day',
    totals: {
        run_count: 3,
        document_count: 2,
        cost_usd: 0.02,
        priced_calls: 9,
        unpriced_calls: 0,
        failed_calls: 0,
        page_count: 6,
        tokens: {},
    },
    time_series: [],
    per_page: { run_count: 2, page_count: 6, cost_usd: 0.012, average_usd: 0.002, median_usd: 0.0015, p95_usd: 0.004 },
    by_content_type: [{ content_type_name: 'Invoice', run_count: 3, document_count: 2, cost_usd: 0.02, page_count: 6 }],
    by_content_nature: [
        {
            content_nature: 'document',
            run_count: 2,
            document_count: 1,
            cost_usd: 0.012,
            page_count: 6,
            duration_seconds: 0,
        },
        {
            content_nature: 'video',
            run_count: 1,
            document_count: 1,
            cost_usd: 0.008,
            page_count: 0,
            duration_seconds: 240,
            cost_per_minute_usd: 0.002,
        },
    ],
    by_outcome: [],
    top_documents: [
        { object_id: 'obj-1', name: 'invoice.pdf', run_count: 2, cost_usd: 0.015 },
        { object_id: 'obj-2', run_count: 1, cost_usd: 0.005 },
    ],
};

describe('content intake-cost-summary CLI', () => {
    it('prints the totals, the content types and the most expensive documents', async () => {
        mocks.getIntakeCostSummary.mockResolvedValue(SUMMARY);
        await command('intake-cost-summary');
        expect(mocks.getIntakeCostSummary).toHaveBeenCalledWith({});
        const output = vi
            .mocked(console.log)
            .mock.calls.map((call) => String(call[0]))
            .join('\n');
        expect(output).toContain('$0.0200 over 3 intake run(s) on 2 document(s), 9 priced call(s)');
        expect(output).toContain('Per page: $0.002000 on average, median $0.001500, p95 $0.004000');
        expect(output).toContain('video: 1 document(s), $0.008000 each, $0.002000 per minute');
        expect(output).toContain('Invoice');
        expect(output).toContain('obj-1  invoice.pdf');
        expect(output).toContain('obj-2  (no access)');
    });

    it('forwards the window, resolution and content type, and prints raw JSON on request', async () => {
        mocks.getIntakeCostSummary.mockResolvedValue(SUMMARY);
        await command(
            'intake-cost-summary',
            '--from',
            '2026-10-01',
            '--to',
            '2026-11-01',
            '--resolution',
            'week',
            '--content-type',
            'type-a',
            '--json',
        );
        expect(mocks.getIntakeCostSummary).toHaveBeenCalledWith({
            from: '2026-10-01',
            to: '2026-11-01',
            resolution: 'week',
            content_type_id: 'type-a',
        });
        expect(JSON.parse(String(vi.mocked(console.log).mock.calls[0][0]))).toEqual(SUMMARY);
    });

    it('rejects an unknown resolution before calling the API', async () => {
        await expect(command('intake-cost-summary', '--resolution', 'minute')).rejects.toThrow('Invalid resolution');
        expect(mocks.getIntakeCostSummary).not.toHaveBeenCalled();
    });
});

describe('content query CLI', () => {
    it('prints hits, aggregations, and total in non-JSON mode without forwarding all_revisions by default', async () => {
        mocks.queryExecute.mockResolvedValue({
            type: 'dsl',
            total: 42,
            hits: [{ id: 'doc-1', score: 1, source: { name: 'Report' } }],
            aggregations: { by_status: { buckets: [{ key: 'completed', doc_count: 42 }] } },
        });
        await command('query', '--dsl', '{"query":{"match_all":{}},"size":1}');
        expect(mocks.queryExecute).toHaveBeenCalledWith({
            dsl: { query: { match_all: {} }, size: 1 },
        });
        const output = vi
            .mocked(console.log)
            .mock.calls.map((call) => String(call[0]))
            .join('\n');
        expect(output).toContain('"id":"doc-1"');
        expect(output).toContain('Aggregations:');
        expect(output).toContain('"completed"');
        expect(output).toContain('Total: 42');
    });

    it('prints total and aggregations for size: 0 aggregation queries with no hits', async () => {
        mocks.queryExecute.mockResolvedValue({
            type: 'dsl',
            total: 15,
            hits: [],
            aggregations: { by_type: { buckets: [{ key: 'Invoice', doc_count: 15 }] } },
        });
        await command('query', '--dsl', '{"size":0,"aggs":{"by_type":{"terms":{"field":"type.name"}}}}');
        const output = vi
            .mocked(console.log)
            .mock.calls.map((call) => String(call[0]))
            .join('\n');
        expect(output).not.toContain('No hits');
        expect(output).toContain('Aggregations:');
        expect(output).toContain('Total: 15');
    });

    it('forwards all_revisions: true only when --all-revisions is passed', async () => {
        mocks.queryExecute.mockResolvedValue({ type: 'dsl', total: 3, hits: [] });
        await command('query', '--dsl', '{"size":0}', '--all-revisions');
        expect(mocks.queryExecute).toHaveBeenCalledWith({
            dsl: { size: 0 },
            all_revisions: true,
        });
        const output = vi
            .mocked(console.log)
            .mock.calls.map((call) => String(call[0]))
            .join('\n');
        expect(output).toContain('Total: 3');
    });
});
