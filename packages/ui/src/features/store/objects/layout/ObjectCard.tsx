import type { ContentObjectItem } from '@vertesia/common';
import { cn } from '@vertesia/ui/core';
import { useLocaleFormat } from '@vertesia/ui/i18n';
import { CopyableId } from '@vertesia/ui/layout';
import { CheckIcon } from 'lucide-react';
import type { ChangeEvent, ReactNode } from 'react';
import { ContentNatureIcon, objectContentType } from '../components/ContentNatureIcon';
import { ContentSourceIcon } from '../components/ContentSourceIcon';
import { ObjectCover } from '../components/ObjectCover';
import { ObjectStatusBadge } from '../components/ObjectStatusBadge';
import { SharedFromBadge } from '../components/SharedFromBadge';
import { useObjectCompanions } from '../ObjectCompanionContext';
import { useObjectPreview } from '../ObjectPreviewContext';

interface ObjectCardProps {
    object: ContentObjectItem;
    /** The object is open elsewhere (in the preview). */
    selected?: boolean;
    /** The object is the current choice of a picker. */
    highlighted?: boolean;
    /** What a click on the card does (open the preview, pick the object); the title is its keyboard way. */
    onOpen?: () => void;
    /** The selection box, when the list is selectable. */
    select?: {
        checked: boolean;
        label: string;
        onChange: (event: ChangeEvent<HTMLInputElement>) => void;
    };
    /** Lines under the type line, muted (where the object comes from). */
    children?: ReactNode;
}

/**
 * An object in the grid view, built like a row of the list: its cover (with its status over the top left),
 * its id, its title, and a line with its type and when it was last updated.
 *
 * Behaves like a row: a click opens the preview, the open object is light blue, the selection box shows
 * on hover or focus (and on every card once one is ticked).
 */
export function ObjectCard({ object, selected, highlighted, onOpen, select, children }: ObjectCardProps) {
    const { formatRelativeTime, formatDateTime } = useLocaleFormat();
    const companions = useObjectCompanions();
    const pageHref = useObjectPreview()?.pageHref;
    const title =
        typeof object.properties?.title === 'string' && object.properties.title
            ? object.properties.title
            : object.name || object.id;

    return (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the card is a pointer shortcut; the title button is its keyboard way.
        // biome-ignore lint/a11y/noStaticElementInteractions: as above.
        <div
            data-slot="object-card"
            data-state={selected ? 'selected' : undefined}
            onClick={onOpen}
            className={cn(
                'group relative flex min-w-0 flex-col gap-2 rounded-lg border border-border p-2',
                'hover:bg-mixer-muted/50 data-[state=selected]:border-info data-[state=selected]:bg-info',
                highlighted && 'border-info bg-info',
                onOpen && 'cursor-pointer',
            )}
        >
            <ObjectCover object={object}>
                <ObjectStatusBadge status={object.status} />
            </ObjectCover>
            {select && (
                <input
                    type="checkbox"
                    data-slot="row-select"
                    aria-label={select.label}
                    checked={select.checked}
                    onChange={select.onChange}
                    onClick={(event) => event.stopPropagation()}
                    className="absolute inset-e-3.5 top-3.5 size-4 cursor-pointer accent-primary opacity-0 group-hover:opacity-100 focus-visible:opacity-100 checked:opacity-100"
                />
            )}
            {highlighted && (
                <CheckIcon className="absolute inset-e-3.5 top-3.5 size-4 rounded-full bg-background text-info" />
            )}
            <div className="flex min-w-0 flex-col gap-0.5 px-1 pb-1">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <CopyableId id={object.id} href={pageHref?.(object)} />
                    <ContentSourceIcon source={object.content?.source} className="size-3.5 shrink-0" />
                    <SharedFromBadge object={object} />
                    {companions?.renderBadge(object)}
                </div>
                {onOpen ? (
                    // A raw button: the card's title as text that opens it, which Button's base styles (centred,
                    // one line, medium weight) would not let it be.
                    <button
                        type="button"
                        onClick={(event) => {
                            event.stopPropagation();
                            onOpen();
                        }}
                        className="line-clamp-2 cursor-pointer rounded-sm text-start text-sm leading-5 font-medium wrap-break-word focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                        {title}
                    </button>
                ) : (
                    <div className="line-clamp-2 text-sm leading-5 font-medium wrap-break-word">{title}</div>
                )}
                <div className="flex min-w-0 items-center gap-1.5 text-xs leading-4 text-muted">
                    <ContentNatureIcon contentType={objectContentType(object)} className="size-3.5 shrink-0" />
                    <span className="truncate">{object.type?.name ?? '—'}</span>
                    {object.updated_at && (
                        <>
                            <span aria-hidden="true">·</span>
                            <time
                                dateTime={String(object.updated_at)}
                                title={formatDateTime(object.updated_at)}
                                className="shrink-0"
                            >
                                {formatRelativeTime(object.updated_at)}
                            </time>
                        </>
                    )}
                </div>
                {children && <div className="min-w-0 truncate text-xs leading-4 text-muted">{children}</div>}
            </div>
        </div>
    );
}
