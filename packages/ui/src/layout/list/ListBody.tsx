import type { ReactNode } from 'react';

interface ListBodyProps {
    /** The list: a `DataTable`, a grid of cards, an empty state; then a `ListLoadMore` while more rows remain. */
    children: ReactNode;
    /** Floats at the bottom of the list, centred on it (`ListSelectionBar`), shown while items are selected. */
    selectionBar?: ReactNode;
}

/**
 * The scrolling area of a list, under its `ListToolbar`. A table sits in a rounded frame (its sticky header's
 * square background must not cover the corners); cards and empty states with a frame of their own get none.
 * While the selection bar shows, the list keeps room under its last row so the bar never hides it. It scrolls
 * a table both ways itself, so the table's own sideways frame lets go: the sticky header then sticks to the list.
 */
export function ListBody({ children, selectionBar }: ListBodyProps) {
    return (
        <div
            data-slot="list-body"
            className="relative mb-2 flex min-h-0 w-full flex-1 flex-col [&:has([data-slot=data-table])]:overflow-hidden [&:has([data-slot=data-table])]:rounded-md [&:has([data-slot=data-table])]:border [&:has([data-slot=selection-bar])_[data-slot=list-scroll]]:pb-16 [&_[data-slot=data-table-frame]]:overflow-visible"
        >
            {selectionBar}
            {/* [overflow-anchor:none]: the browser must not shift the scroll when rows above are replaced (a sort). */}
            <div data-slot="list-scroll" className="min-h-0 flex-1 overflow-auto [overflow-anchor:none]">
                {children}
            </div>
        </div>
    );
}
