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
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import {
    ListCount,
    ListRefreshButton,
    ListSearchField,
    ListToolbar,
    type SearchTarget,
    SearchTargetsMenu,
    useSearchTargets,
} from '@vertesia/ui/layout';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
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

/**
 * What the search field looks in, one at a time: the ids and the tags. Filters of the query, but not in the Filter
 * menu, which keeps only lists of choices and dates.
 */
const FIELD_FILTERS = ['run_ids', 'workflow_ids', 'workflow_run_ids', 'tags'] as const;
type FieldFilter = (typeof FIELD_FILTERS)[number];
const isFieldFilter = (name: string): name is FieldFilter => (FIELD_FILTERS as readonly string[]).includes(name);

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

    // One date range, as the Objects list's (its own "Date" button): the search's start and end.
    customFilterGroups.push({
        name: 'date',
        placeholder: 'Date',
        type: 'date' as const,
        multiple: true,
    });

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

    // The search field: an id, in the target chosen in its menu (`?search_in=`), sent as that filter of the query.
    // Those filters stay out of the Filter menu and its chips, which see only the others.
    const targets = useMemo<SearchTarget[]>(
        () => [
            { value: 'run_ids', label: t('facets.runSearchRunId'), hint: t('facets.runSearchRunIdHint') },
            {
                value: 'workflow_ids',
                label: t('facets.runSearchWorkflowId'),
                hint: t('facets.runSearchWorkflowIdHint'),
            },
            {
                value: 'workflow_run_ids',
                label: t('facets.runSearchWorkflowRunId'),
                hint: t('facets.runSearchWorkflowRunIdHint'),
            },
            { value: 'tags', label: t('facets.runSearchTags'), hint: t('facets.runSearchTagsHint') },
        ],
        [t],
    );
    const textTargets = useSearchTargets({ targets, multiple: false });
    const target = textTargets.selected[0] as FieldFilter;
    // An old link's ID filter (`?filters=run_ids:…`), read before the filter bar drops it from the URL.
    const [legacy] = useState(readLegacyIdFilter);
    const [text, setText] = useState(legacy?.text ?? '');
    /** The text of the search on screen, run again on a change of target. */
    const searchedText = useRef('');

    const searchFor = (name: FieldFilter, value: string) => {
        searchedText.current = value;
        // Several tags, separated by commas: the runs that carry them all.
        const tags =
            name === 'tags'
                ? value
                      .split(',')
                      .map((tag) => tag.trim())
                      .filter(Boolean)
                : [];
        const filter: BaseFilter | undefined = !value
            ? undefined
            : name === 'tags'
              ? { name, type: 'stringList', value: tags }
              : { name, type: 'text', value: [{ value, label: value }] };
        handleFilterChange((current) => [
            ...current.filter((other) => !isFieldFilter(other.name)),
            ...(filter ? [filter] : []),
        ]);
    };
    const submitSearch = () => searchFor(target, text.trim());
    // Emptying the field shows every run again.
    const clearSearch = () => searchFor(target, '');

    // A change of target runs the search on screen again.
    const searchForRef = useRef(searchFor);
    searchForRef.current = searchFor;
    const previousTarget = useRef(target);
    useEffect(() => {
        if (previousTarget.current === target) return;
        previousTarget.current = target;
        if (searchedText.current) searchForRef.current(target, searchedText.current);
    }, [target]);

    // An old link: first its target, then its search, once.
    const legacyRef = useRef(legacy);
    const { toggle } = textTargets;
    useEffect(() => {
        const pending = legacyRef.current;
        if (!pending) return;
        if (target !== pending.target) {
            toggle(pending.target, true);
            return;
        }
        legacyRef.current = undefined;
        searchForRef.current(pending.target, pending.text);
    }, [target, toggle]);

    // The filter bar sees the other filters only; a change it makes keeps the field's.
    const barFilters = filters.filter((filter) => !isFieldFilter(filter.name));
    const barFilterGroups = filterGroups.filter((group) => !isFieldFilter(group.name));
    const setBarFilters: React.Dispatch<React.SetStateAction<BaseFilter[]>> = (value) =>
        handleFilterChange((current) => {
            const field = current.filter((filter) => isFieldFilter(filter.name));
            const others = current.filter((filter) => !isFieldFilter(filter.name));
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
                    onSubmit={submitSearch}
                    onClear={clearSearch}
                    placeholder={textTargets.placeholder}
                    settings={<SearchTargetsMenu search={textTargets} />}
                />
                {/* The main filters shown directly, as the Objects list's; the others stay in Filter. */}
                <FilterGroupButton name="interaction" />
                <FilterGroupButton name="status" />
                <FilterGroupButton name="model" />
                <FilterGroupButton name="environment" />
                <FilterDateButton />
                <FilterBtn />
                <FilterClear />
                <FilterBar />
            </ListToolbar>
        </FilterProvider>
    );
}

/** `?filters=run_ids:…` (or `workflow_ids`, `workflow_run_ids`, `tags:[a,b]`) from a link made when they were filters. */
function readLegacyIdFilter(): { target: FieldFilter; text: string } | undefined {
    const param = new URLSearchParams(window.location.search).get('filters');
    for (const pair of param?.split(';') ?? []) {
        const separator = pair.indexOf(':');
        if (separator === -1) continue;
        const name = decodeURIComponent(pair.slice(0, separator));
        if (!isFieldFilter(name)) continue;
        const values = pair
            .slice(separator + 1)
            .replace(/^\[|\]$/g, '')
            .split(',')
            .map((value) => decodeURIComponent(value).trim())
            .filter(Boolean);
        // The tags all together; an id alone.
        const text = name === 'tags' ? values.join(', ') : (values[0] ?? '');
        if (text) return { target: name, text };
    }
    return undefined;
}
