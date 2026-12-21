import { type ReactNode, useRef } from 'react';
import { useListSelectionSlot } from './ListSelectionSlot';
import { useFitFilterButtons } from './useFitFilterButtons.js';

interface ListToolbarProps {
    /** The search field, the scope and the filters, in that order; a `FilterBar` among them takes its own row. */
    children: ReactNode;
    /** On the right: the count, then the list's own buttons (refresh, display). */
    actions?: ReactNode;
}

/**
 * The bar above a list, sticking to the top while the list scrolls. The search and filters take the room the
 * actions leave, and wrap under each other on a narrow page; the chips of active filters (`FilterBar`) go
 * on their own row under them. The filter buttons that do not fit on the line go into the Filter menu, the last ones
 * first (`useFitFilterButtons`), their values then shown as chips; they come back when the room does.
 *
 * While items are selected, the list's selection bar takes its place (in `ListLayout`): the search, the filters and
 * the actions are hidden, not unmounted, so they come back as they were when the selection is cleared.
 */
export function ListToolbar({ children, actions }: ListToolbarProps) {
    const selection = useListSelectionSlot();
    const rowRef = useRef<HTMLDivElement>(null);
    useFitFilterButtons(rowRef);
    return (
        <div
            data-slot="list-toolbar"
            className="sticky top-0 z-10 flex items-start justify-between gap-4 bg-background py-2 [&:has([data-slot=selection-bar])>:not([data-slot=selection-slot])]:hidden"
        >
            {/* The search field grows up to its maximum width and only shrinks when the filters need the room. */}
            <div
                ref={rowRef}
                className="flex min-w-0 flex-1 flex-wrap items-center gap-2 [&>[data-slot=filter-bar]]:basis-full"
            >
                {children}
            </div>
            {/* Same 8px spacing as the filters on the left. */}
            {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
            {/* Where the selection bar shows; takes no room while empty. */}
            {selection && (
                <div ref={selection.setSlot} data-slot="selection-slot" className="min-w-0 flex-1 empty:hidden" />
            )}
        </div>
    );
}
