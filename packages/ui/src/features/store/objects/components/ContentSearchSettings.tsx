import { SearchTypes } from '@vertesia/common';
import {
    DropdownMenuCheckboxItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';

export type SearchType = keyof typeof SearchTypes;

/** The kinds of search in the content, in the order shown, with the keys of their label and hint. */
const SEARCH_KINDS: { type: SearchType; label: string; hint: string }[] = [
    { type: SearchTypes.full_text as SearchType, label: 'store.searchWords', hint: 'store.searchWordsHint' },
    { type: SearchTypes.text as SearchType, label: 'store.searchMeaning', hint: 'store.searchMeaningHint' },
    { type: SearchTypes.image as SearchType, label: 'store.searchImages', hint: 'store.searchImagesHint' },
    {
        type: SearchTypes.properties as SearchType,
        label: 'store.searchProperties',
        hint: 'store.searchPropertiesHint',
    },
];
export const ALL_SEARCH_KINDS = SEARCH_KINDS.map((kind) => kind.type);
const LIMITS = [50, 100, 200, 500];
export const DEFAULT_SEARCH_LIMIT = 100;

/** The content settings differ from their defaults (all the kinds, 100 results, no diversity). */
export function contentSearchCustomized(selectedTypes: SearchType[], limit: number, diversify: boolean): boolean {
    return selectedTypes.length !== SEARCH_KINDS.length || limit !== DEFAULT_SEARCH_LIMIT || diversify;
}

interface ContentSearchSettingsProps {
    /** The search field looks in the content: off, the settings show but cannot change. */
    enabled: boolean;
    selectedTypes: SearchType[];
    onToggleType: (type: SearchType, checked: boolean) => void;
    limit: number;
    onLimitChange: (limit: number) => void;
    /** Vary the results of a search by meaning (MMR) rather than return the closest ones only. */
    diversify: boolean;
    onDiversifyChange: (diversify: boolean) => void;
}

/**
 * The settings of a search in the objects' content, under the targets of the search field's menu
 * (`SearchTargetsMenu`): which kinds of search run (words, the meaning of the text, images, properties), the
 * diversity of the results and how many a search by meaning returns. A change applies at once.
 */
export function ContentSearchSettings({
    enabled,
    selectedTypes,
    onToggleType,
    limit,
    onLimitChange,
    diversify,
    onDiversifyChange,
}: ContentSearchSettingsProps) {
    const { t } = useUITranslation();
    // Diversity applies to a search by meaning (text, images, properties), not to a search by words.
    const searchesByMeaning = selectedTypes.some((type) => type !== SearchTypes.full_text);

    return (
        <>
            <DropdownMenuLabel className="px-3 pt-2">{t('store.contentSearchHeading')}</DropdownMenuLabel>
            {SEARCH_KINDS.map((kind) => {
                const checked = selectedTypes.includes(kind.type);
                return (
                    <DropdownMenuCheckboxItem
                        key={kind.type}
                        checked={checked}
                        // At least one kind of search stays on.
                        disabled={!enabled || (checked && selectedTypes.length === 1)}
                        onCheckedChange={(value) => onToggleType(kind.type, value === true)}
                        // Keep the menu open to change several settings.
                        onSelect={(event) => event.preventDefault()}
                        className="items-start px-3 py-2"
                    >
                        <span className="flex flex-col">
                            <span>{t(kind.label)}</span>
                            <span className="text-xs leading-4 text-muted">{t(kind.hint)}</span>
                        </span>
                    </DropdownMenuCheckboxItem>
                );
            })}
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
                checked={diversify}
                disabled={!enabled || !searchesByMeaning}
                onCheckedChange={(value) => onDiversifyChange(value === true)}
                onSelect={(event) => event.preventDefault()}
                className="px-3 py-2"
            >
                {t('store.diversifyResults')}
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="flex flex-col px-3 pt-2">
                <span>{t('store.searchResults')}</span>
                <span className="font-normal">{t('store.searchResultsHint')}</span>
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup value={String(limit)} onValueChange={(value) => onLimitChange(Number(value))}>
                {LIMITS.map((value) => (
                    <DropdownMenuRadioItem
                        key={value}
                        value={String(value)}
                        disabled={!enabled}
                        onSelect={(event) => event.preventDefault()}
                        className="px-3 py-2"
                    >
                        {t('store.searchResultsCount', { count: value })}
                    </DropdownMenuRadioItem>
                ))}
            </DropdownMenuRadioGroup>
        </>
    );
}
