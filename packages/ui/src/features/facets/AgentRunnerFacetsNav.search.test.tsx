import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { AgentRunnerFacetsNav, type AgentRunnerFilterQuery } from './AgentRunnerFacetsNav.js';
import type { SearchInterface } from './utils/SearchInterface.js';

function createSearch(): SearchInterface<AgentRunnerFilterQuery> {
    const search: SearchInterface<AgentRunnerFilterQuery> = {
        query: {},
        isRunning: false,
        getFilterValue: vi.fn(),
        setFilterValue: vi.fn(),
        clearFilters: vi.fn(() => {
            search.query = {};
        }),
        search: vi.fn().mockResolvedValue(true),
        setDefaultKeys: vi.fn(),
    };
    return search;
}

describe('AgentRunnerFacetsNav search field', () => {
    afterEach(() => {
        cleanup();
        window.history.replaceState(null, '', '/');
    });

    it('searches an agent run by its id, and empties the search with the field', async () => {
        const runs = createSearch();
        renderWithProviders(<AgentRunnerFacetsNav facets={{}} search={runs} />);
        const field = screen.getByRole('textbox') as HTMLInputElement;
        expect(field.getAttribute('placeholder')).toBe('Search by agent run ID');
        // One target: no settings menu.
        expect(screen.queryByRole('button', { name: /Search settings/ })).toBeNull();

        fireEvent.change(field, { target: { value: ' 6af775ba7851fad18bb60975 ' } });
        fireEvent.keyDown(field, { key: 'Enter' });
        await waitFor(() => expect(runs.query.id).toBe('6af775ba7851fad18bb60975'));

        fireEvent.change(field, { target: { value: '' } });
        await waitFor(() => expect(runs.query.id).toBeUndefined());
    });

    it('opens the id of the URL filters (an old link) in the field', () => {
        window.history.replaceState(null, '', '/?filters=id:6af775ba7851fad18bb60975;status:running');
        renderWithProviders(<AgentRunnerFacetsNav facets={{}} search={createSearch()} />);
        expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('6af775ba7851fad18bb60975');
    });
});
