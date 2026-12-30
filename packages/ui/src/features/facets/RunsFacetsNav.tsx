import type { ComputeRunFacetsResponse, RunSearchQuery } from '@vertesia/common';
import {
    type Filter as BaseFilter,
    FilterBar,
    FilterBtn,
    FilterClear,
    FilterDateButton,
    type FilterGroup,
    FilterGroupButton,
    FilterProvider,
    FilterTextButton,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import {
    ListCount,
    ListRefreshButton,
    ListSearchField,
    ListToolbar,
    type SearchTarget,
    useSearchTargets,
} from '@vertesia/ui/layout';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { workflowStatusText } from '../utils/workflowStatus';
import {
    createSearchQueryKeyGuard,
    dateRangeBounds,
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

/** The search field's filter: a run's id. The other ids and the tags are text filters of the Filter menu. */
const FIELD_FILTER = 'run_ids';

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
    const { t } = useUITranslation();
    const customFilterGroups: FilterGroup[] = [];

    const runIdFilterGroup = {
        name: 'run_ids',
        placeholder: t('facets.runSearchRunId'),
        type: 'text' as const,
        multiple: false,
    };
    customFilterGroups.push(runIdFilterGroup);

    if (facets.interactions) {
        const interactionFilterGroup = VInteractionFacet({
            buckets: identifiedBuckets(facets.interactions),
            name: 'interaction',
            placeholder: t('facets.interactions'),
        });
        customFilterGroups.push(interactionFilterGroup);
    }

    if (facets.environments) {
        const environmentFilterGroup = VEnvironmentFacet({
            buckets: identifiedBuckets(facets.environments),
            placeholder: t('intakePolicy.field.environment'),
        });
        customFilterGroups.push(environmentFilterGroup);
    }

    // Add tags filter as stringList type (allows custom input)
    const tagsFilterGroup = {
        name: 'tags',
        placeholder: t('facets.tags'),
        type: 'stringList' as const,
        multiple: true,
    };
    customFilterGroups.push(tagsFilterGroup);

    if (facets.models) {
        const modelFilterGroup = VStringFacet({
            buckets: identifiedBuckets(facets.models),
            name: 'model',
            placeholder: t('intakePolicy.field.model'),
        });
        customFilterGroups.push(modelFilterGroup);
    }

    if (facets.statuses) {
        const statusFilterGroup = VStringFacet({
            buckets: identifiedBuckets(facets.statuses),
            name: 'status',
            placeholder: t('store.status'),
            valueText: (status) => workflowStatusText(status, t),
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
            placeholder: t('facets.finishReason'),
            valueText: (reason) => (reason === 'none' ? t('facets.finishReasonNone') : reason),
        });
        customFilterGroups.push(finishReasonFilterGroup);
    }

    // One date range, as the Objects list's (its own "Date" button): the search's start and end.
    customFilterGroups.push({
        name: 'date',
        placeholder: t('filter.date'),
        type: 'date' as const,
        multiple: true,
    });

    const workflowRunIdFilterGroup = {
        name: 'workflow_run_ids',
        placeholder: t('facets.workflowRunId'),
        type: 'text' as const,
        multiple: false,
    };
    customFilterGroups.push(workflowRunIdFilterGroup);

    const workflowIdFilterGroup = {
        name: 'workflow_ids',
        placeholder: t('facets.workflowId'),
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
                if (filter.name === 'date') {
                    const [start, end] = dateRangeBounds(filter);
                    setSearchQueryValue(search, 'start', start);
                    setSearchQueryValue(search, 'end', end);
                    return;
                }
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
    const { t } = useUITranslation();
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

    // The search field: a run's id, sent as the query's run_ids filter. That filter stays out of the Filter menu and
    // its chips; the other ids and the tags are filters there, so they combine with it and with each other.
    const targets = useMemo<SearchTarget[]>(() => [{ value: FIELD_FILTER, label: t('facets.runSearchRunId') }], [t]);
    const textTargets = useSearchTargets({ targets, multiple: false });
    // An old link's run ID filter (`?filters=run_ids:…`), read before the filter bar drops it from the URL.
    const [legacyId] = useState(readRunIdFilter);
    const [text, setText] = useState(legacyId);
    const searchFor = (value: string) =>
        handleFilterChange((current) => [
            ...current.filter((filter) => filter.name !== FIELD_FILTER),
            ...(value ? [{ name: FIELD_FILTER, type: 'text' as const, value: [{ value, label: value }] }] : []),
        ]);
    const searchForRef = useRef(searchFor);
    searchForRef.current = searchFor;
    useEffect(() => {
        if (legacyId) searchForRef.current(legacyId);
    }, [legacyId]);

    // The filter bar sees the other filters only; a change it makes keeps the field's.
    const barFilters = filters.filter((filter) => filter.name !== FIELD_FILTER);
    const barFilterGroups = filterGroups.filter((group) => group.name !== FIELD_FILTER);
    const setBarFilters: React.Dispatch<React.SetStateAction<BaseFilter[]>> = (value) =>
        handleFilterChange((current) => {
            const field = current.filter((filter) => filter.name === FIELD_FILTER);
            const others = current.filter((filter) => filter.name !== FIELD_FILTER);
            return [...(typeof value === 'function' ? value(others) : value), ...field];
        });

    return (
        <FilterProvider filterGroups={barFilterGroups} filters={barFilters} setFilters={setBarFilters}>
            {/* As the Objects list's toolbar: the filters on the left, their chips under them; the count (or the
                selection's actions), then refresh on the right. */}
            <ListToolbar
                actions={
                    <>
                        {/* No count when the server gave none (the count timed out on a large project). */}
                        {!selectionCount && search.initialized && typeof search.totalCount === 'number' && (
                            <ListCount>{t('facets.runCount', { count: search.totalCount })}</ListCount>
                        )}
                        {actions?.map((action, index) => (
                            <Fragment key={index}>{action}</Fragment>
                        ))}
                        <ListRefreshButton onRefresh={handleRefetch} />
                    </>
                }
            >
                <ListSearchField
                    value={text}
                    onChange={setText}
                    onSubmit={() => searchFor(text.trim())}
                    onClear={() => searchFor('')}
                    placeholder={textTargets.placeholder}
                />
                {/* The filters, shown directly while they fit, the last ones first into Filter when not. */}
                <FilterGroupButton name="interaction" />
                <FilterGroupButton name="status" />
                <FilterGroupButton name="model" />
                <FilterGroupButton name="environment" />
                <FilterDateButton />
                <FilterTextButton name="tags" />
                <FilterTextButton name="workflow_ids" />
                <FilterTextButton name="workflow_run_ids" />
                <FilterBtn />
                <FilterClear />
                <FilterBar />
            </ListToolbar>
        </FilterProvider>
    );
}

/** `?filters=run_ids:…` from a link made when the run ID was a filter of the menu: the id. */
function readRunIdFilter(): string {
    const param = new URLSearchParams(window.location.search).get('filters');
    for (const pair of param?.split(';') ?? []) {
        const separator = pair.indexOf(':');
        if (separator === -1 || decodeURIComponent(pair.slice(0, separator)) !== FIELD_FILTER) continue;
        return decodeURIComponent(
            pair
                .slice(separator + 1)
                .replace(/^\[|\]$/g, '')
                .split(',')[0] ?? '',
        ).trim();
    }
    return '';
}
