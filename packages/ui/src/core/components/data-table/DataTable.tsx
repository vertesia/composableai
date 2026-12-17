import type { ReactNode } from 'react';

interface DataTableProps {
    children: ReactNode;
}

/**
 * A table of records: one row per item, one column per field. Made of `DataTableHeader`
 * (`DataTableRow` › `DataTableHead`), `DataTableBody` (`DataTableRow` › `DataTableCell`), and for a
 * selectable list `DataTableSelectHead` / `DataTableSelectCell`.
 *
 * The parts style themselves: no `className` to pass. A table that cannot be written with them shows
 * a missing part, not a missing option. The page places it (in a scrolling box, the header sticks).
 *
 * Narrower than its minimum width, the table scrolls sideways in its own frame, never the page or the column
 * around it (an object page's section with a panel open). A list body, which scrolls both ways itself, lets the
 * frame go so the header keeps sticking to it.
 *
 * A table showing only a message (no results, an error) does not scroll sideways: there is nothing to scroll to, and
 * the message is centred on the width in view (`DataTableMessageRow`).
 *
 * Laid out from its header (`table-layout: fixed`): each header sets its column's width by what it holds,
 * the main column (`fill`) takes the rest, and no row loaded or sorted can move the columns.
 *
 * Replaces `Table` / `THead` / `TBody` / `TR`, which style their cells from the root and cannot be
 * mixed with these parts.
 */
export function DataTable({ children }: DataTableProps) {
    return (
        // A container: a message row takes the frame's width (`cqw`), not the table's.
        <div
            data-slot="data-table-frame"
            className="@container max-w-full overflow-x-auto [&:has([data-slot=data-table-message])]:overflow-x-hidden"
        >
            <table
                data-slot="data-table"
                className={
                    // Row selection boxes show on row hover or focus, and all of them while any is ticked.
                    // min-w: the main column never shrinks to nothing; a narrower box scrolls the table sideways.
                    'w-full min-w-[54rem] table-fixed border-collapse text-sm [&:has([data-slot=row-select]:checked)_[data-slot=row-select]]:opacity-100'
                }
            >
                {children}
            </table>
        </div>
    );
}
