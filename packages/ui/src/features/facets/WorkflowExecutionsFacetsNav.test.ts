import { renderHook } from '@testing-library/react';
import type { ListWorkflowRunsPayload } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import type { SearchInterface } from './utils/SearchInterface.js';
import {
    useWorkflowExecutionsFilterGroups,
    useWorkflowExecutionsFilterHandler,
} from './WorkflowExecutionsFacetsNav.js';

function createSearch(): SearchInterface<ListWorkflowRunsPayload> {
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

describe('useWorkflowExecutionsFilterHandler', () => {
    it('uses API payload keys for every filter group', () => {
        const facets = {
            status: [{ _id: 'running', count: 1 }],
            initiated_by: [{ _id: 'user-1', count: 1 }],
        };
        const { result } = renderHook(() => useWorkflowExecutionsFilterGroups(facets));
        expect(result.current.map((group) => group.name)).toEqual([
            'search_term',
            'status',
            'initiated_by',
            'date',
            'has_reported_errors',
        ]);
    });

    it('names the statuses, with their number, and keeps the value for the API', () => {
        const status = [
            { _id: 'TIMED_OUT', count: 2 },
            { _id: 'processing', count: 3 },
            { _id: 'SOMETHING_NEW', count: 1 },
        ];
        const { result } = renderHook(() => useWorkflowExecutionsFilterGroups({ status }));
        const group = result.current.find(({ name }) => name === 'status');
        expect(group?.options).toEqual([
            { label: 'Timed Out (2)', value: 'TIMED_OUT' },
            { label: 'Processing (3)', value: 'processing' },
            { label: 'SOMETHING_NEW (1)', value: 'SOMETHING_NEW' },
        ]);
    });

    it('maps the workflow name or run ID filter directly to search_term', () => {
        const search = createSearch();
        const handleFilters = useWorkflowExecutionsFilterHandler(search);

        handleFilters([
            {
                name: 'search_term',
                type: 'text',
                value: [{ value: 'workflow-or-run-id' }],
            },
        ]);

        expect(search.query).toEqual({ search_term: 'workflow-or-run-id' });
        expect(search.clearFilters).toHaveBeenCalledWith(false);
        expect(search.search).toHaveBeenCalledOnce();
    });

    it('does not copy unknown filter names into the API payload', () => {
        const search = createSearch();
        const handleFilters = useWorkflowExecutionsFilterHandler(search);

        handleFilters([{ name: 'unsupported', type: 'text', value: [{ value: 'value' }] }]);

        expect(search.query).toEqual({});
        expect(search.search).toHaveBeenCalledOnce();
    });

    it('turns the date range into the payload start and end', () => {
        const search = createSearch();
        useWorkflowExecutionsFilterHandler(search)([
            { name: 'date', type: 'date', multiple: true, value: [{ value: '2026-12-01T00:00:00.000Z' }] },
        ]);
        expect(search.query).toEqual({ start: '2026-12-01T00:00:00.000Z', end: '2026-12-01T23:59:59.999Z' });
    });
});
