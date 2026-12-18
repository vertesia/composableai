import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { RunSearchQuery } from '@vertesia/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { RunsFacetsNav } from './RunsFacetsNav.js';
import type { SearchInterface } from './utils/SearchInterface.js';

function createSearch(): SearchInterface<RunSearchQuery> {
    const search: SearchInterface<RunSearchQuery> = {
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

/** The field, also while the menu is open (a modal menu hides the rest of the page from the accessibility tree). */
function field() {
    return screen.getByRole('textbox', { hidden: true }) as HTMLInputElement;
}

function search(text: string) {
    fireEvent.change(field(), { target: { value: text } });
    fireEvent.keyDown(field(), { key: 'Enter' });
}

describe('RunsFacetsNav search field', () => {
    afterEach(() => {
        cleanup();
        window.history.replaceState(null, '', '/');
    });

    it('searches a run id by default, and the target chosen in its menu, again on a change of target', () => {
        const runs = createSearch();
        renderWithProviders(<RunsFacetsNav facets={{}} search={runs} />);
        expect(field().getAttribute('placeholder')).toBe('Search by run ID');

        search(' 6af775ba7851fad18bb60975 ');
        expect(runs.query).toEqual({ run_ids: ['6af775ba7851fad18bb60975'] });

        fireEvent.keyDown(screen.getByRole('button', { name: /Search settings/ }), { key: 'Enter' });
        fireEvent.click(screen.getByRole('menuitemradio', { name: /^Workflow ID/ }));
        expect(field().getAttribute('placeholder')).toBe('Search by workflow ID');
        expect(runs.query).toEqual({ workflow_ids: ['6af775ba7851fad18bb60975'] });
        expect(new URL(window.location.href).searchParams.get('search_in')).toBe('workflow_ids');
    });

    it('searches the tags, several separated by commas, the runs carrying them all', () => {
        window.history.replaceState(null, '', '/?search_in=tags');
        const runs = createSearch();
        renderWithProviders(<RunsFacetsNav facets={{}} search={runs} />);
        expect(field().getAttribute('placeholder')).toBe('Search by tags');
        search('nightly, eval ,');
        expect(runs.query).toEqual({ tags: ['nightly', 'eval'] });
    });

    it('empties the search with the field', async () => {
        const runs = createSearch();
        renderWithProviders(<RunsFacetsNav facets={{}} search={runs} />);
        search('abc');
        expect(runs.query).toEqual({ run_ids: ['abc'] });
        // Emptying the field clears the search (`ListSearchField`'s onClear).
        fireEvent.change(field(), { target: { value: '' } });
        await waitFor(() => expect(runs.query).toEqual({}));
    });

    it('opens an old link that filtered on a workflow run id in the field, on that target', async () => {
        window.history.replaceState(null, '', '/?filters=workflow_run_ids:019a2b;status:completed');
        const runs = createSearch();
        renderWithProviders(<RunsFacetsNav facets={{}} search={runs} />);
        await waitFor(() => expect(runs.query.workflow_run_ids).toEqual(['019a2b']));
        expect(field().value).toBe('019a2b');
        expect(field().getAttribute('placeholder')).toBe('Search by workflow run ID');
    });
});
