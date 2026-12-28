import { type ReactNode, useLayoutEffect, useRef } from 'react';

interface DataTableProps {
    children: ReactNode;
}

/** The narrowest the main column (`fill`) gets, in rem: below it, the table scrolls sideways instead. */
const MAIN_COLUMN_MIN_REM = 16;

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
 * frame go so the header keeps sticking to it. The minimum is 54rem, or more when the columns of set widths leave
 * the main column less than 16rem (a table of many columns, in a side panel).
 *
 * A table showing only a message (no results, an error) does not scroll sideways: there is nothing to scroll to, and
 * the message is centred on the width in view (`DataTableMessageRow`).
 *
 * Laid out from its header (`table-layout: fixed`): each header sets its column's width by what it holds,
 * the main column (`fill`) takes the rest, or at most its `percent` of the table, and no row loaded or sorted can move
 * the columns.
 *
 * Replaces `Table` / `THead` / `TBody` / `TR`, which style their cells from the root and cannot be
 * mixed with these parts.
 */
export function DataTable({ children }: DataTableProps) {
    const tableRef = useRef<HTMLTableElement>(null);

    // With the columns of set widths adding up past the minimum, the main column would shrink to nothing and its
    // header run into the next one: the minimum grows to keep it readable. Measured, as the widths are in rem
    // (which shorter screens scale down); again after every render (columns shown or hidden) and on resize.
    useLayoutEffect(() => {
        const table = tableRef.current;
        if (!table) return;
        const fit = () => {
            const heads = Array.from(table.querySelectorAll<HTMLElement>(':scope > thead > tr > th'));
            const main = heads.find((head) => head.dataset.fill !== undefined);
            if (!main) {
                table.style.minWidth = '';
                return;
            }
            if (main.dataset.percent) {
                // At its full share, the main column is wide enough, and the others may be wider than their set
                // widths: only when they squeeze it below its share do they measure what they need.
                table.style.minWidth = '';
                if (main.offsetWidth >= Math.floor((table.offsetWidth * Number(main.dataset.percent)) / 100)) return;
            }
            const setWidths = heads
                .filter((head) => head.dataset.fill === undefined)
                .reduce((sum, head) => sum + head.offsetWidth, 0);
            table.style.minWidth = `max(54rem, ${setWidths}px + ${MAIN_COLUMN_MIN_REM}rem)`;
        };
        fit();
        window.addEventListener('resize', fit);
        return () => window.removeEventListener('resize', fit);
    });

    return (
        // A container: a message row takes the frame's width (`cqw`), not the table's.
        <div
            data-slot="data-table-frame"
            className="@container max-w-full overflow-x-auto [&:has([data-slot=data-table-message])]:overflow-x-hidden"
        >
            <table
                ref={tableRef}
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
