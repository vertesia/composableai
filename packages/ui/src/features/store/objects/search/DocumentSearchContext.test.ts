import type { ZenoClient } from '@vertesia/client';
import type { ContentObjectItemApiResponse } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { DocumentSearch } from './DocumentSearchContext';

function createClient(searchImpl: () => Promise<unknown>): ZenoClient {
    return {
        objects: {
            search: vi.fn(searchImpl),
        },
    } as unknown as ZenoClient;
}

describe('DocumentSearch', () => {
    it('keeps the rows on screen while a new order loads, and sends the order unless ranking by relevance', async () => {
        let resolve: (value: unknown) => void = () => undefined;
        const client = createClient(() => new Promise((r) => (resolve = r)));
        const search = new DocumentSearch(client);
        const rows = [{ id: 'a' }, { id: 'b' }] as unknown as ContentObjectItemApiResponse[];
        search.result.value = { objects: rows, isLoading: false, hasMore: false };

        const done = search.reorder([{ field: 'name.keyword', order: 'asc' }]);
        expect(search.result.value.objects).toBe(rows);
        expect(search.result.value.isLoading).toBe(true);
        const payload = (client.objects.search as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0];
        expect(payload).toMatchObject({ sort: [{ field: 'name.keyword', order: 'asc' }] });
        resolve({ results: [] });
        await done;

        search.query.full_text = 'moineau';
        void search.search();
        const ranked = (client.objects.search as unknown as { mock: { calls: unknown[][] } }).mock.calls[1][0];
        expect((ranked as { sort?: unknown }).sort).toBeUndefined();
    });

    it('offers all the values of a filtered facet, counted under the other filters only', async () => {
        const client = createClient(() => Promise.resolve({}));
        const searchMock = client.objects.search as unknown as {
            mockImplementation: (impl: (payload: { query: Record<string, unknown> }) => Promise<unknown>) => void;
            mock: { calls: { query: Record<string, unknown>; facets?: { name: string }[] }[][] };
        };
        searchMock.mockImplementation(({ query }) =>
            Promise.resolve(
                query.types
                    ? {
                          results: [],
                          facets: { type: [{ _id: 'bird', count: 3 }], status: [{ _id: 'ready', count: 3 }] },
                      }
                    : {
                          results: [],
                          facets: {
                              type: [
                                  { _id: 'bird', count: 3 },
                                  { _id: 'tree', count: 5 },
                              ],
                          },
                      },
            ),
        );
        const search = new DocumentSearch(client).withFacets([
            { name: 'type', field: 'type' },
            { name: 'status', field: 'status' },
        ]);
        search.query = { types: ['bird'], status: ['ready'] };

        await search.search();

        expect(search.facets.value.type).toEqual([
            { _id: 'bird', count: 3 },
            { _id: 'tree', count: 5 },
        ]);
        const typeOnly = searchMock.mock.calls.find(
            ([payload]) => payload.facets?.length === 1 && !payload.query.types,
        );
        expect(typeOnly?.[0]).toMatchObject({ query: { status: ['ready'] }, facets: [{ name: 'type' }] });
    });

    it('keeps the id looked up by the search field when the filters are cleared, but not an ID filter', () => {
        const search = new DocumentSearch(createClient(() => Promise.resolve({ results: [] })));

        search.setScoredSearchQuery({ id: '6af775ba7851fad18bb60975' });
        search.query.status = ['completed'];
        search.clearFilters(false);
        expect(search.query).toEqual({ id: '6af775ba7851fad18bb60975' });

        // A new text search replaces the id lookup.
        search.setScoredSearchQuery({ full_text: 'moineau' });
        search.query.id = 'aaaaaaaaaaaaaaaaaaaaaaaa'; // set by an ID filter
        search.clearFilters(false);
        expect(search.query).toEqual({ full_text: 'moineau' });
    });

    it('keeps the name searched by the search field when the filters are cleared, and drops it for another search', () => {
        const search = new DocumentSearch(createClient(() => Promise.resolve({ results: [] })));

        search.setScoredSearchQuery({ name: 'passer' });
        search.query.status = ['completed'];
        search.clearFilters(false);
        expect(search.query).toEqual({ name: 'passer' });

        search.setScoredSearchQuery({ id: '6af775ba7851fad18bb60975' });
        expect(search.query).toEqual({ id: '6af775ba7851fad18bb60975' });
    });

    it('clears stale vector search when switching to full-text only', () => {
        const search = new DocumentSearch(createClient(() => Promise.resolve({ results: [] })));
        search.query = {
            type: 'stored-type',
            full_text: 'previous search',
            vector: { text: 'previous search' },
            dynamic_scaling: 'on',
            score_aggregation: 'smart',
        };

        search.setScoredSearchQuery({ full_text: 'Hibernix', limit: 10 });

        expect(search.query).toEqual({
            type: 'stored-type',
            full_text: 'Hibernix',
            limit: 10,
        });
        expect(search.limit).toBe(10);
    });

    it('settles loading state and preserves current objects when search fails', async () => {
        const error = new Error('search failed');
        const currentObject = { id: 'object-1', name: 'Existing object' } as ContentObjectItemApiResponse;
        const search = new DocumentSearch(createClient(() => Promise.reject(error)));
        search.result.value = {
            objects: [currentObject],
            isLoading: false,
            hasMore: true,
        };

        await expect(search.search()).resolves.toBe(false);

        expect(search.initialized).toBe(true);
        expect(search.result.value).toMatchObject({
            error,
            isLoading: false,
            objects: [currentObject],
            hasMore: false,
        });
    });

    it('keeps deleted objects out of a refetch the index has not caught up with yet', async () => {
        // The index applies deletes out of band, so it still returns the deleted object here.
        const stale = [
            { id: 'gone', name: 'Deleted object' },
            { id: 'kept', name: 'Surviving object' },
        ] as ContentObjectItemApiResponse[];
        const search = new DocumentSearch(createClient(() => Promise.resolve({ results: stale })));
        search.result.value = { objects: stale, isLoading: false, hasMore: false };
        search.facets.value = { total: 2 };

        search.removeDeletedObjects(['gone']);

        // Gone from the list and the count straight away, without waiting for a refetch.
        expect(search.objects.map((obj) => obj.id)).toEqual(['kept']);
        expect(search.facets.value.total).toBe(1);

        // The refetch still returns it, and it must not come back.
        await expect(search.search()).resolves.toBe(true);
        expect(search.objects.map((obj) => obj.id)).toEqual(['kept']);
    });

    it('stops hiding a deleted object once the index no longer returns it', async () => {
        const remaining = [{ id: 'kept', name: 'Surviving object' }] as ContentObjectItemApiResponse[];
        const search = new DocumentSearch(createClient(() => Promise.resolve({ results: remaining })));
        search.removeDeletedObjects(['gone']);

        // The index has caught up: 'gone' is absent, so the entry is reconciled away.
        await expect(search.search()).resolves.toBe(true);
        expect(search.objects.map((obj) => obj.id)).toEqual(['kept']);
    });

    it('keeps hiding an object the index never stops returning', async () => {
        // Documents the current limitation deliberately: if the delete never reaches the index, the
        // row stays hidden for the life of this DocumentSearch instance. A reload builds a new one,
        // so it is not hidden permanently. Bounding this is a follow-up.
        const stuck = [{ id: 'gone', name: 'Delete never reached the index' }] as ContentObjectItemApiResponse[];
        const search = new DocumentSearch(createClient(() => Promise.resolve({ results: stuck })));
        search.removeDeletedObjects(['gone']);

        await search.search();
        await search.search();

        expect(search.objects).toEqual([]);
    });

    it('handles a missing index as an empty initialized search', async () => {
        const error = Object.assign(new Error('index missing'), { status: 404 });
        const search = new DocumentSearch(createClient(() => Promise.reject(error)));

        await expect(search.search()).resolves.toBe(false);

        expect(search.initialized).toBe(true);
        expect(search.result.value).toEqual({
            isLoading: false,
            objects: [],
            hasMore: false,
        });
    });

    it('shows the new values of an object in its row, leaving the others and the order as they are', () => {
        const search = new DocumentSearch(createClient(() => Promise.resolve({})));
        const rows = [
            { id: 'a', properties: { title: 'A' } },
            { id: 'b', properties: { title: 'B' } },
        ] as unknown as ContentObjectItemApiResponse[];
        search.result.value = { objects: rows, isLoading: false, hasMore: false };

        search.updateObject('b', { properties: { title: 'Renamed' } });

        expect(search.result.value.objects.map((row) => row.properties?.title)).toEqual(['A', 'Renamed']);
        expect(search.result.value.objects[0]).toBe(rows[0]);

        // An object the list has not loaded: nothing to update.
        const before = search.result.value;
        search.updateObject('c', { properties: { title: 'C' } });
        expect(search.result.value).toBe(before);
    });

    it('runs a new search while a page is loading and drops the stale page', async () => {
        const page = (ids: string[]) => ({ results: ids.map((id) => ({ id }) as ContentObjectItemApiResponse) });
        let resolvePage2!: (value: unknown) => void;
        let call = 0;
        const search = new DocumentSearch(
            createClient(() => {
                call++;
                if (call === 1) return Promise.resolve(page(['a', 'b']));
                if (call === 2) {
                    return new Promise((resolve) => {
                        resolvePage2 = resolve;
                    });
                }
                return Promise.resolve(page(['filtered']));
            }),
            2,
        );

        await search.search(true);
        const loadMore = search.loadMore(true);
        await expect(search.search(true)).resolves.toBe(true);
        resolvePage2(page(['c', 'd']));

        await expect(loadMore).resolves.toBe(false);
        expect(search.objects.map((o) => o.id)).toEqual(['filtered']);
        expect(search.result.value).toMatchObject({ isLoading: false, hasMore: false });
    });
});
