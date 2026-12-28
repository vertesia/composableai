import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../libs/utils';
import { VTooltip } from '../shadcn/tooltip';
import { COLUMN_WIDTH_CLASS, type DataTableColumnWidth } from './columnWidth';

export type DataTableSortDirection = 'ascending' | 'descending' | 'none';

interface DataTableSortableHeadProps {
    children: ReactNode;
    /** How the table is sorted on this column. */
    direction: DataTableSortDirection;
    /** Sorts on this column, or reverses the order when it is already the sorted one. */
    onSort: () => void;
    /** Why the column cannot be sorted right now (e.g. results ranked by relevance); disables it. */
    disabledReason?: string;
    /** This column takes the width the other columns leave (with `fill` on its cells): the main column. */
    fill?: boolean;
    /** How wide the column is, by what it holds (see `DataTableColumnWidth`); ignored with `fill`. */
    width?: DataTableColumnWidth;
}

/**
 * A column header of a `DataTable` that sorts the table: its name is a button, followed by an arrow for
 * the current direction (or a faint double arrow, on hover, when the column is not the sorted one). The
 * `<th>` carries `aria-sort`, so screen readers announce the order.
 */
export function DataTableSortableHead({
    children,
    direction,
    onSort,
    disabledReason,
    fill = false,
    width = 'label',
}: DataTableSortableHeadProps) {
    const Icon = direction === 'ascending' ? ArrowUp : direction === 'descending' ? ArrowDown : ArrowUpDown;
    // A raw button: the header's text made clickable, in the header's own type, which Button's base styles would
    // replace. `text-transform: inherit`: a button resets it, and the header's case (a theme may set capitals) must
    // carry.
    const button = (
        <button
            type="button"
            onClick={onSort}
            disabled={!!disabledReason}
            className="group/sort -mx-1 inline-flex cursor-pointer items-center gap-1 rounded-sm px-1 [text-transform:inherit] hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:hover:text-inherit"
        >
            {children}
            <Icon
                aria-hidden="true"
                className={
                    direction === 'none'
                        ? 'size-3.5 opacity-0 group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60'
                        : 'size-3.5'
                }
            />
        </button>
    );
    return (
        <th
            scope="col"
            aria-sort={direction}
            data-slot="data-table-head"
            // The table keeps this column a minimum width (`DataTable`).
            data-fill={fill || undefined}
            className={cn(
                'h-10 whitespace-nowrap px-4 text-start align-middle font-normal text-muted shadow-[inset_0_-1px_0_var(--border)]',
                // The table is laid out from its header: a set width holds, the filling column takes the rest.
                !fill && COLUMN_WIDTH_CLASS[width],
            )}
        >
            {disabledReason ? (
                <VTooltip description={disabledReason} asChild>
                    <span className="inline-flex">{button}</span>
                </VTooltip>
            ) : (
                button
            )}
        </th>
    );
}
