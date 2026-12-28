import type { RunSearchQuery } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { useRunsFilterGroups, useRunsFilterHandler } from './RunsFacetsNav.js';
import type { SearchInterface } from './utils/SearchInterface.js';

function createSearch(): SearchInterface<RunSearchQuery> {
    return {
        query: {},
        isRunning: false,
        getFilterValue: vi.fn(),
        setFilterValue: vi.fn(),
        clearFilters: vi.fn(),
        search: vi.fn().mockResolvedValue(true),
        setDefaultKeys: vi.fn(),
    };
}

describe('useRunsFilterGroups', () => {
    it('builds controls from supported facets and keeps query-only filters', () => {
        const groups = useRunsFilterGroups({
            interactions: [
                { _id: null, count: 2 },
                { _id: 'interaction-1', count: 3, name: 'Interaction One' },
            ],
            finish_reason: [{ _id: null, count: 4 }],
            environments: [{ _id: 'production', count: 5 }],
        });

        expect(groups.map((group) => group.name)).toEqual([
            'run_ids',
            'interaction',
            'environment',
            'tags',
            'finish_reason',
            'date',
            'workflow_run_ids',
            'workflow_ids',
        ]);
        expect(groups.find((group) => group.name === 'interaction')?.options).toEqual([
            { label: '(3)', value: 'interaction-1' },
        ]);
        expect(groups.find((group) => group.name === 'finish_reason')?.options).toEqual([
            { label: 'none (4)', value: 'none' },
        ]);
    });

    it('uses the singular API environment key and ignores unsupported names', () => {
        const search = createSearch();

        useRunsFilterHandler(search)([
            { name: 'environment', type: 'text', value: [{ value: 'production' }] },
            { name: 'environments', type: 'text', value: [{ value: 'ignored' }] },
        ]);

        expect(search.query).toEqual({ environment: 'production' });
        expect(search.search).toHaveBeenCalledOnce();
    });

    it('turns the date range into the search start and end; a single day into that whole day', () => {
        const search = createSearch();
        useRunsFilterHandler(search)([
            {
                name: 'date',
                type: 'date',
                multiple: true,
                value: [{ value: '2026-12-01T00:00:00.000Z' }, { value: '2026-12-03T23:59:59.999Z' }],
            },
        ]);
        expect(search.query).toEqual({ start: '2026-12-01T00:00:00.000Z', end: '2026-12-03T23:59:59.999Z' });

        const day = createSearch();
        useRunsFilterHandler(day)([
            { name: 'date', type: 'date', multiple: true, value: [{ value: '2026-12-01T00:00:00.000Z' }] },
        ]);
        expect(day.query).toEqual({ start: '2026-12-01T00:00:00.000Z', end: '2026-12-01T23:59:59.999Z' });
    });
});
