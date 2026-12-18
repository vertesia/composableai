import { type MouseEvent, type ReactNode, useEffect, useRef } from 'react';
import { cn } from '../libs/utils';

interface DataTableRowProps {
    children: ReactNode;
    /** The row's item is open elsewhere (in a preview panel, for example). */
    selected?: boolean;
    /** The row's item is the current choice of a picker. */
    highlighted?: boolean;
    /** Makes the whole row clickable (pointer only: give the row a link or button for the keyboard). */
    onClick?: (event: MouseEvent<HTMLTableRowElement>) => void;
}

/**
 * A row of a `DataTable`, in its header or its body. Body rows are separated by a line, react to hover when they
 * do something (`onClick`), and show when they are selected or highlighted; a row that becomes selected scrolls
 * into view.
 */
export function DataTableRow({ children, selected, highlighted, onClick }: DataTableRowProps) {
    const ref = useRef<HTMLTableRowElement>(null);
    // A row that becomes selected (a click, the arrow keys) scrolls into view if it is out of it. Only on
    // that change: a row created already selected (the table rebuilding its rows) must not move the list.
    const wasSelected = useRef(selected);
    useEffect(() => {
        if (selected && !wasSelected.current) ref.current?.scrollIntoView?.({ block: 'nearest' });
        wasSelected.current = selected;
    }, [selected]);

    return (
        <tr
            ref={ref}
            data-slot="data-table-row"
            data-state={selected ? 'selected' : undefined}
            data-highlighted={highlighted || undefined}
            onClick={onClick}
            className={cn(
                'group',
                '[tbody>&]:border-b [tbody>&]:border-border [tbody>&]:last:border-b-0',
                // Only a row that does something reacts to hover: a read-only row lit up would look clickable.
                onClick && '[tbody>&:not([data-state=selected])]:hover:bg-mixer-muted/50',
                // Selected (open in a preview): a very light blue, which stays distinct from the grey of hover
                // (hover leaves a selected row alone: the row just clicked is under the pointer).
                'data-[state=selected]:bg-info data-[highlighted]:bg-info',
                onClick && 'cursor-pointer',
            )}
        >
            {children}
        </tr>
    );
}
