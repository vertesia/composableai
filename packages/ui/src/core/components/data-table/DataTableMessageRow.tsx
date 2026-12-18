import type { ReactNode } from 'react';

interface DataTableMessageRowProps {
    /** The table's number of columns, selection column included. */
    columns: number;
    children: ReactNode;
}

/**
 * A row across the whole `DataTable` for a message, such as "no results". The table then does not scroll sideways,
 * and the message is centred on the width in view rather than on the table's full width.
 */
export function DataTableMessageRow({ columns, children }: DataTableMessageRowProps) {
    return (
        <tr data-slot="data-table-row">
            <td colSpan={columns} className="p-0">
                {/* As wide as the table's frame (`DataTable` is a size container), from its start. */}
                <div data-slot="data-table-message" className="w-[100cqw] px-4 py-8 text-center text-muted">
                    {children}
                </div>
            </td>
        </tr>
    );
}
