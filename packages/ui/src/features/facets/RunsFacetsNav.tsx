import type { ComputeRunFacetsResponse, RunSearchQuery } from '@vertesia/common';
import {
    type Filter as BaseFilter,
    Button,
    FilterBar,
    FilterBtn,
    FilterClear,
    type FilterGroup,
    FilterProvider,
} from '@vertesia/ui/core';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import {
    createSearchQueryKeyGuard,
    filterValueToQueryValue,
    type SearchInterface,
    setSearchQueryValue,
} from './utils/SearchInterface';
import { VEnvironmentFacet } from './utils/VEnvironmentFacet';
import { VInteractionFacet } from './utils/VInteractionFacet';
import { VStringFacet } from './utils/VStringFacet';

const runFilterNames = [
    'run_ids',
    'interaction',
    'environment',
    'tags',
    'model',
    'status',
    'finish_reason',
    'start',
    'end',
    'workflow_run_ids',
    'workflow_ids',
] as const satisfies readonly (keyof RunSearchQuery)[];
const isRunFilterName = createSearchQueryKeyGuard<RunSearchQuery>(runFilterNames);

interface RunsFacetsNavProps {
    facets: Pick<ComputeRunFacetsResponse, 'interactions' | 'environments' | 'models' | 'statuses' | 'finish_reason'>;
    search: SearchInterface<RunSearchQuery>;
    actions?: React.ReactNode[];
    selectionCount?: number;
    /**
     * Optional controlled filter state. When provided, the parent owns the filter list (and is
     * responsible for translating it into the search query via {@link useRunsFilterHandler}). This
     * lets other surfaces — e.g. per-row "quick filter" buttons in the table — add filters that show
     * up in the filter bar. When omitted, the component manages its own filter state internally.
     */
    filters?: BaseFilter[];
    setFilters?: React.Dispatch<React.SetStateAction<BaseFilter[]>>;
    filterGroups?: FilterGroup[];
}

type RunFacetBucket = NonNullable<ComputeRunFacetsResponse['models']>[number];
type IdentifiedRunFacetBucket<T extends RunFacetBucket = RunFacetBucket> = T & { _id: string };

function identifiedBuckets<T extends RunFacetBucket>(buckets: T[]): IdentifiedRunFacetBucket<T>[] {
    return buckets.filter((bucket): bucket is IdentifiedRunFacetBucket<T> => bucket._id !== null);
}

// Hook to create filter groups for runs
export function useRunsFilterGroups(facets: RunsFacetsNavProps['facets']): FilterGroup[] {
    const customFilterGroups: FilterGroup[] = [];

    const runIdFilterGroup = {
        name: 'run_ids',
        placeholder: 'Run ID',
        type: 'text' as const,
        multiple: false,
    };
    customFilterGroups.push(runIdFilterGroup);

    if (facets.interactions) {
        const interactionFilterGroup = VInteractionFacet({
            buckets: identifiedBuckets(facets.interactions),
            name: 'interaction',
            placeholder: 'Interactions',
        });
        customFilterGroups.push(interactionFilterGroup);
    }

    if (facets.environments) {
        const environmentFilterGroup = VEnvironmentFacet({
            buckets: identifiedBuckets(facets.environments),
            name: 'environment',
        });
        customFilterGroups.push(environmentFilterGroup);
    }

    // Add tags filter as stringList type (allows custom input)
    const tagsFilterGroup = {
        name: 'tags',
        placeholder: 'Tags',
        type: 'stringList' as const,
        multiple: true,
    };
    customFilterGroups.push(tagsFilterGroup);

    if (facets.models) {
        const modelFilterGroup = VStringFacet({
            buckets: identifiedBuckets(facets.models),
            name: 'model',
        });
        customFilterGroups.push(modelFilterGroup);
    }

    if (facets.statuses) {
        const statusFilterGroup = VStringFacet({
            buckets: identifiedBuckets(facets.statuses),
            name: 'status',
        });
        customFilterGroups.push(statusFilterGroup);
    }

    if (facets.finish_reason) {
        const processedFinishReason = facets.finish_reason.map((bucket) => ({
            ...bucket,
            _id: bucket._id === null ? 'none' : bucket._id,
        }));

        const finishReasonFilterGroup = VStringFacet({
            buckets: processedFinishReason,
            name: 'finish_reason',
            placeholder: 'Finish Reason',
        });
        customFilterGroups.push(finishReasonFilterGroup);
    }

    const dateAfterFilterGroup = {
        name: 'start',
        placeholder: 'Date After',
        type: 'date' as const,
        multiple: false,
    };
    customFilterGroups.push(dateAfterFilterGroup);

    const dateBeforeFilterGroup = {
        name: 'end',
        placeholder: 'Date Before',
        type: 'date' as const,
        multiple: false,
    };
    customFilterGroups.push(dateBeforeFilterGroup);

    const workflowRunIdFilterGroup = {
        name: 'workflow_run_ids',
        placeholder: 'Workflow Run ID',
        type: 'text' as const,
        multiple: false,
    };
    customFilterGroups.push(workflowRunIdFilterGroup);

    const workflowIdFilterGroup = {
        name: 'workflow_ids',
        placeholder: 'Workflow ID',
        type: 'text' as const,
        multiple: false,
    };
    customFilterGroups.push(workflowIdFilterGroup);

    return customFilterGroups;
}

