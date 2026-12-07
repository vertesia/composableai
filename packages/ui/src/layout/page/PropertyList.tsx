import type { ReactNode } from 'react';

interface PropertyListProps {
    /** `PropertyItem`s. */
    children: ReactNode;
    /**
     * Lays the values out as a grid of fields, for a wide area (the object page): 2 columns, 3 when the list
     * is wider than 48rem, 4 beyond 72rem. Each field shows its label above its value; thin lines run between
     * the columns and between the rows, like a table's (none on the outer edges); the last field runs to the
     * end of its row. A field holding a nested list or a long text takes a whole row: give those last, so the
     * rows above stay full.
     */
    columns?: boolean;
}

const LIST_CLASSES = [
    'grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm leading-5',
    // A line that opens an editor (`onEdit`) is a box across both columns, a subgrid so they stay aligned with the
    // other lines; its light, rounded, runs a little past the text (-mx-2 px-2, -my-1 py-1). Not in a grid of fields:
    // there the field's borders are the lines between fields, which a radius would bend.
    '[&>[data-editable]]:rounded-md [&>[data-editable]]:col-span-2 [&>[data-editable]]:-mx-2 [&>[data-editable]]:-my-1 [&>[data-editable]]:grid [&>[data-editable]]:grid-cols-subgrid [&>[data-editable]]:px-2 [&>[data-editable]]:py-1',
].join(' ');

const GRID_CLASSES = [
    // No gaps: the lines between fields run unbroken, like a table's; the padding of each field spaces them.
    'grid grid-cols-2 text-sm leading-5 @3xl:grid-cols-3 @6xl:grid-cols-4',
    // Each field: its label above its value, a line on its left and one above it, 12px within.
    '[&>[data-slot=property-item]]:flex [&>[data-slot=property-item]]:min-w-0 [&>[data-slot=property-item]]:flex-col [&>[data-slot=property-item]]:gap-1 [&>[data-slot=property-item]]:border-s [&>[data-slot=property-item]]:border-t [&>[data-slot=property-item]]:border-border [&>[data-slot=property-item]]:px-4 [&>[data-slot=property-item]]:py-3',
    // In 2 columns: no line before the first field of a row, nor above the first row (both keep their padding, as
    // the other fields); the last column ends flush.
    '[&>[data-slot=property-item]:nth-child(2n+1)]:border-s-0 [&>[data-slot=property-item]:nth-child(2n)]:pe-0 [&>[data-slot=property-item]:nth-child(-n+2)]:border-t-0',
    // In 3 columns: the same, every third field (the 2-column rules undone first).
    '@3xl:[&>[data-slot=property-item]:nth-child(2n+1)]:border-s @3xl:[&>[data-slot=property-item]:nth-child(2n)]:pe-4 @3xl:[&>[data-slot=property-item]:nth-child(-n+2)]:border-t',
    '@3xl:[&>[data-slot=property-item]:nth-child(3n+1)]:border-s-0 @3xl:[&>[data-slot=property-item]:nth-child(3n)]:pe-0 @3xl:[&>[data-slot=property-item]:nth-child(-n+3)]:border-t-0',
    // In 4 columns: every fourth field (the 3-column rules undone first).
    '@6xl:[&>[data-slot=property-item]:nth-child(3n+1)]:border-s @6xl:[&>[data-slot=property-item]:nth-child(3n)]:pe-4 @6xl:[&>[data-slot=property-item]:nth-child(-n+3)]:border-t',
    '@6xl:[&>[data-slot=property-item]:nth-child(4n+1)]:border-s-0 @6xl:[&>[data-slot=property-item]:nth-child(4n)]:pe-0 @6xl:[&>[data-slot=property-item]:nth-child(-n+4)]:border-t-0',
    // The last field before the whole-row ones (`last`) runs to the end of its row, so the rows close and no
    // hole is left: it spans the cells left, known from its place in the row (`col-end-[-1]` alone would move it
    // to the last cell).
    '[&>[data-slot=property-item][data-last]]:pe-0 [&>[data-slot=property-item][data-last]:nth-child(2n+1)]:col-span-2',
    '@3xl:[&>[data-slot=property-item][data-last]:nth-child(3n+1)]:col-span-3 @3xl:[&>[data-slot=property-item][data-last]:nth-child(3n+2)]:col-span-2 @3xl:[&>[data-slot=property-item][data-last]:nth-child(3n)]:col-span-1',
    '@6xl:[&>[data-slot=property-item][data-last]:nth-child(4n+1)]:col-span-4 @6xl:[&>[data-slot=property-item][data-last]:nth-child(4n+2)]:col-span-3 @6xl:[&>[data-slot=property-item][data-last]:nth-child(4n+3)]:col-span-2 @6xl:[&>[data-slot=property-item][data-last]:nth-child(4n)]:col-span-1',
    // A whole-row field (`wide`: a nested list, a long text): a line above it, none on its left.
    '[&>[data-slot=property-item][data-wide]]:col-span-full! [&>[data-slot=property-item][data-wide]]:border-s-0 [&>[data-slot=property-item][data-wide]]:px-0',
].join(' ');

/**
 * Labelled values, one per line: the label in a fixed column on the left, the value on the right.
 * A `<dl>`, so each label names its value for screen readers. Long values wrap; they are never cut.
 * With `columns`, a grid of fields instead (see the prop).
 */
export function PropertyList({ children, columns = false }: PropertyListProps) {
    const list = (
        <dl data-slot="property-list" className={columns ? GRID_CLASSES : LIST_CLASSES}>
            {children}
        </dl>
    );
    // The number of columns follows the list's own width (a container), not the window's.
    return columns ? <div className="@container">{list}</div> : list;
}
