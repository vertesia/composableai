import type { ColumnLayout, ComplexSearchQuery, ContentObject, ContentObjectItem } from '@vertesia/common';
import {
    type Filter as BaseFilter,
    Button,
    Divider,
    ErrorBox,
    FilterBar,
    FilterBtn,
    FilterClear,
    FilterDateButton,
    FilterGroupButton,
    FilterProvider,
    FilterTextButton,
    SidePanel,
    useToast,
    useWatchSharedState,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import {
    ListBody,
    ListLayout,
    ListLoadMore,
    ListRefreshButton,
    ListToolbar,
    previewNeighbors,
    usePreviewArrowKeys,
} from '@vertesia/ui/layout';
import { useNavigate } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
import { Download, ExternalLink } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDocumentFilterGroups, useDocumentFilterHandler } from '../../facets/DocumentsFacetsNav';
import type { TypeRegistry } from '../types/TypeRegistry.js';
import { useTypeRegistry } from '../types/TypeRegistryProvider.js';
import { ContentDispositionButton } from './components/ContentDispositionButton';
import { ContentOverview } from './components/ContentOverview';
import { MatchedLocationsBadges } from './components/MatchedLocationsBadges';
import { SearchScopeSelect } from './components/SearchScopeSelect';
import { getContentObjectDownloadName, useDownloadFile } from './components/useDownloadFile';
import { VectorSearchWidget } from './components/VectorSearchWidget';
import { useOptionalDocumentSelection } from './DocumentSelectionProvider';
import { DocumentTable } from './DocumentTable';
import { defaultObjectsLayout } from './layout/defaultLayouts';
import type { DocumentSort } from './layout/documentLayout';
import { useShownObjects } from './ObjectCompanionContext';
import { ObjectOriginContext } from './ObjectOriginContext';
import { useObjectPreview } from './ObjectPreviewContext';
import {
    type DocumentSearchScope,
    useDocumentSearch,
    useWatchDocumentSearchFacets,
    useWatchDocumentSearchResult,
} from './search/DocumentSearchContext';
import { emptyListState } from './search/emptyListState';
import { useDocumentUploadHandler } from './upload/useUploadHandler';

