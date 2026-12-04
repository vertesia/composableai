import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger,
    FilterTrigger,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import type { ReactNode } from 'react';
import type { DocumentSearchScope } from '../search/DocumentSearchContext';

const SCOPE_LABELS: Record<DocumentSearchScope, string> = {
    project: 'store.scopeProject',
    withShared: 'store.scopeWithShared',
    sharedOnly: 'store.scopeSharedOnly',
    sharedByProject: 'store.scopeSharedByProject',
};

interface SearchScopeSelectProps {
    scope: DocumentSearchScope;
    /** The scopes the page offers, in order. */
    scopes: DocumentSearchScope[];
    onChange: (scope: DocumentSearchScope) => void;
    /** About the last search in this scope (which projects it covered), on hover. */
    tooltip?: ReactNode;
}

/**
 * Where the list looks, next to the search field: this project, with or only the content other projects
 * share with it, or what this project shares. A field like the filters (the scope is a value), shown only
 * where the page offers shared content.
 */
export function SearchScopeSelect({ scope, scopes, onChange, tooltip }: SearchScopeSelectProps) {
    const { t } = useUITranslation();
    const label = t(SCOPE_LABELS[scope]);
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <FilterTrigger aria-label={`${t('store.scopeLabel')}: ${label}`} tooltip={tooltip}>
                    {label}
                </FilterTrigger>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" sideOffset={8} className="min-w-56 p-1">
                <DropdownMenuRadioGroup value={scope} onValueChange={(value) => onChange(value as DocumentSearchScope)}>
                    {scopes.map((item) => (
                        <DropdownMenuRadioItem key={item} value={item} className="px-3 py-2">
                            {t(SCOPE_LABELS[item])}
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
