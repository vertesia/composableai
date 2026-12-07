import type { VertesiaClient } from '@vertesia/client';
import type { ContentObjectTypeItem } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { ObjectTypeSearch } from './ObjectTypeSearchContext';

function types(...ids: string[]) {
    return ids.map((id) => ({ id, name: id }) as ContentObjectTypeItem);
}

function createSearch(list: (payload: { offset?: number }) => Promise<ContentObjectTypeItem[]>, limit = 2) {
    const fn = vi.fn(list);
    const client = { types: { list: fn } } as unknown as VertesiaClient;
    return { search: new ObjectTypeSearch(client, limit), list: fn };
}

describe('ObjectTypeSearch', () => {
    it('stops paging after a short page', async () => {
        const { search, list } = createSearch(({ offset }) =>
            Promise.resolve(offset === 0 ? types('a', 'b') : types('c')),
        );

        await search.search();
        expect(search.hasMore).toBe(true);
        await search.loadMore();

        expect(list.mock.calls[1][0].offset).toBe(2);
        expect(search.objects.map((t) => t.id)).toEqual(['a', 'b', 'c']);
        expect(search.hasMore).toBe(false);
        await expect(search.loadMore()).resolves.toBe(false);
        expect(list).toHaveBeenCalledTimes(2);
    });

    it('lets a new search replace one in flight', async () => {
        let resolveFirst!: (value: ContentObjectTypeItem[]) => void;
        let call = 0;
        const { search } = createSearch(() => {
            call++;
            if (call === 1) {
                return new Promise((resolve) => {
                    resolveFirst = resolve;
                });
            }
            return Promise.resolve(types('invoice'));
        });

        const first = search.search();
        search.query.name = 'invoice';
        await expect(search.search()).resolves.toBe(true);
        resolveFirst(types('stale'));

        await expect(first).resolves.toBe(false);
        expect(search.objects.map((t) => t.id)).toEqual(['invoice']);
    });

    it('settles a failed search without throwing', async () => {
        const { search } = createSearch(() => Promise.reject(new Error('boom')));

        await expect(search.search()).resolves.toBe(false);

        expect(search.error?.message).toBe('boom');
        expect(search.isRunning).toBe(false);
        expect(search.hasMore).toBe(false);
    });
});
