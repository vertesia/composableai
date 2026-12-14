import type { FacetBucket } from '@vertesia/common';
import {
    type Filter as BaseFilter,
    FilterBar,
    FilterBtn,
    FilterClear,
    type FilterGroup,
    FilterGroupButton,
    FilterProvider,
} from '@vertesia/ui/core';
import { ListCount, ListRefreshButton, ListToolbar } from '@vertesia/ui/layout';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useUITranslation } from '../../i18n/index.js';
import {
    createSearchQueryKeyGuard,
    filterValueToQueryValue,
    type SearchInterface,
    setSearchQueryValue,
} from './utils/SearchInterface';
import type { EnrichedFacetBucket } from './utils/VInteractionFacet';
import { VInteractionFacet } from './utils/VInteractionFacet';
import { VStringFacet } from './utils/VStringFacet';
import { VUserFacet } from './utils/VUserFacet';

export interface AgentRunnerFilterQuery {
    object?: string;
    id?: string;
    run_kind?: string;
    interaction?: string;
    status?: string;
    initiated_by?: string;
    start?: string;
    end?: string;
    /** Evaluation severity (`high`, `medium`, `low`, `none`) or `unrated` for runs no detector looked at. */
    evaluation?: string;
    /** Last user rating on the run: `up` or `down`. */
    feedback?: string;
}

const agentRunnerFilterNames = [
    'id',
    'run_kind',
    'interaction',
    'status',
    'initiated_by',
    'start',
    'end',
    'evaluation',
    'feedback',
] as const satisfies readonly (keyof AgentRunnerFilterQuery)[];
const isAgentRunnerFilterName = createSearchQueryKeyGuard<AgentRunnerFilterQuery>(agentRunnerFilterNames);

interface AgentRunnerFacetsNavProps {
    facets: {
        statuses?: FacetBucket[];
        initiated_by?: FacetBucket[];
        interactions?: EnrichedFacetBucket[];
        /** `run_kind` buckets — `agent` (autonomous runs) and `process` (process runs). */
        kinds?: FacetBucket[];
        /** Evaluation severity buckets, `unrated` standing for runs without an evaluation. */
        evaluation?: FacetBucket[];
        /** Last-rating buckets (`up` / `down`). */
        feedback?: FacetBucket[];
    };
    search: SearchInterface<AgentRunnerFilterQuery>;
    actions?: React.ReactNode[];
    selectionCount?: number;
    /**
     * Optional controlled filter state. When provided, the parent owns the filter list so other
     * surfaces — e.g. per-row "quick filter" buttons in the table — can add filters that show up in
     * the filter bar. The filter→query translation still happens inside this component, so the parent
     * only needs a plain state setter. When omitted, the component manages its own filter state.
     */
    filters?: BaseFilter[];
    setFilters?: React.Dispatch<React.SetStateAction<BaseFilter[]>>;
    filterGroups?: FilterGroup[];
}

// Hook to create filter groups for agent runners
export function useAgentRunnerFilterGroups(facets: AgentRunnerFacetsNavProps['facets']): FilterGroup[] {
    const customFilterGroups: FilterGroup[] = [];

    customFilterGroups.push({
        name: 'id',
        placeholder: 'Agent Run ID',
        type: 'text',
        multiple: false,
    });

    customFilterGroups.push(
        VStringFacet({
            buckets: facets.kinds || [],
            name: 'run_kind',
            placeholder: 'Kind',
        }),
    );

    customFilterGroups.push(
        VInteractionFacet({
            buckets: facets.interactions || [],
            name: 'interaction',
            placeholder: 'Interaction',
        }),
    );

    customFilterGroups.push(
        VStringFacet({
            buckets: facets.statuses || [],
            name: 'status',
            placeholder: 'Status',
        }),
    );

    customFilterGroups.push(
        VUserFacet({
            buckets: facets.initiated_by || [],
            name: 'initiated_by',
            placeholder: 'Initiated By',
        }),
    );

    customFilterGroups.push(
        VStringFacet({
            buckets: facets.evaluation || [],
            name: 'evaluation',
            placeholder: 'Evaluation',
        }),
    );

    customFilterGroups.push(
        VStringFacet({
            buckets: facets.feedback || [],
            name: 'feedback',
            placeholder: 'Feedback',
        }),
    );

    customFilterGroups.push({
        name: 'start',
        placeholder: 'Started After',
        type: 'date' as const,
        multiple: false,
    });

    customFilterGroups.push({
        name: 'end',
        placeholder: 'Started Before',
        type: 'date' as const,
        multiple: false,
    });

    return customFilterGroups;
}

// Create filter change handler for agent runners
export function createAgentRunnerFilterHandler(search: SearchInterface<AgentRunnerFilterQuery>) {
    return (newFilters: BaseFilter[]) => {
        // Clear all filters first, then apply new ones
        search.clearFilters(false, false);

        newFilters.forEach((filter) => {
            if (filter.value && filter.value.length > 0) {
                if (!isAgentRunnerFilterName(filter.name)) {
                    return;
                }
                const filterName = filter.name;
                const filterValue = filterValueToQueryValue(filter);
                setSearchQueryValue(search, filterName, filterValue);
            }
        });

        void search.search();
    };
}

// Legacy component for backward compatibility
export function AgentRunnerFacetsNav({
    facets,
    search,
    selectionCount,
    actions,
    filters: controlledFilters,
    setFilters: controlledSetFilters,
    filterGroups: controlledFilterGroups,
}: AgentRunnerFacetsNavProps) {
    const { t } = useUITranslation();
    const [internalFilters, setInternalFilters] = useState<BaseFilter[]>([]);
    const filters = controlledFilters ?? internalFilters;
    const setFilters = controlledSetFilters ?? setInternalFilters;
    const didMountRef = useRef(false);
    const skipNextSearchRef = useRef(
        typeof window !== 'undefined' && Boolean(new URLSearchParams(window.location.search).get('filters')),
    );
    const internalFilterGroups = useAgentRunnerFilterGroups(facets);
    const filterGroups = controlledFilterGroups ?? internalFilterGroups;
    const handleFilterLogic = useMemo(() => createAgentRunnerFilterHandler(search), [search]);

    useEffect(() => {
        if (!didMountRef.current) {
            didMountRef.current = true;
            return;
        }

        if (skipNextSearchRef.current) {
            skipNextSearchRef.current = false;
            return;
        }

        handleFilterLogic(filters);
    }, [filters, handleFilterLogic]);

    const handleRefetch = () => {
        void search.search();
    };

    return (
        <FilterProvider filterGroups={filterGroups} filters={filters} setFilters={setFilters}>
            {/* As the runs list's toolbar (`RunsFacetsNav`): the filters on the left, their chips under them; the
                count (or the selection's actions), then refresh on the right. */}
            <ListToolbar
                actions={
                    <>
                        {/* No count when the server gave none. */}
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
                {/* The main filters shown directly, as the runs list's; the others stay in Filter. */}
                <FilterGroupButton name="interaction" />
                <FilterGroupButton name="status" />
                <FilterGroupButton name="initiated_by" />
                <FilterBtn />
                <FilterClear />
                <FilterBar />
            </ListToolbar>
        </FilterProvider>
    );
}
