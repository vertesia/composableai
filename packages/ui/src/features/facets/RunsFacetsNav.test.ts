import { act, renderHook } from '@testing-library/react';
import type { RunSearchQuery } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { i18nInstance } from '../../i18n/index.js';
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
        const facets = {
            interactions: [
                { _id: null, count: 2 },
                { _id: 'interaction-1', count: 3, name: 'Interaction One' },
            ],
            finish_reason: [{ _id: null, count: 4 }],
            environments: [{ _id: 'production', count: 5 }],
        };
        const groups = renderHook(() => useRunsFilterGroups(facets)).result.current;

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

    it('names the filters in the language of the page, also after it changes', async () => {
        const facets = { statuses: [{ _id: 'completed', count: 1 }] };
        const { result } = renderHook(() => useRunsFilterGroups(facets));
        const names = () => result.current.map((group) => group.placeholder);
        const english = ['Run ID', 'Tags', 'Status', 'Date', 'Workflow Run ID', 'Workflow ID'];
        expect(names()).toEqual(english);
        try {
            await act(() => i18nInstance.changeLanguage('de'));
            expect(names()).toEqual(['Run-ID', 'Tags', 'Status', 'Datum', 'Workflow-Ausführungs-ID', 'Workflow-ID']);
        } finally {
            await act(() => i18nInstance.changeLanguage('en'));
        }
    });

    it('names the runs without a finish reason in that language, for the same value', async () => {
        const { result } = renderHook(() => useRunsFilterGroups({ finish_reason: [{ _id: null, count: 4 }] }));
        try {
            await act(() => i18nInstance.changeLanguage('de'));
            const group = result.current.find(({ name }) => name === 'finish_reason');
            expect(group?.options).toEqual([{ label: 'keiner (4)', value: 'none' }]);
        } finally {
            await act(() => i18nInstance.changeLanguage('en'));
        }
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
