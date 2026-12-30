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
import { VStringFacet } from './utils/VStringFacet';

interface WorkflowDefinitionsFacetsNavProps {
    facets: {
        tags?: FacetBucket[];
    };
    filters: BaseFilter[];
    setFilters: Dispatch<SetStateAction<BaseFilter[]>>;
}

// Hook to create filter groups for workflow definitions
/** @deprecated Workflow definitions are deprecated; this will be removed in a future release. */
export function useWorkflowDefinitionsFilterGroups(facets: WorkflowDefinitionsFacetsNavProps['facets']): FilterGroup[] {
    const { t } = useUITranslation();
    const customFilterGroups: FilterGroup[] = [];

    customFilterGroups.push(
        VStringFacet({ buckets: facets.tags || [], name: 'tags', placeholder: t('facets.tags'), multiple: true }),
    );
    customFilterGroups.push({ name: 'name', placeholder: t('store.name'), type: 'text', multiple: false });

    return customFilterGroups;
}

/**
 * Controlled facet bar for the Workflow Definitions table. Buckets are computed by the
 * caller and passed in via `facets`; `filters`/`setFilters` are owned by the consuming
 * view, which applies them client-side (the `/definitions` endpoint returns all definitions
 * with no server filters).
 *
 * @deprecated Workflow definitions are deprecated; this will be removed in a future release.
 */
export function WorkflowDefinitionsFacetsNav({ facets, filters, setFilters }: WorkflowDefinitionsFacetsNavProps) {
    const filterGroups = useWorkflowDefinitionsFilterGroups(facets);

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
