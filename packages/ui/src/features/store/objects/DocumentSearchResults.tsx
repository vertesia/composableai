import type { ColumnLayout, ComplexSearchQuery, ContentObject, ContentObjectItem } from '@vertesia/common';
import {
    type Filter as BaseFilter,
    Button,
    Divider,
    ErrorBox,
    FilterBar,
    FilterBtn,
    FilterClear,
    FilterProvider,
    SidePanel,
    Spinner,
    useIntersectionObserver,
    useToast,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useNavigate } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
import clsx from 'clsx';
import { Download, ExternalLink, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDocumentFilterGroups, useDocumentFilterHandler } from '../../facets/DocumentsFacetsNav';
import type { TypeRegistry } from '../types/TypeRegistry.js';
import { useTypeRegistry } from '../types/TypeRegistryProvider.js';
import { ContentDispositionButton } from './components/ContentDispositionButton';
import { ContentOverview } from './components/ContentOverview';
import { MatchedLocationsBadges } from './components/MatchedLocationsBadges';
import { getContentObjectDownloadName, useDownloadFile } from './components/useDownloadFile';
import { VectorSearchWidget } from './components/VectorSearchWidget';
import { DocumentQuickFilterProvider } from './DocumentQuickFilter';
import { DocumentTable } from './DocumentTable';
import type { ExtendedColumnLayout } from './layout/DocumentTableColumn';
import {
    useDocumentSearch,
    useWatchDocumentSearchFacets,
    useWatchDocumentSearchResult,
} from './search/DocumentSearchContext';
import { useDocumentUploadHandler } from './upload/useUploadHandler';

const defaultLayout: ColumnLayout[] = [
    { name: 'ID', field: 'id', type: 'objectId?slice=-7' },
    { name: 'Name', field: '.', type: 'objectName' },
    { name: 'Type', field: 'type.name', type: 'string' },
    { name: 'Status', field: 'status', type: 'string' },
    { name: 'Updated At', field: 'updated_at', type: 'date' },
];

function getTableLayout(registry: TypeRegistry, type: string | undefined): ColumnLayout[] {
    const layout = type ? registry.getTypeLayout(type) : defaultLayout;
    const result = layout ?? defaultLayout;
    return result;
}

interface DocumentSearchResultsWithDropZoneProps {
    layout?: ColumnLayout[];
    /**
     * Callback to be called after upload is done
     * @param objectIds the created object ids
     * @returns
     */
    onUploadDone?: (objectIds: string[]) => Promise<void>;
    /** Extra actions rendered in the results toolbar (e.g. selection actions). */
    toolbarActions?: React.ReactNode;
}
export function DocumentSearchResultsWithDropZone({
    onUploadDone = async () => {},
    layout,
    toolbarActions,
}: DocumentSearchResultsWithDropZoneProps) {
    const search = useDocumentSearch();
    const toast = useToast();
    const { t } = useUITranslation();

    // Create a wrapper around the onUploadDone callback that also refreshes the search
    const handleUploadDone = useCallback(
        async (objectIds: string[]) => {
            // First, call the original callback
            await onUploadDone(objectIds);

            // Use a timeout to let the backend catch up, then refresh the search results
            setTimeout(() => {
                console.log('Delayed refresh after upload to ensure backend consistency');
                void search
                    .search()
                    .then((refreshed) => {
                        if (!refreshed) {
                            return;
                        }
                        // Notify the user that the list has been refreshed
                        toast({
                            title: t('store.documentListRefreshed'),
                            description: t('store.documentListRefreshedDesc'),
                            status: 'info',
                            duration: 3000,
                        });
                    })
                    .catch((err) => {
                        console.error('Failed to refresh search results:', err);
                    });
            }, 1000); // 1-second delay for backend processing
        },
        [onUploadDone, search, t, toast],
    );

    // Use the enhanced standard upload handler with smart processing
    const uploadHandler = useDocumentUploadHandler(handleUploadDone);

    // Wrap the uploadHandler to ensure the collectionId is passed
    const wrappedUploadHandler = useCallback(
        (files: File[], type: string | null) => {
            // Get the collection ID from the search context
            const collectionId = search.collectionId;
            return uploadHandler(files, type, collectionId);
        },
        [search, uploadHandler],
    );

    return <DocumentSearchResults layout={layout} onUpload={wrappedUploadHandler} toolbarActions={toolbarActions} />;
}

