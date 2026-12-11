import type { ContentObjectItem } from '@vertesia/common';
import { ItemCell } from '@vertesia/ui/layout';
import { ContentSourceIcon } from '../components/ContentSourceIcon';
import { ObjectCover } from '../components/ObjectCover';
import { SharedFromBadge } from '../components/SharedFromBadge';
import { useObjectPreview } from '../ObjectPreviewContext';

interface ObjectCellProps {
    object: ContentObjectItem;
    /** What a click on the row does; the title then becomes a button, the keyboard way to it. */
    onOpen?: () => void;
}

/**
 * The first cell of an object row (`ItemCell`): a 16:9 cover, then the object's id with where it comes from (the
 * system it is synced from, the project sharing it), its title and one line of its description.
 */
export function ObjectCell({ object, onOpen }: ObjectCellProps) {
    const pageHref = useObjectPreview()?.pageHref;
    const title = stringValue(object.properties?.title) ?? object.name ?? object.id;
    const description =
        stringValue(object.properties?.summary) ??
        stringValue(object.properties?.description) ??
        stringValue((object as { description?: unknown }).description);

    return (
        <ItemCell
            media={
                <div className="w-[120px]">
                    <ObjectCover object={object} />
                </div>
            }
            id={object.id}
            href={pageHref?.(object)}
            title={title}
            description={description}
            onOpen={onOpen}
        >
            <ContentSourceIcon source={object.content?.source} className="size-3.5 shrink-0" />
            <SharedFromBadge object={object} />
        </ItemCell>
    );
}

function stringValue(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value : undefined;
}
