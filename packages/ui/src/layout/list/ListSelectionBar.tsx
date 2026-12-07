import { Button } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { X } from 'lucide-react';
import { Children, type MouseEvent, type ReactNode } from 'react';

/** A button of the bar: light on the dark surface, a lighter shade on hover. */
const BAR_BUTTON =
    'h-8 shrink-0 gap-1.5 rounded-md px-2.5 text-sm font-normal text-tooltips hover:bg-tooltips-foreground/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-tooltips-foreground/60';

interface ListSelectionBarProps {
    /** Accessible name of the bar, e.g. "Selection actions". */
    label: string;
    /** How many items are selected. */
    count: number;
    /** "Select all" when not every item is, as a `ListSelectionAction`; before the actions. */
    selectAll?: ReactNode;
    /** What the user may do with the selection, as `ListSelectionAction`s. */
    children?: ReactNode;
    onClear: () => void;
    /** Accessible name of the clear button, e.g. "Clear selection". */
    clearLabel: string;
}

/**
 * The bar of a multiple selection, for `ListBody`'s `selectionBar`: floating at the bottom of the list,
 * centred on it. It holds how many items are selected, "Select all", every action on them as a visible
 * button, and a button that clears the selection. The page shows it only while items are selected.
 */
export function ListSelectionBar({ label, count, selectAll, children, onClear, clearLabel }: ListSelectionBarProps) {
    const { t } = useUITranslation();
    return (
        <div
            role="toolbar"
            aria-label={label}
            data-slot="selection-bar"
            className="absolute inset-x-0 bottom-4 z-20 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-1 overflow-x-auto rounded-lg bg-tooltips p-1.5 text-tooltips shadow-lg animate-in fade-in-0 slide-in-from-bottom-2"
        >
            <span className="flex shrink-0 items-center gap-1.5 px-2 text-sm" aria-live="polite">
                <span className="rounded-sm bg-tooltips-foreground/15 px-1.5 text-xs leading-5 tabular-nums">
                    {count}
                </span>
                {t('store.selectedLabel')}
            </span>
            {selectAll}
            {Children.toArray(children).length > 0 && <BarSeparator />}
            {children}
            <BarSeparator />
            <Button
                variant="unstyled"
                aria-label={clearLabel}
                className={`${BAR_BUTTON} aspect-square px-0`}
                onClick={onClear}
            >
                <X />
            </Button>
        </div>
    );
}

function BarSeparator() {
    return <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-tooltips-foreground/25" />;
}

interface ListSelectionActionProps {
    children: ReactNode;
    /** Gets the click, whose target is the button (what a list it opens is placed under). */
    onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}

/** A button of a `ListSelectionBar`: its icon, then its name. */
export function ListSelectionAction({ children, onClick }: ListSelectionActionProps) {
    return (
        <Button variant="unstyled" className={BAR_BUTTON} onClick={onClick}>
            {children}
        </Button>
    );
}