function getTableLayout(registry: TypeRegistry, type: string | undefined): ColumnLayout[] {
    const layout = type ? registry.getTypeLayout(type) : defaultObjectsLayout;
    const result = layout ?? defaultObjectsLayout;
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
    /**
     * Shown floating at the bottom of the list, centred on it (the `SelectionBar` of a selectable list).
     * The list leaves room under its last row while it shows.
     */
    selectionBar?: React.ReactNode;
    /**
     * The scopes offered in a field next to the search (see `DocumentSearchScope`), in order, the first one
     * the default. None by default: most lists stay in their project.
     */
    scopes?: DocumentSearchScope[];
}
export function DocumentSearchResultsWithDropZone({
    onUploadDone = async () => {},
    layout,
    toolbarActions,
    selectionBar,
    scopes,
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

    return (
        <DocumentSearchResults
            layout={layout}
            onUpload={wrappedUploadHandler}
            toolbarActions={toolbarActions}
            selectionBar={selectionBar}
            scopes={scopes}
        />
    );
}

interface DocumentSearchResultsProps {
    layout?: ColumnLayout[];
    allowFilter?: boolean;
    allowSearch?: boolean;
    onUpload?: (files: File[], type: string | null, collectionId?: string) => Promise<unknown>; // if defined, accept drag drop to upload
    /** Extra actions rendered in the results toolbar (e.g. selection actions). */
    toolbarActions?: React.ReactNode;
    /**
     * Shown floating at the bottom of the list, centred on it (the `SelectionBar` of a selectable list).
     * The list leaves room under its last row while it shows.
     */
    selectionBar?: React.ReactNode;
    /**
     * The scopes offered in a field next to the search (see `DocumentSearchScope`), in order, the first one
     * the default. None by default: most lists stay in their project.
     */
    scopes?: DocumentSearchScope[];
    /**
     * What the host application shows in place of the file of an object, for readers who may see the objects of the list
     * and not have their files: see `ContentOverview`. Only for the overlay of the list, without a page that provides
     * an object preview.
     */
    renderFile?: (object: ContentObjectItem, page?: number) => React.ReactNode;
}
export function DocumentSearchResults({
    layout,
    onUpload,
    allowFilter = true,
    allowSearch = true,
    toolbarActions,
    selectionBar,
    scopes,
    renderFile,
}: DocumentSearchResultsProps) {
    // Get the search context to access collectionId
    const { t } = useUITranslation();
    const searchContext = useDocumentSearch();
    const [isReady, setIsReady] = useState(false);
    // A page that provides an object preview shows it itself; otherwise the list opens its own overlay.
    const pagePreview = useObjectPreview();
    const [ownPreview, setOwnPreview] = useState<ContentObjectItem | null>(null);
    const selectedId = pagePreview ? pagePreview.objectId : (ownPreview?.id ?? null);
    const showPreview = (object: ContentObjectItem) => (pagePreview ? pagePreview.show(object) : setOwnPreview(object));
    const { registry: typeRegistry } = useTypeRegistry();
    const { search, isLoading, error, objects, hasMore } = useWatchDocumentSearchResult();
    const shownObjects = useShownObjects(objects);
    const [actualLayout, setActualLayout] = useState<ColumnLayout[]>(
        typeRegistry ? layout || getTableLayout(typeRegistry, search.query.type) : defaultObjectsLayout,
    );

    useEffect(() => {
        if (layout) {
            setActualLayout(layout);
        }
    }, [layout]);

    //TODO _setRefreshTrigger state not used
    const [refreshTrigger, _setRefreshTrigger] = useState(0);
    // The order of the table, kept in the URL (`?sort=updated_at:desc`) like the filters and the preview.
    // Set on the search before its first request, so a shared link opens sorted.
    const [sort, setSort] = useState<DocumentSort | undefined>(() => {
        const initial = readSortParam();
        search.sort = initial ? [initial] : undefined;
        return initial;
    });
    // Where the list looks (`?scope=withShared`), like the sort. Set on the search before its first request.
    const [scope, setScope] = useState<DocumentSearchScope>(() => {
        const initial = readScopeParam(scopes);
        search.scope = initial;
        return initial;
    });
    const coverage = useWatchSharedState(search.coverage);
    const { client: sessionClient, project: sessionProject } = useUserSession();
    const [projectNames, setProjectNames] = useState<Record<string, string>>({});
    useEffect(() => {
        if (scope !== 'withShared' && scope !== 'sharedOnly') return;
        let current = true;
        sessionClient.store.content.listSharedProjects().then(
            (projects) =>
                current && setProjectNames(Object.fromEntries(projects.map((project) => [project.id, project.name]))),
            () => undefined,
        );
        return () => {
            current = false;
        };
    }, [scope, sessionClient]);
    const origins = useMemo(
        () => ({ currentProjectId: sessionProject?.id, projectNames }),
        [sessionProject?.id, projectNames],
    );
    const optionalSelection = useOptionalDocumentSelection();

    const [isGridView, setIsGridView] = useState(
        localStorage.getItem(ContentDispositionButton.LAST_DISPLAYED_VIEW) === 'grid',
    );
    const [filters, setFilters] = useState<BaseFilter[]>([]);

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

    // Asked by the spinner at the end of the list (`ListLoadMore`) while it is in view. A new function each
    // render re-attaches its observer, so a spinner still in view after a short page asks again.
    const loadMore = () => {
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
    };

    // Handler for vector search widget
    const handleVectorSearch = (query?: ComplexSearchQuery) => {
        if (query?.vector) {
            // Ranked by relevance, which the order of the rows shows: no score column.
            search.setScoredSearchQuery(query);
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
    const documentFilterGroups = useDocumentFilterGroups(facets);
    // The search field looks in the content; the ID and Name filters look in the id or the name alone, and combine
    // with it. Types belong to each project: across projects, filtering by type has no meaning.
    const crossProject = scope === 'withShared' || scope === 'sharedOnly';
    const filterGroups = crossProject
        ? documentFilterGroups.filter((group) => group.name !== 'types')
        : documentFilterGroups;
    const handleFilterLogic = useDocumentFilterHandler(facetSearch);

    const handleFilterChange: React.Dispatch<React.SetStateAction<BaseFilter[]>> = (value) => {
        const newFilters = typeof value === 'function' ? value(filters) : value;
        setFilters(newFilters);
        handleFilterLogic(newFilters);
    };

    // Per-row quick filters from the table cells: merge into the same filter list (so a chip shows in
    // the bar) and re-run the search via handleFilterChange.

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

    const previewObject = (objectId: string) => {
        const obj = objects.find((o) => o.id === objectId);
        if (obj) showPreview(obj);
    };

    // What is previewed keeps its place among the others when the list leaves it out meanwhile.
    const previewedObjects = useMemo(() => {
        const shown = new Set(shownObjects);
        return objects.filter((object) => shown.has(object) || object.id === selectedId);
    }, [objects, shownObjects, selectedId]);

    // While a preview is open, the arrow keys open the previous or next object of the list.
    usePreviewArrowKeys(previewedObjects, selectedId, showPreview);

    const onSortChange = (next: DocumentSort) => {
        setSort(next);
        writeSortParam(next);
        settleSearch(search.reorder([next]), 'Sorting failed:');
    };
    const onScopeChange = (next: DocumentSearchScope) => {
        if (next === scope) return;
        setScope(next);
        search.scope = next;
        writeScopeParam(next);
        // A selection and a type filter belong to the scope they were made in.
        optionalSelection?.removeAll();
        handleFilterChange(filters.filter((filter) => filter.name !== 'types'));
    };

    // A text, vector or id search ranks its results by relevance: the columns cannot reorder them.
    const rankedByRelevance = !!(search.query.full_text || search.query.vector || search.query.id);

    // Why the list is empty (see `emptyListState`): what it says, and whether the drop zone takes its place.
    const empty = emptyListState({
        narrowed: filters.length > 0 || rankedByRelevance,
        scope,
        canUpload: !!onUpload,
    });
    const uploadWhenEmpty =
        empty === 'upload' && searchContext.initialized && !isLoading && !error && objects.length === 0;
    const emptyMessage =
        empty === 'noMatch' ? (
            <div className="flex flex-col items-center gap-2">
                <span>{t('store.emptyNoMatch')}</span>
                {filters.length > 0 && (
                    <Button variant="ghost" onClick={() => handleFilterChange([])}>
                        {t('filter.clearAll')}
                    </Button>
                )}
            </div>
        ) : empty === 'sharedWithProject' ? (
            t('store.emptySharedWithProject')
        ) : empty === 'sharedByProject' ? (
            t('store.emptySharedByProject')
        ) : (
            t('store.emptyProject')
        );

    // Tells the page which objects surround the previewed one, for its "previous" and "next" buttons.
    const reportNeighbors = pagePreview?.setNeighbors;
    useEffect(() => {
        reportNeighbors?.(previewNeighbors(previewedObjects, selectedId));
    }, [reportNeighbors, selectedId, previewedObjects]);

    // A click on a row opens its preview; the full page opens from the preview's header.
    const onRowClick = (object: ContentObjectItem) => previewObject(object.id);

    return (
        // Tells the rows which objects come from another project (a shared scope): read-only, with their origin.
        <ObjectOriginContext.Provider value={origins}>
            <ListLayout>
                {!pagePreview && (
                    <OverviewDrawer object={ownPreview} onClose={() => setOwnPreview(null)} renderFile={renderFile} />
                )}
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
                    scopeSelect={
                        scopes && scopes.length > 1 ? (
                            <SearchScopeSelect
                                scope={scope}
                                scopes={scopes}
                                onChange={onScopeChange}
                                tooltip={
                                    // The only sign that some projects were left out of a search by meaning.
                                    (scope === 'withShared' || scope === 'sharedOnly') && coverage
                                        ? [
                                              t('store.searchedProjects', { count: coverage.searched.length }),
                                              coverage.vectorIncompatible.length > 0 &&
                                                  t('store.projectsWithoutMeaningSearch', {
                                                      count: coverage.vectorIncompatible.length,
                                                  }),
                                          ]
                                              .filter(Boolean)
                                              .join(' · ')
                                        : undefined
                                }
                            />
                        ) : undefined
                    }
                />
                <ListBody selectionBar={selectionBar}>
                    {/* A failed search takes the list's place; the toolbar stays, to change it. */}
                    {error && !isLoading ? (
                        <ErrorBox title={t('store.searchFailed')}>{error.message}</ErrorBox>
                    ) : (
                        <>
                            <DocumentTable
                                objects={objects}
                                isLoading={!objects.length && isLoading}
                                layout={actualLayout}
                                onRowClick={onRowClick}
                                previewObject={previewObject}
                                selectedObject={objects.find((obj) => obj.id === selectedId) ?? null}
                                onUpload={onUpload}
                                isGridView={isGridView}
                                collectionId={searchContext.collectionId}
                                sort={sort}
                                onSortChange={onSortChange}
                                sortDisabledReason={rankedByRelevance ? t('store.sortedByRelevance') : undefined}
                                emptyMessage={emptyMessage}
                                uploadWhenEmpty={uploadWhenEmpty}
                            />
                            {hasMore && objects.length > 0 && <ListLoadMore onLoadMore={loadMore} />}
                        </>
                    )}
                </ListBody>
            </ListLayout>
        </ObjectOriginContext.Provider>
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
    /** The scope field, right after the search field. */
    scopeSelect?: React.ReactNode;
}
function Toolsbar(props: ToolsbarProps) {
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
        scopeSelect,
    } = props;

    const search = allowSearch && (
        <VectorSearchWidget
            onChange={handleVectorSearch}
            isLoading={isLoading}
            refresh={refreshTrigger}
            scope={scopeSelect}
        />
    );
    const actions = (
        <>
            {toolbarActions}
            <ListRefreshButton onRefresh={handleRefetch} />
            <ContentDispositionButton onUpdate={setIsGridView} />
        </>
    );

    if (!allowFilter) return <ListToolbar actions={actions}>{search}</ListToolbar>;
    return (
        <FilterProvider filterGroups={filterGroups} filters={filters} setFilters={handleFilterChange}>
            <ListToolbar actions={actions}>
                {search}
                {/* The filters, shown directly while they fit, the last ones first into Filter when not. */}
                <FilterGroupButton name="status" />
                <FilterGroupButton name="types" />
                <FilterDateButton />
                <FilterTextButton name="name" />
                <FilterTextButton name="id" />
                <FilterBtn />
                <FilterClear />
                {/* Active chips of the Filter menu, on their own row; absent when there are none. */}
                <FilterBar />
            </ListToolbar>
        </FilterProvider>
    );
}

interface OverviewDrawerProps {
    object: ContentObjectItem | null;
    onClose: () => void;
    renderFile: DocumentSearchResultsProps['renderFile'];
}
function OverviewDrawer({ object, onClose, renderFile }: OverviewDrawerProps) {
    const { t } = useUITranslation();
    const { store } = useUserSession();
    const toast = useToast();
    const navigate = useNavigate();
    const { downloadFromContentSource } = useDownloadFile({ client: store, toast });
    const [focusedSelection, setFocusedSelection] = useState<
        { objectId: string; location: NonNullable<ContentObjectItem['matched_locations']>[number] } | undefined
    >(undefined);
    const focusedLocation = object && focusedSelection?.objectId === object.id ? focusedSelection.location : undefined;

    const contentSource = renderFile ? undefined : object?.content?.source;
    const title = typeof object?.properties?.title === 'string' ? object.properties.title : object?.name;
    return object ? (
        <SidePanel title={title} isOpen={true} onClose={onClose}>
            <div className="flex items-center gap-x-2">
                <Button
                    variant="ghost"
                    size="sm"
                    title={t('store.openObject')}
                    onClick={() => navigate(`/objects/${object.id}`)}
                >
                    <ExternalLink className="size-4" />
                </Button>
                {contentSource && (
                    <Button
                        variant="ghost"
                        size="sm"
                        title={t('agent.download')}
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
                    renderFile={renderFile && ((page) => renderFile(object, page))}
                />
            </div>
        </SidePanel>
    ) : null;
}

/** The fields the table can sort on (the search index sorts keyword, number and date fields). */
const SORT_FIELDS = new Set(['name.keyword', 'type.name', 'status', 'created_at', 'updated_at']);

/** `?sort=updated_at:desc` → `{ field: 'updated_at', order: 'desc' }`; undefined when absent or not valid. */
function readSortParam(): DocumentSort | undefined {
    const [field, order] = (new URLSearchParams(window.location.search).get('sort') ?? '').split(':');
    return SORT_FIELDS.has(field) && (order === 'asc' || order === 'desc') ? { field, order } : undefined;
}

/** Writes the order in the URL without a history entry, keeping the other parameters and the router's state. */
function writeSortParam(sort: DocumentSort) {
    const url = new URL(window.location.href);
    url.searchParams.set('sort', `${sort.field}:${sort.order}`);
    window.history.replaceState(window.history.state, '', url);
}

/** `?scope=withShared` → 'withShared' when the list offers it; else its first scope (this project). */
function readScopeParam(scopes: DocumentSearchScope[] | undefined): DocumentSearchScope {
    const value = new URLSearchParams(window.location.search).get('scope') as DocumentSearchScope | null;
    return value && scopes?.includes(value) ? value : (scopes?.[0] ?? 'project');
}

/** Writes the scope in the URL without a history entry (this project: no parameter). */
function writeScopeParam(scope: DocumentSearchScope) {
    const url = new URL(window.location.href);
    if (scope === 'project') url.searchParams.delete('scope');
    else url.searchParams.set('scope', scope);
    window.history.replaceState(window.history.state, '', url);
}
