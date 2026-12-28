import { type ChangeEvent, useEffect, useRef } from 'react';

interface DataTableSelectHeadProps {
    /** Every row is ticked. */
    checked: boolean;
    /** Some rows, not all, are ticked. */
    indeterminate?: boolean;
    onChange: (event: ChangeEvent<HTMLInputElement>) => void;
    /** Accessible name, e.g. "Select all". */
    label: string;
}

/** The header cell of the selection column of a `DataTable`: ticks or clears every row. */
export function DataTableSelectHead({ checked, indeterminate = false, onChange, label }: DataTableSelectHeadProps) {
    const ref = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (ref.current) ref.current.indeterminate = indeterminate;
    }, [indeterminate]);

    return (
        <th scope="col" className="h-10 w-10 ps-4 pe-0 align-middle shadow-[inset_0_-1px_0_var(--border)]">
            <input
                ref={ref}
                type="checkbox"
                aria-label={label}
                checked={checked}
                onChange={onChange}
                className={CHECKBOX}
            />
        </th>
    );
}

interface DataTableSelectCellProps {
    checked: boolean;
    /**
     * The native change event: its `nativeEvent.shiftKey` tells a shift-click, for range selection.
     * That is why this is a native checkbox and not the Radix `Checkbox`, which gives no event.
     */
    onChange: (event: ChangeEvent<HTMLInputElement>) => void;
    /** Accessible name naming the row's item, e.g. "Select parus-major.jpg". */
    label: string;
}

/**
 * The selection cell of a `DataTable` row. The box shows on row hover and on keyboard focus, and
 * stays visible when ticked; once any row is ticked, every box shows (`DataTable`). It is hidden with
 * opacity, not `display`, so it stays reachable with Tab. Clicking it does not click the row.
 */
export function DataTableSelectCell({ checked, onChange, label }: DataTableSelectCellProps) {
    return (
        // biome-ignore lint/a11y/useKeyWithClickEvents: stops a click on the box from also activating the row; the box itself handles the keyboard.
        <td className="ps-4 pe-0 pt-4 align-top" onClick={(event) => event.stopPropagation()}>
            <input
                type="checkbox"
                data-slot="row-select"
                aria-label={label}
                checked={checked}
                onChange={onChange}
                className={`${CHECKBOX} opacity-0 group-hover:opacity-100 focus-visible:opacity-100 checked:opacity-100`}
            />
        </td>
    );
}

const CHECKBOX = 'block size-4 cursor-pointer accent-primary';
