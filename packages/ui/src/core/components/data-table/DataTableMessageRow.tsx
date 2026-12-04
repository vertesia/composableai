import type { ReactNode } from 'react';

interface DataTableMessageRowProps {
    /** The table's number of columns, selection column included. */
    columns: number;
    children: ReactNode;
}

/** A row across the whole `DataTable` for a message, such as "no results". */
export function DataTableMessageRow({ columns, children }: DataTableMessageRowProps) {
    return (
        <tr data-slot="data-table-row">
            <td colSpan={columns} className="px-4 py-8 text-center text-muted">
                {children}
            </td>
        </tr>
    );
}
