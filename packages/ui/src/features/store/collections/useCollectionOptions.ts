import type { CollectionItem } from '@vertesia/common';
import { useDebounce, useFetch } from '@vertesia/ui/core';
import { useUserSession } from '@vertesia/ui/session';
import { useCallback, useMemo, useState } from 'react';

interface CollectionOptionsOptions {
    /** Offer dynamic collections too (their members come from a query: nothing can be added to them). */
    allowDynamic?: boolean;
    /** Collection ids left out. */
    filterOut?: string[];
}

/**
 * The project's collections to pick from, for a search typed in a list (`SelectCollection`, `CollectionPicker`). All
 * of them are loaded and filtered by name here; past 1000, the search goes to the server instead (debounced).
 */
export function useCollectionOptions({ allowDynamic = true, filterOut }: CollectionOptionsOptions = {}) {
    const { client } = useUserSession();
    const [searchQuery, setSearchQuery] = useState('');
    const [isSearching, setIsSearching] = useState(false);
    const [useServerSearch, setUseServerSearch] = useState(false);
    const debouncedSearchQuery = useDebounce(searchQuery, 300);

    const searchCollections = useCallback(
        async (query: string) => {
            setIsSearching(true);
            const trimmedQuery = query.trim();
            try {
                const collections = await client.store.collections.search({
                    dynamic: allowDynamic ? undefined : false,
                    name: useServerSearch ? trimmedQuery || undefined : undefined,
                });
                // At the maximum (1000), the list is incomplete: search on the server from now on.
                if (!useServerSearch && collections.length >= 1000) {
                    setUseServerSearch(true);
                }
                if (filterOut && filterOut.length > 0) {
                    return collections.filter((col) => !filterOut.includes(col.id));
                }
                return collections;
            } finally {
                setIsSearching(false);
            }
        },
        [client, allowDynamic, filterOut, useServerSearch],
    );

    const { data: collections, error } = useFetch(
        () => searchCollections(useServerSearch ? debouncedSearchQuery : ''),
        [useServerSearch ? debouncedSearchQuery : '', searchCollections],
    );

    const hasSearchQuery = searchQuery.trim().length > 0;

    /** The collections matching the search (filtered here unless the server did). */
    const filteredCollections = useMemo((): CollectionItem[] => {
        if (!collections) return [];
        if (useServerSearch || !hasSearchQuery) return collections;
        const queryLower = searchQuery.toLowerCase();
        return collections.filter((col) => col.name.toLowerCase().includes(queryLower));
    }, [collections, useServerSearch, hasSearchQuery, searchQuery]);

    return {
        collections,
        filteredCollections,
        error,
        isSearching,
        searchQuery,
        setSearchQuery,
        hasSearchQuery,
    };
}
