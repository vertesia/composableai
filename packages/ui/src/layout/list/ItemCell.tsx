import { DataTableCell } from '@vertesia/ui/core';
import type { ReactNode } from 'react';
import { CopyableId } from './CopyableId.js';

interface ItemCellProps {
    /** What the item looks like, on the left: a cover, an icon on a tile. Sized by itself. None for an item without a
     *  look (a run): the id and title then start the cell. */
    media?: ReactNode;
    id: string;
    /** The item's full page: its id links to it. */
    href?: string;
    /** `href` is a path of the whole app, not of the module the list is in (a run's page, from the store). */
    topLevelNav?: boolean;
    title: string;
    /** One line under the title, cut with "…" (the full text on hover). */
    description?: string;
    /** What a click on the row does; the title then becomes a button, the keyboard way to it. */
    onOpen?: () => void;
    /** Marks shown beside the id, before the title (where an item comes from: a source system, a sharing project). */
    children?: ReactNode;
    /** Badges shown under the title, before the description (what kind of item it is: a run's `sys`, `code`). */
    badges?: ReactNode;
}

/**
 * The main cell of a row of items (objects, collections), in a `DataTable`: the item's look, then its short id
 * ("~bb60975": copied whole on click, linking to its page), its title and one line of its description. Replaces separate ID
 * and name columns.
 */
export function ItemCell({
    media,
    id,
    href,
    topLevelNav,
    title,
    description,
    onOpen,
    children,
    badges,
}: ItemCellProps) {
    return (
        <DataTableCell fill>
            <div className="flex min-w-0 items-start gap-3">
                {media && <div className="shrink-0">{media}</div>}
                <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                        <CopyableId id={id} href={href} topLevelNav={topLevelNav} short />
                        {children}
                    </div>
                    {onOpen ? (
                        // The keyboard way to what a click on the row does (open the preview, pick the item): the
                        // row itself is not focusable, it holds other controls. A raw button: the title as text,
                        // which Button's base styles (centred, medium weight) would not let it be.
                        <button
                            type="button"
                            onClick={(event) => {
                                event.stopPropagation();
                                onOpen();
                            }}
                            className="block max-w-full cursor-pointer truncate rounded-sm text-start font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                        >
                            {/* The full title on the span: a `title` on the button would also get the library's
                                global CSS tooltip (custom-tooltips.css). */}
                            <span title={title}>{title}</span>
                        </button>
                    ) : (
                        <div className="truncate font-medium" title={title}>
                            {title}
                        </div>
                    )}
                    {badges && <div className="mt-1 empty:hidden">{badges}</div>}
                    {description && (
                        <div className="mt-1 truncate text-xs leading-4 text-muted" title={description}>
                            {description}
                        </div>
                    )}
                </div>
            </div>
        </DataTableCell>
    );
}
