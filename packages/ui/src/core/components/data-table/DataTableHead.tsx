import type { ReactNode } from 'react';
import { cn } from '../libs/utils';
import { COLUMN_WIDTH_CLASS, type DataTableColumnWidth } from './columnWidth';

interface DataTableHeadProps {
    children?: ReactNode;
    /** This column takes the width the other columns leave (with `fill` on its cells): the main column. */
    fill?: boolean;
    /** How wide the column is, by what it holds (see `DataTableColumnWidth`); ignored with `fill`. */
    width?: DataTableColumnWidth;
    /**
     * The column's share of the table instead, in percent: less when the columns of set widths need the room. On the
     * main column (with `fill`) it is a maximum, and the columns of set widths widen to share the rest.
     */
    percent?: number;
}

/** A column header of a `DataTable` (`<th scope="col">`): the field's name, muted, on one line. */
export function DataTableHead({ children, fill = false, width = 'label', percent }: DataTableHeadProps) {
    return (
        <th
            scope="col"
            data-slot="data-table-head"
            // The table keeps this column a minimum width (`DataTable`).
            data-fill={fill || undefined}
            data-percent={percent}
            style={percent === undefined ? undefined : { width: `${percent}%` }}
            className={cn(
                'h-10 whitespace-nowrap px-4 text-start align-middle font-normal text-muted shadow-[inset_0_-1px_0_var(--border)]',
                // The table is laid out from its header: a set width holds, the filling column takes the rest.
                !fill && percent === undefined && COLUMN_WIDTH_CLASS[width],
            )}
        >
            {children}
        </th>
    );
}
