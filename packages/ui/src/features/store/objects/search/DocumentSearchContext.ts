import type { SharedSearchCoverage, ZenoClient } from '@vertesia/client';
import type {
    ComplexSearchPayload,
    ComplexSearchQuery,
    ComputedFacetResponse,
    ComputeObjectFacetPayload,
    ContentObjectItemApiResponse,
    FacetBucket,
    FacetSpec,
    ObjectSearchQuery,
    SortOption,
} from '@vertesia/common';
import { SharedState, useWatchSharedState } from '@vertesia/ui/core';
import type { SearchInterface } from '@vertesia/ui/features';
import { createContext, useContext } from 'react';

interface DocumentSearchResult {
    objects: ContentObjectItemApiResponse[];
    error?: Error;
    isLoading: boolean;
    hasMore?: boolean;
}

/** The query key a facet's filter sets, when it is not the facet's name (the Type filter sets `types`). */
const FACET_FILTER_KEYS: Record<string, string> = { type: 'types' };

/** The query fields that make up a scored (full-text, vector or hybrid) search. */
const SCORED_SEARCH_FIELDS = [
    'full_text',
    'vector',
    'weights',
    'score_aggregation',
    'dynamic_scaling',
    'diversity',
] as const satisfies readonly (keyof ComplexSearchQuery)[];

/**
 * Where a search looks:
 * - `project`: this project only;
 * - `withShared`, `sharedOnly`: this project and the projects sharing with it, or only those, through the
 *   shared content search (results stamped with their project; a search by meaning only covers the
 *   projects with compatible embeddings);
 * - `sharedByProject`: the objects this project explicitly shares (its shared roots; content admins).
 */
export type DocumentSearchScope = 'project' | 'withShared' | 'sharedOnly' | 'sharedByProject';

export class DocumentSearch implements SearchInterface {
    collectionId?: string;
    facets = new SharedState<ComputedFacetResponse>({});
    result = new SharedState<DocumentSearchResult>({ objects: [], isLoading: false });
    initialized = false;

    facetSpecs: FacetSpec[] = [];
    query: ComplexSearchQuery = {};
    /**
     * The order of the results (a field and a direction). Undefined: the server's default, most recently
     * updated first. Ignored while the query ranks by relevance (a text, vector or id search).
     */
    sort?: SortOption[];
    /** See `DocumentSearchScope`. Not for a collection's members, which always stay in this project. */
    scope: DocumentSearchScope = 'project';
    /** In a shared scope, which projects the last search covered (and which missed the meaning search). */
    coverage = new SharedState<SharedSearchCoverage | undefined>(undefined);

    /**
     * Ids the server confirmed deleted, hidden until the index stops returning them.
     *
     * Deletes reach the search index out of band, so a search issued right after one can still
     * return the object. Without this the row reappears and stays until a manual refresh.
     */
    private deletedIds = new Set<string>();

    /** Objects the server has returned so far, before hiding — `loadMore` pages on this, not on the visible count. */
    private loadedCount = 0;

    /**
     * The id or name the search field looked in (`setScoredSearchQuery`), kept when the filters are cleared. An
     * `id` or `name` set by a filter (a list with ID and Name filters) is a filter like the others: clearing the
     * filters drops it.
     */
    private searchField: Pick<ComplexSearchQuery, 'id' | 'name'> = {};

    /** Incremented by every request; a response whose id is no longer current belongs to a superseded query. */
    private requestId = 0;

    constructor(
        public client: ZenoClient,
        public limit = 100,
    ) {}

    withFacets(facets: FacetSpec[]) {
        this.facetSpecs = facets;
        return this;
    }

    get objects() {
        return this.result.value.objects;
    }

    get error() {
        return this.result.value.error;
    }

    get isRunning(): boolean {
        return this.result.value.isLoading;
    }

    get hasMore(): boolean {
        return this.result.value.hasMore || false;
    }

    getFilterValue(name: string) {
        return (this.query as Record<string, unknown>)[name];
    }

    setFilterValue(name: string, value: unknown) {
        (this.query as Record<string, unknown>)[name] = value;
        // search now
        void this.search();
    }

    setDefaultKeys(keys: unknown[]) {
        void keys;
    }

    /** Replace the scored-search mode while preserving unrelated filters. */
    setScoredSearchQuery(query: ComplexSearchQuery) {
        // `id`, `name`: the search field looks in the id or the name instead of the content when set to.
        for (const field of [...SCORED_SEARCH_FIELDS, 'id', 'name'] as const) {
            const value = query[field];
            if (value === undefined) {
                delete this.query[field];
            } else {
                (this.query[field] as typeof value) = value;
            }
        }

        this.searchField = { id: query.id, name: query.name };

        if (query.limit !== undefined) {
            this.limit = query.limit;
            this.query.limit = query.limit;
        }
    }

