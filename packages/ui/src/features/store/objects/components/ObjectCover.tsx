import type { ContentObjectItem } from '@vertesia/common';
import { cn, formatDuration, useIntersectionObserver } from '@vertesia/ui/core';
import { useUserSession } from '@vertesia/ui/session';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { retrieveRendition } from '../../../utils';
import { objectProjectId, useObjectOrigin } from '../ObjectOriginContext';
import { ContentNatureIcon, objectContentType } from './ContentNatureIcon';

interface ObjectCoverProps {
    object: ContentObjectItem;
    /** Shown over the cover, at its top left (a status, for example). */
    children?: ReactNode;
}

/**
 * An object's cover: 16:9, rounded, as wide as its container (the parent decides the size: 120px in a
 * list row, the card's width in a grid).
 *
 * Shows the object's rendition (a frame for a video, a reduced image, the top of a PDF's first page),
 * loaded once the cover scrolls into view: the usual 256px one at once, and for a wide cover a 512px one
 * that replaces it when ready. Until then, or without one, an icon of the content's nature on a grey
 * surface. A video or an audio shows its duration in the bottom corner.
 */
export function ObjectCover({ object, children }: ObjectCoverProps) {
    const { client } = useUserSession();
    const ref = useRef<HTMLDivElement>(null);
    const [visible, setVisible] = useState(false);
    const [url, setUrl] = useState<string>();
    const [status, setStatus] = useState<string>();
    // The sharper rendition of a large cover, shown once ready (it may be generated on demand).
    const [largeUrl, setLargeUrl] = useState<string>();
    const [largeStatus, setLargeStatus] = useState<string>();

    // 0.01, not 0: the hook treats 0 as "fully visible".
    useIntersectionObserver(ref, () => setVisible(true), { threshold: 0.01 });

    // An object of another project: its rendition comes from that project (read-only: only one it already has).
    const { foreign } = useObjectOrigin(object);
    const ownerProjectId = foreign ? objectProjectId(object) : undefined;

    useEffect(() => {
        if (!visible || !object.content) return;
        if (ownerProjectId) {
            let current = true;
            client.store.content.getSharedRendition(ownerProjectId, object.id, 'jpeg', { max_hw: 256 }).then(
                (response) => {
                    const sharedUrl = response.status === 'found' ? response.renditions?.[0] : undefined;
                    if (current && sharedUrl) {
                        setUrl(sharedUrl);
                        setStatus('ready');
                    }
                },
                () => undefined,
            );
            return () => {
                current = false;
            };
        }
        // Leaving the page cancels the pending checks of a rendition still being generated.
        const controller = new AbortController();
        // The usual 256px rendition first: most objects have it, so the cover shows at once.
        void retrieveRendition(client, object, setUrl, () => undefined, setStatus, controller.signal);
        // A cover wider than that on screen (a grid card) also asks for 512px, and swaps to it once ready:
        // the server may have to generate it, which can take a while.
        const pixels = (ref.current?.offsetWidth ?? 0) * (window.devicePixelRatio || 1);
        if (pixels > 256) {
            void retrieveRendition(
                client,
                object,
                setLargeUrl,
                () => undefined,
                setLargeStatus,
                controller.signal,
                512,
            );
        }
        return () => controller.abort();
    }, [visible, client, object, ownerProjectId]);

    const shownUrl = largeStatus === 'ready' && largeUrl ? largeUrl : status === 'ready' ? url : undefined;

    const seconds = (object.metadata as { duration?: unknown } | undefined)?.duration;
    // No badge for a zero or unknown duration.
    const duration = typeof seconds === 'number' && seconds > 0 ? formatDuration(seconds) : undefined;

    return (
        <div
            ref={ref}
            className={cn(
                'relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-md bg-muted text-muted',
                // A document fills the frame with the top of its first page (its header, its title): a hairline
                // border keeps the white page from merging into a white background.
                isDocument(object.content?.type) && 'border border-border',
            )}
        >
            {shownUrl ? (
                <img src={shownUrl} alt="" loading="lazy" className="size-full object-cover object-top" />
            ) : (
                <ContentNatureIcon contentType={objectContentType(object)} className="size-6" />
            )}
            {children && <div className="absolute inset-s-1.5 top-1.5 flex gap-1">{children}</div>}
            {duration && (
                <span
                    data-slot="object-cover-duration"
                    className="absolute inset-e-1 bottom-1 rounded-sm bg-tooltips/85 px-1 text-xs leading-4 text-tooltips"
                >
                    {duration}
                </span>
            )}
        </div>
    );
}

/** PDF, Office documents and text: shown as a page. */
function isDocument(contentType?: string): boolean {
    if (!contentType) return false;
    return (
        contentType === 'application/pdf' ||
        contentType.startsWith('text/') ||
        contentType === 'application/msword' ||
        contentType.startsWith('application/vnd.openxmlformats-officedocument') ||
        contentType.startsWith('application/vnd.ms-') ||
        contentType.startsWith('application/vnd.oasis.opendocument')
    );
}
