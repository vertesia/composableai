import { cn, DataTableCell, type DataTableColumnWidth } from '@vertesia/ui/core';

interface ItemLoadingRowsProps {
    /** What the items' media is (see `ItemCell`): a 16:9 cover, or a pile of covers; none for rows without one. */
    media?: 'cover' | 'stack';
    /** Whether the table has a selection column (an empty cell here). */
    selection: boolean;
    /** The width role of each field column after the item one, in order. */
    fields: DataTableColumnWidth[];
    /** Whether the table ends with the check column of a picker. */
    check?: boolean;
    rows?: number;
}

/** The placeholder of a field cell, shaped like what the column holds once loaded. */
const FIELD_PLACEHOLDER: Record<DataTableColumnWidth, string> = {
    icon: 'size-4 rounded-xs',
    // An icon button's glyph.
    action: 'size-4 rounded-xs',
    status: 'h-5 w-20 rounded-full',
    date: 'h-4 w-20 rounded-xs',
    change: 'h-4 w-28 rounded-xs',
    // An avatar's circle.
    person: 'size-6 rounded-full',
    keyword: 'h-4 w-14 rounded-xs',
    count: 'h-4 w-10 rounded-xs',
    // i18n-ok: class names
    label: 'h-4 w-3/4 rounded-xs',
};

const MEDIA_PLACEHOLDER = {
    // An object's cover (`ObjectCell`): 80px wide, 16:9.
    cover: 'aspect-video w-[80px] rounded-md',
    // The outline of a pile of covers (`ObjectCoverStack`).
    stack: 'h-[51px] w-[83px] rounded-md',
};

/**
 * Placeholder rows while a table of items loads, shaped like its rows (`ItemCell`): the media, the id, title
 * and description lines, then a pill for a status and a short bar for the other fields. Same cells and
 * spacing as the real rows, so nothing moves when they arrive. Object and collection rows (`cover`, `stack`)
 * show no description, so their placeholder has none either.
 */
export function ItemLoadingRows({ media, selection, fields, check = false, rows = 6 }: ItemLoadingRowsProps) {
    return Array.from({ length: rows }, (_, row) => (
        // Placeholder rows have no identity but their position, hence the index keys.
        <tr key={row} data-slot="data-table-row" className="border-b border-border">
            {selection && <DataTableCell />}
            <DataTableCell fill>
                <div className="flex items-start gap-3">
                    {media && <div className={cn('shrink-0 animate-pulse bg-muted', MEDIA_PLACEHOLDER[media])} />}
                    <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
                        <div className="h-3 w-48 max-w-full animate-pulse rounded-xs bg-muted" />
                        <div className="h-4 w-2/3 animate-pulse rounded-xs bg-muted" />
                        {!media && <div className="h-3 w-1/2 animate-pulse rounded-xs bg-muted" />}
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
