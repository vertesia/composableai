import { SearchTypes } from '@vertesia/common';
import {
    Button,
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Settings } from 'lucide-react';

type SearchType = keyof typeof SearchTypes;

/** The kinds of search, in the order shown, with the keys of their label and hint. */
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
const LIMITS = [50, 100, 200, 500];
const DEFAULT_LIMIT = 100;

interface SearchSettingsMenuProps {
    selectedTypes: SearchType[];
    onToggleType: (type: SearchType, checked: boolean) => void;
    limit: number;
    onLimitChange: (limit: number) => void;
    /** Vary the results of a search by meaning (MMR) rather than return the closest ones only. */
    diversify: boolean;
    onDiversifyChange: (diversify: boolean) => void;
    onReset: () => void;
}

/**
 * The settings of the search field, in a menu on its gear button: which kinds of search run (words, the
 * meaning of the text, images, properties) and how many results a search by meaning returns. A change
 * applies at once. The gear shows a dot while the settings differ from the defaults.
 */
export function SearchSettingsMenu({
    selectedTypes,
    onToggleType,
    limit,
    onLimitChange,
    diversify,
    onDiversifyChange,
    onReset,
}: SearchSettingsMenuProps) {
    const { t } = useUITranslation();
    const customized = selectedTypes.length !== SEARCH_KINDS.length || limit !== DEFAULT_LIMIT || diversify;
    // Diversity applies to a search by meaning (text, images, properties), not to a search by words.
    const searchesByMeaning = selectedTypes.some((type) => type !== SearchTypes.full_text);

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                {/* aria-label, not title: a title wraps the button in a tooltip, which keeps the menu from opening. */}
                <Button
                    variant="ghost"
                    aria-label={t('store.semanticSearchSettings')}
                    className="absolute inset-e-1 top-1/2 size-7 -translate-y-1/2 p-0"
                >
                    <Settings />
                    {customized && (
                        <>
                            <span
                                aria-hidden="true"
                                className="absolute inset-e-1 top-1 size-1.5 rounded-full bg-primary"
                            />
                            <span className="sr-only">{t('store.searchSettingsCustomized')}</span>
                        </>
                    )}
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={8} className="w-80 p-1">
                <DropdownMenuLabel className="px-3 pt-2">{t('layout.searchByHeading')}</DropdownMenuLabel>
                {SEARCH_KINDS.map((kind) => {
                    const checked = selectedTypes.includes(kind.type);
                    return (
                        <DropdownMenuCheckboxItem
                            key={kind.type}
                            checked={checked}
                            // At least one kind of search stays on.
                            disabled={checked && selectedTypes.length === 1}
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
                    disabled={!searchesByMeaning}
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
                            onSelect={(event) => event.preventDefault()}
                            className="px-3 py-2"
                        >
                            {t('store.searchResultsCount', { count: value })}
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
                {customized && (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={onReset} className="px-3 py-2 text-info">
                            {t('store.searchResetDefaults')}
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
