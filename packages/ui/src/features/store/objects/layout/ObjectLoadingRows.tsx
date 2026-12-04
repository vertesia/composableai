import { cn, DataTableCell, type DataTableColumnWidth } from '@vertesia/ui/core';

interface ObjectLoadingRowsProps {
    /** Whether the table has a selection column (an empty cell here). */
    selection: boolean;
    /** The width role of each field column after the object one, in order. */
    fields: DataTableColumnWidth[];
    /** Whether the table ends with the check column of a picker. */
    check: boolean;
    rows?: number;
}

/** The placeholder of a field cell, shaped like what the column holds once loaded. */
const FIELD_PLACEHOLDER: Record<DataTableColumnWidth, string> = {
    icon: 'size-4 rounded-xs',
    status: 'h-5 w-20 rounded-full',
    date: 'h-4 w-20 rounded-xs',
    label: 'h-4 w-3/4 rounded-xs',
};

/**
 * Placeholder rows while a table of objects loads, shaped like its rows (`ObjectCell`): the 16:9 cover, the
 * id, title and description lines, then a pill for the status and a short bar for the other fields. Same
 * cells and spacing as the real rows, so nothing moves when they arrive.
 */
export function ObjectLoadingRows({ selection, fields, check, rows = 6 }: ObjectLoadingRowsProps) {
    return Array.from({ length: rows }, (_, row) => (
        // Placeholder rows have no identity but their position, hence the index keys.
        <tr key={row} data-slot="data-table-row" className="border-b border-border">
            {selection && <DataTableCell />}
            <DataTableCell fill>
                <div className="flex items-start gap-3">
                    <div className="aspect-video w-[120px] shrink-0 animate-pulse rounded-md bg-muted" />
                    <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
                        <div className="h-3 w-48 max-w-full animate-pulse rounded-xs bg-muted" />
                        <div className="h-4 w-2/3 animate-pulse rounded-xs bg-muted" />
                        <div className="h-3 w-1/2 animate-pulse rounded-xs bg-muted" />
                    </div>
                </div>
            </DataTableCell>
            {fields.map((width, index) => (
                // Same: a placeholder column is known by its position only.
                <DataTableCell key={index}>
                    <div className={cn('max-w-full animate-pulse bg-muted', FIELD_PLACEHOLDER[width])} />
                </DataTableCell>
            ))}
            {check && <DataTableCell />}
        </tr>
    ));
}
