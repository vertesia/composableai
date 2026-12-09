import type { ComputeRunFacetsResponse, RunSearchQuery } from '@vertesia/common';
import {
    type Filter as BaseFilter,
    Button,
    FilterBar,
    FilterBtn,
    FilterClear,
    FilterDateButton,
    type FilterGroup,
    FilterGroupButton,
    FilterProvider,
} from '@vertesia/ui/core';
import { ListCount, ListRefreshButton, ListSearchField, ListToolbar } from '@vertesia/ui/layout';
import { Fragment, useState } from 'react';
import { useUITranslation } from '../../i18n/index.js';
import { type InteractionChoice, runSearchTarget } from './runSearchTarget';
import {
    createSearchQueryKeyGuard,
    filterValueToQueryValue,
    type SearchInterface,
    setSearchQueryValue,
    unwrapFilterOptionValue,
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
                    const [start, end] = runDateRange(filter);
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

/**
 * A date filter's range as the search's start and end: from the first day's start to the last day's end; a single
 * day, that whole day.
 */
function runDateRange(filter: BaseFilter): [string | undefined, string | undefined] {
    const values = (filter.value as unknown[]).map((value) => String(unwrapFilterOptionValue(value)));
    const start = values[0];
    if (!start) return [undefined, undefined];
    if (values[1]) return [start, values[1]];
    const end = new Date(new Date(start).getTime() + 24 * 60 * 60 * 1000 - 1);
    return [start, end.toISOString()];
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

    // The search field: a run's id, or an interaction's name, turned into the filter that finds them.
    const [text, setText] = useState('');
    const [choices, setChoices] = useState<InteractionChoice[]>();
    const [noMatch, setNoMatch] = useState(false);
    const withFilter = (name: 'run_ids' | 'interaction', value: string, label: string) =>
        handleFilterChange((current) => [
            ...current.filter((filter) => filter.name !== 'run_ids' && filter.name !== 'interaction'),
            { name, type: name === 'run_ids' ? 'text' : 'select', value: [{ value, label }] },
        ]);
    const submitSearch = () => {
        const target = runSearchTarget(text, facets.interactions);
        setChoices(undefined);
        setNoMatch(target.kind === 'none' && text.trim() !== '');
        if (target.kind === 'run') withFilter('run_ids', target.id, target.id);
        else if (target.kind === 'interactions' && target.choices.length === 1) {
            const [only] = target.choices;
            withFilter('interaction', only.id, only.label);
        } else if (target.kind === 'interactions') setChoices(target.choices);
    };
    // Emptying the field shows every run again: the filters it set go.
    const clearSearch = () => {
        setChoices(undefined);
        setNoMatch(false);
        handleFilterChange((current) =>
            current.filter((filter) => filter.name !== 'run_ids' && filter.name !== 'interaction'),
        );
    };

    return (
        <FilterProvider filterGroups={filterGroups} filters={filters} setFilters={handleFilterChange}>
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
                    onChange={(next) => {
                        setText(next);
                        setNoMatch(false);
                    }}
                    onSubmit={submitSearch}
                    onClear={clearSearch}
                    placeholder={t('facets.runSearchPlaceholder')}
                />
                {/* The main filters shown directly, as the Objects list's; the others stay in Filter. */}
                <FilterGroupButton name="interaction" />
                <FilterGroupButton name="status" />
                <FilterGroupButton name="model" />
                <FilterGroupButton name="environment" />
                <FilterDateButton />
                <FilterBtn />
                <FilterClear />
                {/* Several interactions hold the text: the user picks one; none: said so. On their own line, as the
                    filter chips. */}
                {choices && (
                    <div className="flex w-full flex-wrap items-center gap-2 text-sm">
                        <span className="text-muted">{t('facets.runSearchChoose')}</span>
                        {choices.slice(0, 8).map((choice) => (
                            <Button
                                key={choice.id}
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setChoices(undefined);
                                    withFilter('interaction', choice.id, choice.label);
                                }}
                            >
                                {choice.label}
                            </Button>
                        ))}
                    </div>
                )}
                {noMatch && (
                    <p className="w-full text-muted text-sm">{t('facets.runSearchNoMatch', { text: text.trim() })}</p>
                )}
                <FilterBar />
            </ListToolbar>
        </FilterProvider>
    );
}
