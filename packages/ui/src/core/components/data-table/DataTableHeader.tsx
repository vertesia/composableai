import type { ReactNode } from 'react';

interface DataTableHeaderProps {
    /** One `DataTableRow` of `DataTableHead`s. */
    children: ReactNode;
}

/**
 * The column headers of a `DataTable`. Sticks to the top of the box that scrolls the table, with a
 * line under it (drawn inside the cells: a border on a sticky row scrolls away with the body).
 */
export function DataTableHeader({ children }: DataTableHeaderProps) {
    return (
        <thead data-slot="data-table-header" className="sticky top-0 z-10 bg-background">
            {children}
        </thead>
    );
}
