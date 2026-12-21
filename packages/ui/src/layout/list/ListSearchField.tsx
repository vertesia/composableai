import { Button, cn, Input } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Loader2, Search } from 'lucide-react';
import type { ReactNode } from 'react';

interface ListSearchFieldProps {
    value: string;
    /** Each change of the text. Typing does not search: Enter or the search button does (`onSubmit`). */
    onChange: (value: string) => void;
    /** Searches the text typed: Enter in the field, or the search button. */
    onSubmit: () => void;
    /** The user emptied the field (typing or its clear button): the list goes back to all its items. */
    onClear?: () => void;
    /** What to type, in the empty field ("Search by name"). */
    placeholder: string;
    /** A search is running: the button shows a spinner and waits. */
    isLoading?: boolean;
    /** The search button cannot search the text typed (the project has no embeddings yet). */
    submitDisabled?: boolean;
    /** A button inside the field, at its end (the settings of a search by meaning). */
    settings?: ReactNode;
}

/**
 * The search field of a list, first in its `ListToolbar`: one control, the field with its clear button (and
 * `settings`) inside, and the search button attached on its end. Every list searches the same way: on Enter or
 * the button, never while typing; emptying the field shows every item again.
 *
 * Grows up to its maximum width; below its minimum, the filters next to it wrap to the next line instead.
 */
export function ListSearchField({
    value,
    onChange,
    onSubmit,
    onClear,
    placeholder,
    isLoading = false,
    submitDisabled = false,
    settings,
}: ListSearchFieldProps) {
    const { t } = useUITranslation();
    const change = (next: string) => {
        onChange(next);
        if (value && !next) onClear?.();
    };
    return (
        // At most 24rem: room for the filters beside it, which write their values.
        <div data-slot="search-field" className="flex w-full max-w-sm min-w-64 flex-1 items-center">
            <div
                className={cn(
                    'relative min-w-0 flex-1',
                    // Room for the settings button, and for the input's clear button next to it once there is text.
                    settings
                        ? cn(value ? '[&_input]:pe-16' : '[&_input]:pe-10', '[&_[data-action=clear]]:inset-e-8')
                        : value && '[&_input]:pe-9',
                )}
            >
                <Input
                    placeholder={placeholder}
                    aria-label={t('store.search')}
                    value={value}
                    onChange={change}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') onSubmit();
                    }}
                    // Focused, the field's own border turns blue (no second line inside it): it joins the search
                    // button, of the same blue.
                    className="h-9 min-w-[200px] rounded-e-none focus-visible:border-primary focus-visible:ring-0"
                />
                {settings}
            </div>
            <Button
                onClick={onSubmit}
                isDisabled={submitDisabled || isLoading}
                aria-label={t('store.search')}
                className="h-9 w-9 shrink-0 rounded-s-none px-0"
            >
                {isLoading ? <Loader2 className="animate-spin" /> : <Search />}
            </Button>
        </div>
    );
}
