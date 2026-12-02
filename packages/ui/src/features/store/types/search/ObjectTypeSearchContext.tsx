import type { VertesiaClient, ZenoClient } from '@vertesia/client';
import type { ContentObjectTypeItem, ObjectTypeSearchQuery } from '@vertesia/common';
import { SharedState, useWatchSharedState } from '@vertesia/ui/core';
import { createContext, useContext } from 'react';

interface ObjectTypeSearchResult {
    objects: ContentObjectTypeItem[];
    error?: Error;
    isLoading: boolean;
    hasMore?: boolean;
}

export class ObjectTypeSearch {
    result = new SharedState<ObjectTypeSearchResult>({ objects: [], isLoading: false });

    query: ObjectTypeSearchQuery = {};

    /** Incremented by every request; a response whose id is no longer current belongs to a superseded query. */
    private requestId = 0;

    constructor(
        public client: VertesiaClient | ZenoClient,
        public limit = 100,
    ) {}

    get objects() {
        return this.result.value.objects;
    }

    get error() {
        return this.result.value.error;
    }

    get isRunning() {
        return this.result.value.isLoading;
    }

    get hasMore() {
        return this.result.value.hasMore ?? false;
    }

    getFilterValue(name: string) {
        return (this.query as Record<string, unknown>)[name];
    }

    setFilterValue(name: string, value: unknown) {
        (this.query as Record<string, unknown>)[name] = value;
        void this.search();
    }

    reset(isLoading = false) {
        this.requestId++;
        this.result.value = {
            objects: [],
            isLoading,
            hasMore: true,
        };
    }

    async _search(loadMore = false): Promise<boolean> {
        // A new search supersedes a request in flight; only a next-page load waits for it.
        if (loadMore && this.isRunning) {
            return false;
        }
        const requestId = ++this.requestId;
        const objects = loadMore ? this.objects : [];
        this.result.value = {
            isLoading: true,
            objects,
            hasMore: loadMore ? this.hasMore : true,
        };
        const limit = this.limit;
        try {
            const result = await this.client.types.list({
                limit,
                offset: objects.length,
                query: this.query,
            });
            if (requestId !== this.requestId) {
                return false;
            }
            this.result.value = {
                isLoading: false,
                objects: objects.concat(result),
                hasMore: result.length === limit,
            };
            return true;
        } catch (err: unknown) {
            if (requestId !== this.requestId) {
                return false;
            }
            this.result.value = {
                error: err instanceof Error ? err : new Error(String(err)),
                isLoading: false,
                objects,
                hasMore: false,
            };
            return false;
        }
    }

    search() {
        return this._search(false);
    }

    loadMore() {
        if (this.isRunning || !this.hasMore) {
            return Promise.resolve(false);
        }
        return this._search(true);
    }
}

const ObjectTypeSearchContext = createContext<ObjectTypeSearch | undefined>(undefined);

export function useSearch() {
    // biome-ignore lint/style/noNonNullAssertion: intentionally tolerant — called outside its Provider by shared toolbars/action menus where the context is undefined and callers handle it; throwing here crashes those pages (regressed the object-detail page in PR #6024)
    return useContext(ObjectTypeSearchContext)!;
}

export function useWatchSearchResult() {
    const search = useSearch();
    const result = useWatchSharedState(search.result);
    return { ...result, search };
}

export function useSearchCount() {
    const search = useSearch();
    return search.objects.length;
}

export { ObjectTypeSearchContext };