// Hook to create filter change handler for runs
export function useRunsFilterHandler(search: SearchInterface<RunSearchQuery>) {
    return (newFilters: BaseFilter[]) => {
        if (newFilters.length === 0) {
            // Clear filters without applying defaults - user wants to remove all filters
            search.clearFilters(true, false);
            return;
        }

        // Clear all filters first without defaults, then apply new ones
        search.clearFilters(false, false);

        newFilters.forEach((filter) => {
            if (filter.value && filter.value.length > 0) {
                if (!isRunFilterName(filter.name)) {
                    return;
                }
                const filterName = filter.name;
                let filterValue = filterValueToQueryValue(filter);

                // Force array format for backend fields that expect arrays
                if (
                    (filterName === 'run_ids' || filterName === 'workflow_run_ids' || filterName === 'workflow_ids') &&
                    !Array.isArray(filterValue)
                ) {
                    filterValue = [filterValue];
                }

                setSearchQueryValue(search, filterName, filterValue);
            }
        });

        void search.search();
    };
}

// Legacy component for backward compatibility
export function RunsFacetsNav({
    facets,
    search,
    actions,
    selectionCount,
    filters: controlledFilters,
    setFilters: controlledSetFilters,
    filterGroups: controlledFilterGroups,
}: RunsFacetsNavProps) {
    const [internalFilters, setInternalFilters] = useState<BaseFilter[]>([]);
    const internalFilterGroups = useRunsFilterGroups(facets);
    const handleFilterLogic = useRunsFilterHandler(search);

    // Controlled when the parent supplies both the filter list and its setter; otherwise self-managed.
    const isControlled = controlledFilters !== undefined && controlledSetFilters !== undefined;
    const filters = isControlled ? controlledFilters : internalFilters;
    const filterGroups = controlledFilterGroups ?? internalFilterGroups;

    const handleFilterChange: React.Dispatch<React.SetStateAction<BaseFilter[]>> = (value) => {
        if (isControlled) {
            // The parent's setter is expected to also run the filter→query translation.
            controlledSetFilters(value);
            return;
        }
        const newFilters = typeof value === 'function' ? value(internalFilters) : value;
        setInternalFilters(newFilters);
        handleFilterLogic(newFilters);
    };

    const handleRefetch = () => {
        void search.search();
    };

    return (
        <FilterProvider filterGroups={filterGroups} filters={filters} setFilters={handleFilterChange}>
            <div className="gap-2 items-center w-full">
                <div className="flex justify-between mb-1">
                    <FilterBtn />
                    <div className="flex justify-end">
                        {!selectionCount && (
                            <div className="flex items-center justify-between px-2 py-1">
                                <div className="text-sm text-muted">
                                    {search.initialized
                                        ? `${(search.totalCount ?? 0).toLocaleString()} calls`
                                        : 'Loading calls...'}
                                </div>
                            </div>
                        )}
                        {actions && actions.length > 0 ? (
                            <div className="flex items-center gap-2 mb-1 me-2">
                                {actions.map((action, index) => (
                                    <div key={`action-${index}`}>{action}</div>
                                ))}
                            </div>
                        ) : null}
                        <Button onClick={handleRefetch} variant="outline" title="Refresh">
                            <RefreshCw className="size-5" />
                        </Button>
                    </div>
                </div>
                {filters.length > 0 && (
                    <div className="flex items-center gap-2 mb-1">
                        <FilterBar />
                        <FilterClear />
                    </div>
                )}
            </div>
        </FilterProvider>
    );
}
