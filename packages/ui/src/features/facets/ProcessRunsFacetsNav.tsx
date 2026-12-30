import type { FacetBucket } from '@vertesia/common';
import {
    type Filter as BaseFilter,
    FilterBar,
    FilterBtn,
    FilterClear,
    type FilterGroup,
    FilterProvider,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import type { Dispatch, SetStateAction } from 'react';
import { workflowStatusText } from '../utils/workflowStatus';
import { VStringFacet } from './utils/VStringFacet';
import { VUserFacet } from './utils/VUserFacet';

interface ProcessRunsFacetsNavProps {
    facets: {
        statuses?: FacetBucket[];
        started_by?: FacetBucket[];
        run_type?: FacetBucket[];
        processes?: FacetBucket[];
    };
    filters: BaseFilter[];
    setFilters: Dispatch<SetStateAction<BaseFilter[]>>;
}

const RUN_TYPES = new Set(['programmatic', 'supervised']);

// Hook to create filter groups for process runs
export function useProcessRunsFilterGroups(facets: ProcessRunsFacetsNavProps['facets']): FilterGroup[] {
    const { t } = useUITranslation();
    const customFilterGroups: FilterGroup[] = [];

    customFilterGroups.push(
        VStringFacet({
            buckets: facets.statuses || [],
            name: 'status',
            placeholder: t('store.status'),
            valueText: (status) => workflowStatusText(status, t),
            multiple: true,
        }),
    );
    customFilterGroups.push(
        VUserFacet({ buckets: facets.started_by || [], name: 'started_by', placeholder: t('facets.startedBy') }),
    );
    customFilterGroups.push(
        VStringFacet({
            buckets: facets.run_type || [],
            name: 'run_type',
            placeholder: t('intakePolicy.summary.mode'),
            valueText: (mode) => (RUN_TYPES.has(mode) ? t(`facets.value.${mode}`) : mode),
            multiple: true,
        }),
    );
    customFilterGroups.push(
        VStringFacet({
            buckets: facets.processes || [],
            name: 'process',
            placeholder: t('facets.process'),
            multiple: true,
        }),
    );
    customFilterGroups.push({ name: 'start', placeholder: t('facets.startedAfter'), type: 'date', multiple: false });
    customFilterGroups.push({ name: 'end', placeholder: t('facets.startedBefore'), type: 'date', multiple: false });

    return customFilterGroups;
}

/**
 * Controlled facet bar for the Process Runs table. Buckets are computed by the caller and
 * passed in via `facets`; `filters`/`setFilters` are owned by the consuming view, which
 * applies them client-side.
 */
export function ProcessRunsFacetsNav({ facets, filters, setFilters }: ProcessRunsFacetsNavProps) {
    const filterGroups = useProcessRunsFilterGroups(facets);

    return (
        <FilterProvider filterGroups={filterGroups} filters={filters} setFilters={setFilters}>
            <div className="flex items-center gap-2">
                <FilterBtn />
                <FilterBar />
                <FilterClear />
            </div>
        </FilterProvider>
    );
}