    clearFilters(autoSearch: boolean = true) {
        // Preserve search-related fields when clearing filters
        const { parent, id, name, limit, all_revisions } = this.query;
        const query: ComplexSearchQuery = { parent };
        for (const field of SCORED_SEARCH_FIELDS) {
            const value = this.query[field];
            if (value !== undefined) (query[field] as typeof value) = value;
        }
        // The id or name the search field looked in stays; one set by a filter goes with the other filters.
        if (id !== undefined && id === this.searchField.id) query.id = id;
        if (name !== undefined && name === this.searchField.name) query.name = name;
        if (limit !== undefined) query.limit = limit;
        if (all_revisions !== undefined) query.all_revisions = all_revisions;
        this.query = query;

        if (autoSearch) {
            void this.search();
        }
    }

    getFacetBuckets(name: string): FacetBucket[] {
        const value = this.facets.value[name];
        return Array.isArray(value) ? value : [];
    }

    resetFacets() {
        this.query = {};
    }

    /**
     * Drop objects the server confirmed deleted, and keep them out of results until the index
     * agrees. Reconciled in `_search`: once a full search stops returning an id, it is really gone
     * and stops being hidden.
     */
    removeDeletedObjects(ids: string[]) {
        if (ids.length === 0) return;
        for (const id of ids) {
            this.deletedIds.add(id);
        }
        const previous = this.result.value;
        const objects = previous.objects.filter((obj) => !this.deletedIds.has(obj.id));
        const removed = previous.objects.length - objects.length;
        this.result.value = { ...previous, objects };

        const facets = this.facets.value;
        if (removed > 0 && typeof facets.total === 'number') {
            this.facets.value = { ...facets, total: Math.max(0, facets.total - removed) };
        }
    }

    /**
     * Shows an object's new values in the rows already loaded (a rename in the preview, say), without
     * searching again: the row keeps its place, and a search later brings what the index holds.
     */
    updateObject(id: string, changes: Partial<ContentObjectItemApiResponse>) {
        const previous = this.result.value;
        if (!previous.objects.some((obj) => obj.id === id)) return;
        this.result.value = {
            ...previous,
            objects: previous.objects.map((obj) => (obj.id === id ? { ...obj, ...changes } : obj)),
        };
    }

    reset(isLoading = false) {
        this.initialized = false;
        this.deletedIds.clear();
        this.loadedCount = 0;
        this.result.value = {
            objects: [],
            isLoading,
            hasMore: true,
        };
    }

    _updateRunningState(value: boolean) {
        const prev = this.result.value;
        this.result.value = {
            objects: prev.objects,
            isLoading: value,
            error: prev.error,
            hasMore: prev.hasMore,
        };
    }

    /** `includeFacets`: all the facets, none, or only the given ones. */
    _searchRequest(
        query: ComplexSearchQuery,
        limit: number,
        offset: number,
        includeFacets: boolean | FacetSpec[] = true,
    ) {
        // Keep this as `satisfies`: the full-object overload depends on preserving the literal
        // `select?: undefined` shape rather than widening to a generic ComplexSearchPayload.
        const rankedByRelevance = !!(query.full_text || query.vector || query.id);
        const payload = {
            limit,
            offset,
            query,
            facets: Array.isArray(includeFacets) ? includeFacets : includeFacets ? this.facetSpecs : undefined,
            sort: rankedByRelevance ? undefined : this.sort,
        } satisfies ComplexSearchPayload;

        if (this.scope === 'sharedByProject' && !this.collectionId) {
            // The objects this project shares, then searched like any others (filters, sort, paging) by their ids.
            this.coverage.value = undefined;
            return this.client.content.managed().then((entries) => {
                const ids = entries.filter((entry) => entry.type === 'object').map((entry) => entry.id);
                return this.client.objects.search({ ...payload, query: { ...query, ids } });
            });
        }
        if ((this.scope === 'withShared' || this.scope === 'sharedOnly') && !this.collectionId) {
            return this.client.content.search(payload, { onlyShared: this.scope === 'sharedOnly' }).then((response) => {
                this.coverage.value = response.coverage;
                return response;
            });
        }
        this.coverage.value = undefined;
        const request = this.collectionId
            ? this.client.collections.searchMembers(this.collectionId, payload)
            : this.client.objects.search(payload);

        return request;
    }

    _facetsRequest() {
        const payload: ComputeObjectFacetPayload = { facets: this.facetSpecs, query: this.query };
        return this.collectionId
            ? this.client.collections.computeFacets(this.collectionId, payload)
            : this.client.objects.computeFacets(payload);
    }

    /**
     * The values of each filtered facet without its own filter (the other filters still apply), so a filter
     * keeps offering all its values once one is picked: picking another is one click, not clear then pick.
     */
    _selfExcludedFacets(): Promise<Record<string, unknown>> {
        const query = this.query as Record<string, unknown>;
        const filtered = this.facetSpecs.filter((spec) => {
            const value = query[FACET_FILTER_KEYS[spec.name] ?? spec.name];
            return value !== undefined && !(Array.isArray(value) && value.length === 0);
        });
        return Promise.all(
            filtered.map((spec) => {
                const { [FACET_FILTER_KEYS[spec.name] ?? spec.name]: _own, ...others } = query;
                return this._searchRequest(others as ComplexSearchQuery, 1, 0, [spec]).then(
                    (res) => [spec.name, res.facets?.[spec.name]] as const,
                    () => [spec.name, undefined] as const,
                );
            }),
        ).then((entries) => Object.fromEntries(entries.filter(([, buckets]) => buckets !== undefined)));
    }

