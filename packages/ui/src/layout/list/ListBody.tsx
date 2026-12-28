import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useListSelectionSlot } from './ListSelectionSlot';

interface ListBodyProps {
    /** The list: a `DataTable`, a grid of cards, an empty state; then a `ListLoadMore` while more rows remain. */
    children: ReactNode;
    /**
     * The selection bar (`ListSelectionBar`), shown while items are selected: in place of the list's toolbar inside a
     * `ListLayout`, else floating at the bottom of the list.
     */
    selectionBar?: ReactNode;
}

/**
 * The scrolling area of a list, under its `ListToolbar`. A table sits in a rounded frame (its sticky header's
 * square background must not cover the corners); cards and empty states with a frame of their own get none.
 * A floating selection bar keeps room under the last row so it never hides it. It scrolls a table both ways
 * itself, so the table's own sideways frame lets go: the sticky header then sticks to the list.
 */
export function ListBody({ children, selectionBar }: ListBodyProps) {
    const slot = useListSelectionSlot()?.slot;
    return (
        <div
            data-slot="list-body"
            className="relative mb-2 flex min-h-0 w-full flex-1 flex-col [&:has([data-slot=data-table])]:overflow-hidden [&:has([data-slot=data-table])]:rounded-md [&:has([data-slot=data-table])]:border [&:has([data-slot=selection-bar])_[data-slot=list-scroll]]:pb-16 [&_[data-slot=data-table-frame]]:overflow-visible"
        >
            {/* Rendered in the toolbar's slot when there is one: React still treats it as part of this list. */}
            {slot ? selectionBar && createPortal(selectionBar, slot) : selectionBar}
            {/* [overflow-anchor:none]: the browser must not shift the scroll when rows above are replaced (a sort). */}
            <div data-slot="list-scroll" className="min-h-0 flex-1 overflow-auto [overflow-anchor:none]">
                {children}
            </div>
        </div>
    );
}
