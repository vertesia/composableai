import type { ReactNode } from 'react';

interface ListToolbarProps {
    /** The search field, the scope and the filters, in that order; a `FilterBar` among them takes its own row. */
    children: ReactNode;
    /** On the right: the count, then the list's own buttons (refresh, display). */
    actions?: ReactNode;
}

/**
 * The bar above a list, sticking to the top while the list scrolls. The search and filters take the room the
 * actions leave, and wrap under each other on a narrow page; the chips of active filters (`FilterBar`) go
 * on their own row under them.
 */
export function ListToolbar({ children, actions }: ListToolbarProps) {
    return (
        <div
            data-slot="list-toolbar"
            className="sticky top-0 z-10 flex items-start justify-between gap-4 bg-background py-2"
        >
            {/* The search field grows up to its maximum width and only shrinks when the filters need the room. */}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 [&>[data-slot=filter-bar]]:basis-full">
                {children}
            </div>
            {/* Same 8px spacing as the filters on the left. */}
            {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
    );
}