interface DocumentSearchResultsProps {
    layout?: ColumnLayout[];
    allowFilter?: boolean;
    allowSearch?: boolean;
    onUpload?: (files: File[], type: string | null, collectionId?: string) => Promise<unknown>; // if defined, accept drag drop to upload
    /** Extra actions rendered in the results toolbar (e.g. selection actions). */
    toolbarActions?: React.ReactNode;
}
export function DocumentSearchResults({
    layout,
    onUpload,
    allowFilter = true,
    allowSearch = true,
    toolbarActions,
}: DocumentSearchResultsProps) {
    // Get the search context to access collectionId
    const { t } = useUITranslation();
    const searchContext = useDocumentSearch();
    const [isReady, setIsReady] = useState(false);
    const [selectedObject, setSelectedObject] = useState<ContentObjectItem | null>(null);
    const { registry: typeRegistry } = useTypeRegistry();
    const { search, isLoading, error, objects, hasMore } = useWatchDocumentSearchResult();
    const [actualLayout, setActualLayout] = useState<ColumnLayout[]>(
        typeRegistry ? layout || getTableLayout(typeRegistry, search.query.type) : defaultLayout,
    );

    useEffect(() => {
        if (layout) {
            setActualLayout(layout);
        }
    }, [layout]);

    //TODO _setRefreshTrigger state not used
    const [refreshTrigger, _setRefreshTrigger] = useState(0);
    const [isGridView, setIsGridView] = useState(
        localStorage.getItem(ContentDispositionButton.LAST_DISPLAYED_VIEW) === 'grid',
    );
    const [filters, setFilters] = useState<BaseFilter[]>([]);

    const loadMoreRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);

    const settleSearch = useCallback((promise: Promise<unknown>, errorMessage: string) => {
        setIsReady(false);
        void promise
            .catch((err: unknown) => {
                console.error(errorMessage, err);
            })
            .finally(() => {
                setIsReady(true);
            });
    }, []);

    // Trigger initial search when component mounts
    useEffect(() => {
        let cancelled = false;
        if (search.initialized) {
            setIsReady(true);
            return () => {
                cancelled = true;
            };
        }

        setIsReady(false);
        void search
            .search()
            .catch((err: unknown) => {
                if (!cancelled) {
                    console.error('Initial search failed:', err);
                }
            })
            .finally(() => {
                if (!cancelled) {
                    setIsReady(true);
                }
            });

        return () => {
            cancelled = true;
        };
    }, [search]);

    // The sentinel renders only while `hasMore`, and the observer reports only transitions, so it is
    // re-attached whenever a load settles: a sentinel still in view after a short page fires again.
    useIntersectionObserver(
        loadMoreRef,
        () => {
            if (isReady && hasMore && !isLoading && !error) {
                setIsReady(false);
                void search
                    .loadMore()
                    .catch((err: unknown) => {
                        console.error('Failed to load more search results:', err);
                    })
                    .finally(() => {
                        setIsReady(true);
                    });
            }
        },
        { threshold: 0.1, deps: [isReady, hasMore, isLoading, error] },
    );

    // Handler for vector search widget
    const handleVectorSearch = (query?: ComplexSearchQuery) => {
        if (query?.vector) {
            search.setScoredSearchQuery(query);
            if (!actualLayout.some((c) => c.name === 'Search Score')) {
                const layout = [
                    ...actualLayout,
                    {
                        name: 'Search Score',
                        field: 'score',
                        render: (item) => (typeof item.score === 'number' ? item.score.toFixed(4) : '0.0000'),
                    } satisfies ExtendedColumnLayout,
                ];
                setActualLayout(layout);
            }
            settleSearch(search.search(), 'Vector search failed:');
        } else if (query?.full_text) {
            search.setScoredSearchQuery(query);
            settleSearch(search.search(), 'Text search failed:');
        } else if (query === undefined) {
            // Only clear search if this is a user-initiated clear (not initialization)
            // The VectorSearchWidget calls onChange(undefined) during initialization
            if (isReady) {
                delete search.query.vector;
                delete search.query.full_text;
                if (actualLayout.some((c) => c.name === 'Search Score')) {
                    setActualLayout(actualLayout.filter((c) => c.name !== 'Search Score'));
                }
                settleSearch(search.search(), 'Search reset failed:');
            }
        }
    };

    const facets = useWatchDocumentSearchFacets();
    const facetSearch = useDocumentSearch();

    const handleRefetch = () => {
        settleSearch(search.search(), 'Search refresh failed:');
    };

    // Use DocumentsFacetsNav hooks for cleaner organization
    const filterGroups = useDocumentFilterGroups(facets);
    const handleFilterLogic = useDocumentFilterHandler(facetSearch);

    const handleFilterChange: React.Dispatch<React.SetStateAction<BaseFilter[]>> = (value) => {
        const newFilters = typeof value === 'function' ? value(filters) : value;
        setFilters(newFilters);
        handleFilterLogic(newFilters);
    };

    // Per-row quick filters from the table cells: merge into the same filter list (so a chip shows in
    // the bar) and re-run the search via handleFilterChange.
    const addQuickFilter = (name: string, value: string | string[]) => {
        const group = filterGroups.find((g) => g.name === name);
        const base = { name, type: group?.type, placeholder: group?.placeholder, multiple: group?.multiple };
        handleFilterChange((prev) => {
            const others = prev.filter((f) => f.name !== name);
            if (group?.type === 'stringList' || Array.isArray(value)) {
                const incoming = Array.isArray(value) ? value : [value];
                const current = (prev.find((f) => f.name === name)?.value as string[] | undefined) ?? [];
                return [...others, { ...base, value: Array.from(new Set([...current, ...incoming])) }];
            }
            return [...others, { ...base, value: [{ value, label: value }] }];
        });
    };

    const url = new URL(window.location.href);
    const filtersParam = url.searchParams.get('filters');

    if (filtersParam) {
        try {
            const filterPairs = filtersParam.split(';');
            const validFilterPairs = filterPairs.filter((pair) => {
                const [encodedName] = pair.split(':');
                const name = decodeURIComponent(encodedName);
                return name !== 'start' && name !== 'end';
            });

            if (validFilterPairs.length !== filterPairs.length) {
                const newFiltersParam = validFilterPairs.length > 0 ? validFilterPairs.join(';') : '';
                if (newFiltersParam) {
                    url.searchParams.set('filters', newFiltersParam);
                } else {
                    url.searchParams.delete('filters');
                }
                window.history.replaceState(window.history.state || {}, '', url.toString());
            }
        } catch (error) {
            console.error('Failed to clean start/end filters from URL:', error);
        }
    }

    const navigate = useNavigate();
    const onRowClick = (object: ContentObjectItem) => {
        navigate(`/objects/${object.id}`);
    };

    const previewObject = (objectId: string) => {
        const obj = objects.find((o) => o.id === objectId) || null;
        setSelectedObject(obj);
    };

    return (
        <div className="flex flex-col gap-y-2 flex-1 min-h-0 ">
            <OverviewDrawer object={selectedObject} onClose={() => setSelectedObject(null)} />
            <Toolsbar
                isLoading={isLoading}
                refreshTrigger={refreshTrigger}
                allowFilter={allowFilter}
                allowSearch={allowSearch}
                filterGroups={filterGroups}
                filters={filters}
                handleFilterChange={handleFilterChange}
                handleVectorSearch={handleVectorSearch}
                handleRefetch={handleRefetch}
                setIsGridView={setIsGridView}
                toolbarActions={toolbarActions}
            />
            <div
                className={clsx(
                    'flex flex-col w-full flex-1 min-h-0 mb-2',
                    !(error && !isLoading) && 'border rounded-md',
                )}
            >
                <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto">
                    {error && !isLoading ? (
                        <ErrorBox title={t('store.searchFailed')}>{error.message}</ErrorBox>
                    ) : (
                        <>
                            <DocumentQuickFilterProvider onFilter={addQuickFilter}>
                                <DocumentTable
                                    objects={objects}
                                    isLoading={!objects.length && isLoading}
                                    layout={actualLayout}
                                    onRowClick={onRowClick}
                                    previewObject={previewObject}
                                    selectedObject={selectedObject}
                                    onUpload={onUpload}
                                    isGridView={isGridView}
                                    collectionId={searchContext.collectionId}
                                />
                            </DocumentQuickFilterProvider>
                            {hasMore ? (
                                <div ref={loadMoreRef} className="w-full flex justify-center">
                                    <Spinner size="xl" />
                                </div>
                            ) : (
                                <div className="text-muted text-center text-sm py-1">
                                    {`All ${objects.length} objects loaded.`}
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

interface ToolsbarProps {
    isLoading: boolean;
    refreshTrigger: number;
    allowFilter: boolean;
    allowSearch: boolean;
    filterGroups: ReturnType<typeof useDocumentFilterGroups>;
    filters: BaseFilter[];
    handleFilterChange: React.Dispatch<React.SetStateAction<BaseFilter[]>>;
    handleVectorSearch: (query?: ComplexSearchQuery) => void;
    handleRefetch: () => void;
    setIsGridView: React.Dispatch<React.SetStateAction<boolean>>;
    toolbarActions?: React.ReactNode;
}
function Toolsbar(props: ToolsbarProps) {
    const { t } = useUITranslation();
    const {
        isLoading,
        refreshTrigger,
        allowFilter,
        allowSearch,
        filterGroups,
        filters,
        handleFilterChange,
        handleVectorSearch,
        handleRefetch,
        setIsGridView,
        toolbarActions,
    } = props;

    return (
        <div className="sticky top-0 z-10 bg-background py-2 flex justify-between items-center">
            {allowFilter ? (
                <FilterProvider filterGroups={filterGroups} filters={filters} setFilters={handleFilterChange}>
                    <div>
                        <div className="flex flex-row gap-4 items-center justify-between w-full">
                            <div className="flex gap-2 items-center w-2/3">
                                {allowSearch && (
                                    <VectorSearchWidget
                                        onChange={handleVectorSearch}
                                        isLoading={isLoading}
                                        refresh={refreshTrigger}
                                        className="w-full"
                                    />
                                )}
                                <FilterBtn />
                            </div>
                        </div>
                        <div className="flex gap-2 items-center pt-2">
                            <FilterBar />
                            <FilterClear />
                        </div>
                    </div>
                </FilterProvider>
            ) : (
                <div className="flex flex-row gap-4 items-center justify-between w-full">
                    <div className="flex gap-2 items-center w-2/3">
                        {allowSearch && (
                            <VectorSearchWidget
                                onChange={handleVectorSearch}
                                isLoading={isLoading}
                                refresh={refreshTrigger}
                            />
                        )}
                    </div>
                </div>
            )}
            <div className="flex gap-1 items-center">
                {toolbarActions}
                <Button variant="outline" onClick={handleRefetch} title={t('store.refresh')}>
                    <RefreshCw size={16} />
                </Button>
                <ContentDispositionButton onUpdate={setIsGridView} />
            </div>
        </div>
    );
}

interface OverviewDrawerProps {
    object: ContentObjectItem | null;
    onClose: () => void;
}
function OverviewDrawer({ object, onClose }: OverviewDrawerProps) {
    const { store } = useUserSession();
    const toast = useToast();
    const navigate = useNavigate();
    const { downloadFromContentSource } = useDownloadFile({ client: store, toast });
    const [focusedSelection, setFocusedSelection] = useState<
        { objectId: string; location: NonNullable<ContentObjectItem['matched_locations']>[number] } | undefined
    >(undefined);
    const focusedLocation = object && focusedSelection?.objectId === object.id ? focusedSelection.location : undefined;

    const contentSource = object?.content?.source;
    const title = typeof object?.properties?.title === 'string' ? object.properties.title : object?.name;
    return object ? (
        <SidePanel title={title} isOpen={true} onClose={onClose}>
            <div className="flex items-center gap-x-2">
                <Button variant="ghost" size="sm" title="Open Object" onClick={() => navigate(`/objects/${object.id}`)}>
                    <ExternalLink className="size-4" />
                </Button>
                {contentSource && (
                    <Button
                        variant="ghost"
                        size="sm"
                        title="Download"
                        onClick={() => downloadFromContentSource(contentSource, getContentObjectDownloadName(object))}
                    >
                        <Download className="size-4" />
                    </Button>
                )}
            </div>
            <Divider className="my-2" />
            {object.matched_locations && object.matched_locations.length > 0 && (
                <div className="pb-2">
                    <MatchedLocationsBadges
                        locations={object.matched_locations}
                        maxVisible={5}
                        onSelectLocation={(loc) => setFocusedSelection({ objectId: object.id, location: { ...loc } })}
                    />
                </div>
            )}
            <div className="pt-2">
                <ContentOverview
                    key={object.id}
                    object={object as ContentObject}
                    loadText
                    focusedLocation={focusedLocation}
                />
            </div>
        </SidePanel>
    ) : null;
}
