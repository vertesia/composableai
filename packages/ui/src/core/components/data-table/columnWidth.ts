/**
 * The width of a `DataTable` column, named by what it holds. The table is laid out from its header
 * (`table-layout: fixed`): a column given a width keeps it whatever rows are loaded, and the column left
 * without one (the main one, `fill`) takes the rest. Content wider than its column is cut with an ellipsis.
 */
export type DataTableColumnWidth =
    /** A box or an icon alone (selection, check). */
    | 'icon'
    /** A status pill. */
    | 'status'
    /** A date ("3 weeks ago", "Nov 13, 2026"). */
    | 'date'
    /** A short label: a type, a name, a short value. The default for a column that does not fill. */
    | 'label';

export const COLUMN_WIDTH_CLASS: Record<DataTableColumnWidth, string> = {
    icon: 'w-10',
    status: 'w-36',
    date: 'w-32',
    label: 'w-48',
};
