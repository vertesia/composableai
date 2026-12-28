/**
 * The width of a `DataTable` column, named by what it holds. The table is laid out from its header
 * (`table-layout: fixed`): a column given a width keeps it whatever rows are loaded, and the column left
 * without one (the main one, `fill`) takes the rest. Content wider than its column is cut with an ellipsis.
 */
export type DataTableColumnWidth =
    /** A box or an icon alone (selection, check). */
    | 'icon'
    /** A row's action: one icon button (size xs), last in the row. */
    | 'action'
    /** A status pill. */
    | 'status'
    /** A date ("3 weeks ago", "Nov 13, 2026"). */
    | 'date'
    /** A change: who made it (an avatar) and when ("3 weeks ago"). */
    | 'change'
    /** Who did something: an avatar alone (its name on hover), aligned from row to row. */
    | 'person'
    /** One short word from a closed list ("Static", "Dynamic"). */
    | 'keyword'
    /** A number of things ("1,204"). */
    | 'count'
    /** A short label: a type, a name, a short value. The default for a column that does not fill. */
    | 'label';

export const COLUMN_WIDTH_CLASS: Record<DataTableColumnWidth, string> = {
    icon: 'w-10',
    action: 'w-16',
    status: 'w-36',
    date: 'w-32',
    change: 'w-44',
    person: 'w-16',
    keyword: 'w-28',
    count: 'w-28',
    label: 'w-48',
};
