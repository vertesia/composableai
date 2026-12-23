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
    /** Where the list looks (this project, shared content): a menu joined to the field's start, one block with it. */
    scope?: ReactNode;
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
    scope,
}: ListSearchFieldProps) {
    const { t } = useUITranslation();
    const change = (next: string) => {
        onChange(next);
        if (value && !next) onClear?.();
    };
    return (
        // At most 24rem (28rem with a scope): room for the filters beside it, which write their values.
        <div
            data-slot="search-field"
            className={cn('flex w-full flex-1 items-center', scope ? 'min-w-80 max-w-md' : 'min-w-64 max-w-sm')}
        >
            {scope && (
                // Joined to the field: square on its end, over the field's border, above it while focused or open.
                // A long scope gives way to the field: its label is cut, the field keeps its minimum width.
                <div
                    data-slot="search-scope"
                    className="relative -me-px flex min-w-0 shrink [&_button]:max-w-full [&_button]:min-w-0 [&_button]:shrink [&_button]:rounded-e-none [&_button:focus-visible]:z-10 [&_button[data-state=open]]:z-10"
                >
                    {scope}
                </div>
            )}
            <div
                className={cn(
                    // Never narrower than the input: it would run under the search button.
                    'relative min-w-[200px] flex-1',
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
                    className={cn(
                        'h-9 min-w-[200px] rounded-e-none focus-visible:border-primary focus-visible:ring-0',
                        scope && 'rounded-s-none',
                    )}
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
