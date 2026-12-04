import type { ReactNode } from 'react';

interface PropertyItemProps {
    label: string;
    children: ReactNode;
    /** In a grid of fields (`PropertyList` `columns`), a value that takes a whole row: a nested list, a long text. */
    wide?: boolean;
    /**
     * In a grid of fields, the last one before the whole-row fields (or the very last): it runs to the end of its
     * row, so the rows close.
     */
    last?: boolean;
}

/** One labelled value of a `PropertyList`: the label muted, the value as given, wrapping when long. */
export function PropertyItem({ label, children, wide = false, last = false }: PropertyItemProps) {
    return (
        // The pair stays one unit (a `<div>` a `<dl>` may hold), laid out by the list's grid (`contents`) unless
        // a container places the units itself (in columns).
        <div data-slot="property-item" data-wide={wide || undefined} data-last={last || undefined} className="contents">
            <dt className="truncate text-muted" title={label}>
                {label}
            </dt>
            <dd className="min-w-0 wrap-break-word">{children}</dd>
        </div>
    );
}
