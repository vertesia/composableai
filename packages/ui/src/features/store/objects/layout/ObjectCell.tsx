import type { ContentObjectItem } from '@vertesia/common';
import { DataTableCell } from '@vertesia/ui/core';
import { CopyableObjectId } from '../components/CopyableObjectId';
import { ObjectCover } from '../components/ObjectCover';
import { SharedFromBadge } from '../components/SharedFromBadge';
import { useObjectPreview } from '../ObjectPreviewContext';

interface ObjectCellProps {
    object: ContentObjectItem;
    /** What a click on the row does; the title then becomes a button, the keyboard way to it. */
    onOpen?: () => void;
}

/**
 * The first cell of an object row: a 16:9 cover, then the object's title, its id (copied on click) and
 * one line of its description. Replaces separate ID and name columns, which a table of objects skips.
 *
 */
export function ObjectCell({ object, onOpen }: ObjectCellProps) {
    const pageHref = useObjectPreview()?.pageHref;
    const title = stringValue(object.properties?.title) ?? object.name ?? object.id;
    const description =
        stringValue(object.properties?.summary) ??
        stringValue(object.properties?.description) ??
        stringValue((object as { description?: unknown }).description);

    return (
        <DataTableCell fill>
            <div className="flex min-w-0 items-start gap-3">
                <div className="w-[120px] shrink-0">
                    <ObjectCover object={object} />
                </div>
                <div className="min-w-0 flex-1">
                    <CopyableObjectId id={object.id} href={pageHref?.(object)} />
                    <SharedFromBadge object={object} />
                    {onOpen ? (
                        // The keyboard way to what a click on the row does (open the preview, pick the object):
                        // the row itself is not focusable, it holds other controls. A raw button: the title as text,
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

function stringValue(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value : undefined;
}
