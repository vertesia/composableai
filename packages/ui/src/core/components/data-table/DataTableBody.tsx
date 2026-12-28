import type { ReactNode } from 'react';

interface DataTableBodyProps {
    /** `DataTableRow`s, placeholder rows while loading, or a `DataTableMessageRow`. */
    children: ReactNode;
}

/** The rows of a `DataTable`. */
export function DataTableBody({ children }: DataTableBodyProps) {
    return <tbody data-slot="data-table-body">{children}</tbody>;
}
