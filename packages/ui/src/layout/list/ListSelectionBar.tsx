import { Button, cn } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { X } from 'lucide-react';
import { Children, createContext, type MouseEvent, type ReactNode, useContext } from 'react';
import { useListSelectionSlot } from './ListSelectionSlot';

/** A button of the bar, by where the bar is: in the list's toolbar (light), or floating (dark). */
const BAR_BUTTON = {
    // Under the pointer, a deeper blue than the bar: its surface with some of the blue ink mixed in (the mixer
    // utilities only lighten).
    toolbar:
        'h-8 shrink-0 gap-1.5 rounded-md px-2.5 text-sm font-normal text-info hover:bg-[color-mix(in_oklab,var(--color-info-background),var(--color-info)_14%)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
    floating:
        'h-8 shrink-0 gap-1.5 rounded-md px-2.5 text-sm font-normal text-tooltips hover:bg-tooltips-foreground/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-tooltips-foreground/60',
};
type BarPlace = keyof typeof BAR_BUTTON;
const BarPlaceContext = createContext<BarPlace>('floating');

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
 * The bar of a multiple selection, for `ListBody`'s `selectionBar`, shown while items are selected. In a
 * `ListLayout` it takes the place of the list's toolbar, as wide: the button that clears the selection, how many
 * items are selected, "Select all", then every action on them as a visible button. Elsewhere it floats at the
 * bottom of the list, centred on it.
 */
export function ListSelectionBar({ label, count, selectAll, children, onClear, clearLabel }: ListSelectionBarProps) {
    const { t } = useUITranslation();
    const place: BarPlace = useListSelectionSlot()?.slot ? 'toolbar' : 'floating';
    const hasActions = Children.toArray(children).length > 0;
    const clear = (
        <Button
            variant="unstyled"
            aria-label={clearLabel}
            className={`${BAR_BUTTON[place]} aspect-square px-0`}
            onClick={onClear}
        >
            <X />
        </Button>
    );

    return (
        <BarPlaceContext.Provider value={place}>
            <div
                role="toolbar"
                aria-label={label}
                data-slot="selection-bar"
                data-place={place}
                className={cn(
                    'flex items-center gap-1 overflow-x-auto',
                    place === 'toolbar'
                        ? 'h-9 w-full rounded-md bg-info px-1 text-info animate-in fade-in-0'
                        : 'absolute inset-x-0 bottom-4 z-20 mx-auto w-fit max-w-[calc(100%-2rem)] rounded-lg bg-tooltips p-1.5 text-tooltips shadow-lg animate-in fade-in-0 slide-in-from-bottom-2',
                )}
            >
                {place === 'toolbar' && clear}
                {place === 'toolbar' ? (
                    <span className="shrink-0 px-2 text-sm font-medium tabular-nums" aria-live="polite">
                        {count} {t('store.selectedLabel')}
                    </span>
                ) : (
                    <span className="flex shrink-0 items-center gap-1.5 px-2 text-sm" aria-live="polite">
                        <span className="rounded-sm bg-tooltips-foreground/15 px-1.5 text-xs leading-5 tabular-nums">
                            {count}
                        </span>
                        {t('store.selectedLabel')}
                    </span>
                )}
                {selectAll}
                {hasActions && <BarSeparator place={place} />}
                {children}
                {place === 'floating' && (
                    <>
                        <BarSeparator place={place} />
                        {clear}
                    </>
                )}
            </div>
        </BarPlaceContext.Provider>
    );
}

function BarSeparator({ place }: { place: BarPlace }) {
    return (
        <span
            aria-hidden="true"
            className={cn(
                'mx-1 h-5 w-px shrink-0',
                place === 'toolbar' ? 'bg-mixer-info/30' : 'bg-tooltips-foreground/25',
            )}
        />
    );
}

interface ListSelectionActionProps {
    children: ReactNode;
    /** Gets the click, whose target is the button (what a list it opens is placed under). */
    onClick: (event: MouseEvent<HTMLButtonElement>) => void;
    /** An action that destroys the items (Delete): red, like the danger button, but with no frame (a ghost). */
    destructive?: boolean;
}

/** A button of a `ListSelectionBar`: its icon, then its name. */
export function ListSelectionAction({ children, onClick, destructive = false }: ListSelectionActionProps) {
    const place = useContext(BarPlaceContext);
    return (
        <Button
            variant="unstyled"
            className={cn(
                BAR_BUTTON[place],
                // In the toolbar, at the far end of the bar, away from the other actions.
                destructive && 'text-destructive hover:bg-destructive',
                destructive && place === 'toolbar' && 'ms-auto',
            )}
            onClick={onClick}
        >
            {children}
        </Button>
    );
}