    computeFacets(_query: ObjectSearchQuery) {
        this._facetsRequest()
            .then((facets) => {
                this.facets.value = facets;
            })
            .catch((err: unknown) => {
                const error = err instanceof Error ? err : new Error(String(err));
                this.result.value = { ...this.result.value, error };
            });
    }

    async _search(loadMore = false, noFacets = false, keepRows = false): Promise<boolean> {
        // A new search supersedes a request in flight; only a next-page load waits for it.
        if (this.isRunning && loadMore) {
            return false;
        }
        const requestId = ++this.requestId;
        const previous = this.result.value;
        if (!loadMore) {
            this.initialized = true;
        }
        this.result.value = {
            isLoading: true,
            // A new order keeps the rows on screen until the reordered ones arrive (no placeholder flash,
            // the columns keep their widths).
            objects: loadMore || keepRows ? this.objects : [],
            hasMore: loadMore ? this.result.value.hasMore : true,
        };
        const limit = this.limit;
        const offset = loadMore ? this.loadedCount : 0;
        try {
            const withFacets = !noFacets;
            const [res, ownFacets] = await Promise.all([
                this._searchRequest(this.query, limit, offset, !noFacets),
                withFacets ? this._selfExcludedFacets() : Promise.resolve({}),
            ]);
            if (requestId !== this.requestId) {
                return false;
            }
            // Handle the new format with results and facets
            // A shared search's hits carry their project and score: still content object items.
            const results = (res.results || []) as ContentObjectItemApiResponse[];
            const facets = res.facets || {};

            this.loadedCount = loadMore ? this.loadedCount + results.length : results.length;

            // Only a full search proves an id is gone. A `loadMore` page is a different slice, so an
            // absence there says nothing and must not clear the entry.
            if (!loadMore && this.deletedIds.size > 0) {
                for (const id of [...this.deletedIds]) {
                    if (!results.some((obj) => obj.id === id)) {
                        this.deletedIds.delete(id);
                    }
                }
            }
            const visible = this.deletedIds.size > 0 ? results.filter((obj) => !this.deletedIds.has(obj.id)) : results;

            this.result.value = {
                isLoading: false,
                objects: loadMore ? this.objects.concat(visible) : visible,
                // `results`, not `visible`: paging is the server's page size, not what we show.
                // Vector queries cannot page (see `loadMore`), so they never report more.
                hasMore: !this.query.vector && results.length === limit,
            };

            // Update facets if they were requested and returned
            if (!noFacets && facets && Object.keys(facets).length > 0) {
                this.facets.value = { ...facets, ...ownFacets };
            }

            return true;
        } catch (err: unknown) {
            if (requestId !== this.requestId) {
                return false;
            }
            // index_not_found_exception means the data store has no index yet — treat as empty
            if (typeof err === 'object' && err !== null && 'status' in err && err.status === 404) {
                this.result.value = { isLoading: false, objects: [], hasMore: false };
                return false;
            }
            const error = err instanceof Error ? err : new Error(String(err));
            this.result.value = {
                error,
                isLoading: false,
                objects: previous.objects,
                hasMore: false,
            };
            return false;
        }
    }

    /** Sorts the results again (`sort`), keeping the current rows on screen until the new order arrives. */
    reorder(sort: SortOption[] | undefined) {
        this.sort = sort;
        // Like a new search, it supersedes a request in flight.
        return this._search(false, false, true);
    }

    search(noFacets = false) {
        return this._search(false, noFacets);
    }

    loadMore(noFacets = false) {
        if (this.isRunning || !this.hasMore) return Promise.resolve(false);
        if (this.query.vector) return Promise.resolve(false); //Load more not supported on vector queries
        if (this.objects.length > 0) {
            noFacets = true; //Only reload facets on loadMore if there are no results.
        }
        return this._search(true, noFacets);
    }
}

const DocumentSearchContext = createContext<DocumentSearch | undefined>(undefined);

export function useDocumentSearch() {
    // biome-ignore lint/style/noNonNullAssertion: intentionally tolerant — called outside its Provider by shared toolbars/action menus (e.g. on the object-detail page) where the context is undefined and callers handle it; throwing here crashes those pages (regressed in PR #6024)
    return useContext(DocumentSearchContext)!;
}

export function useWatchDocumentSearchFacets() {
    return useWatchSharedState(useDocumentSearch().facets);
}

export function useWatchDocumentSearchResult() {
    const search = useDocumentSearch();
    const result = useWatchSharedState(search.result);
    return { ...result, search };
}

export function useDocumentSearchCount() {
    const search = useDocumentSearch();
    const result = useWatchSharedState(search.facets);
    return result.total;
}

export { DocumentSearchContext as SearchContext };
