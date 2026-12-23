import type { ReactNode } from 'react';
import { cn } from '../libs/utils';

interface DataTableCellProps {
    children?: ReactNode;
    /**
     * This cell's column takes the width the other columns leave, and its content is cut at the column's
     * edge (truncate) instead of widening the table. One per row: the main column (an object's title).
     */
    fill?: boolean;
}

/**
 * A cell of a `DataTable` body: the same gutter as the column header, content at the top. In a row made
 * taller by one cell (a cover, two lines), every value starts on the first line, as a reader scans it.
 * Content that needs a layout (a value with actions, an icon and a label) brings its own inner element:
 * the cell stays a table cell, so the columns stay aligned.
 *
 * Its content can show controls on hover of the cell with `group-hover/field:` (quick filter, copy).
 */
export function DataTableCell({ children, fill = false }: DataTableCellProps) {
    return (
        <td
            data-slot="data-table-cell"
            className={cn(
                // Clipped to its column (fixed widths): one-line content is cut with an ellipsis.
                'group/field overflow-hidden text-ellipsis whitespace-nowrap px-4 py-3.5 align-top leading-5',
                // max-w-0: the content never widens the column beyond the room the other columns leave.
                fill && 'max-w-0',
            )}
        >
            {children}
        </td>
    );
}
