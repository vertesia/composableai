import { Popover, PopoverAnchor, PopoverContent } from '@vertesia/ui/core';
import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { UserName } from '../../user/index.js';
import { CommentText, SHORT_DATE, useAnnotationName } from './AnnotationParts.js';
import { RedactionStatus, useFoundName } from './RedactionList.js';
import type { PdfAnnotation } from './types.js';
import type { AnnotationEditor } from './useAnnotationEditor.js';

/** How long the pointer rests on an annotation before its card opens, in milliseconds (chosen). */
const OPEN_DELAY = 300;
/** How long the card stays once the pointer is elsewhere, in milliseconds (chosen). */
const CLOSE_DELAY = 200;
/** How far from the pointer the card stays, in CSS pixels (chosen). */
const POINTER_GAP = 12;

/** Whether the pointer is in the gap between the place that a card was opened for and the card. */
function isInGap(card: HTMLElement | null, openedAtY: number, x: number, y: number) {
    if (!card) return false;
    const { left, right, top, bottom } = card.getBoundingClientRect();
    return x >= left && x <= right && (y < openedAtY ? y >= bottom : y > openedAtY && y <= top);
}

interface AnnotationHoverCardProps {
    editor: AnnotationEditor;
    pageNumber: number;
    /** What covers the page: the pointer goes through it, to the page around it. */
    layerRef: RefObject<HTMLElement | null>;
}

/**
 * What an annotation says, next to the pointer that rests on it. The list has the same for the keyboard, for touch and for
 * screen readers.
 */
export function AnnotationHoverCard({ editor, pageNumber, layerRef }: AnnotationHoverCardProps) {
    const [hovered, setHovered] = useState<{ id: string; x: number; y: number }>();
    const cardRef = useRef<HTMLDivElement>(null);
    const opening = useRef<ReturnType<typeof setTimeout>>(undefined);
    /** The one that the pointer is on, also when its card is closed: the card opens once per visit. */
    const visited = useRef<string>(undefined);
    const latest = useRef({ editor, pageNumber });
    latest.current = { editor, pageNumber };

    useEffect(() => {
        const page = layerRef.current?.parentElement;
        if (!page) return;
        const spot = { x: 0, y: 0 };
        const leave = () => {
            clearTimeout(opening.current);
            visited.current = undefined;
        };
        const onPointerMove = ({ pointerType, buttons, clientX: x, clientY: y }: PointerEvent) => {
            // A finger has no hover, and a pressed pointer moves something or selects text.
            if (pointerType === 'touch' || buttons !== 0) return;
            const { editor, pageNumber } = latest.current;
            // The card opens where the pointer came to rest.
            Object.assign(spot, { x, y });
            const id = editor.annotationAt(pageNumber, x, y)?.id;
            if (id === visited.current) return;
            leave();
            visited.current = id;
            if (!id) return;
            // Back from the card, it stays where it is.
            const open = () => setHovered((current) => (current?.id === id ? current : { id, ...spot }));
            opening.current = setTimeout(open, OPEN_DELAY);
        };
        const close = () => {
            clearTimeout(opening.current);
            setHovered(undefined);
        };
        // Of the pages or of what is around them: what is under the pointer is another one by then.
        const onScroll = ({ target }: Event) => {
            if (!(target instanceof Node) || !target.contains(page)) return;
            leave();
            setHovered(undefined);
        };
        page.addEventListener('pointermove', onPointerMove);
        page.addEventListener('pointerleave', leave);
        page.addEventListener('pointerdown', close);
        // A shadow root keeps the scrolls inside it.
        const scrolled = [window, page.getRootNode()];
        for (const root of scrolled) root.addEventListener('scroll', onScroll, { capture: true, passive: true });
        return () => {
            clearTimeout(opening.current);
            page.removeEventListener('pointermove', onPointerMove);
            page.removeEventListener('pointerleave', leave);
            page.removeEventListener('pointerdown', close);
            for (const root of scrolled) root.removeEventListener('scroll', onScroll, { capture: true });
        };
    }, [layerRef]);

    // An open card stays while the pointer is on it, on its annotation or between the two.
    useEffect(() => {
        const page = layerRef.current?.parentElement;
        if (!hovered || !page) return;
        let closing: ReturnType<typeof setTimeout> | undefined;
        const closeSoon = () => {
            closing ??= setTimeout(() => setHovered(undefined), CLOSE_DELAY);
        };
        const onPointerMove = (event: PointerEvent) => {
            const { editor, pageNumber } = latest.current;
            const { clientX: x, clientY: y } = event;
            // The target is the host when the viewer is in a shadow root.
            const path = event.composedPath();
            const isKept =
                (cardRef.current && path.includes(cardRef.current)) ||
                isInGap(cardRef.current, hovered.y, x, y) ||
                (path.includes(page) && editor.annotationAt(pageNumber, x, y)?.id === hovered.id);
            if (!isKept) return closeSoon();
            clearTimeout(closing);
            closing = undefined;
        };
        const root = document.documentElement;
        document.addEventListener('pointermove', onPointerMove);
        root.addEventListener('pointerleave', closeSoon);
        return () => {
            clearTimeout(closing);
            document.removeEventListener('pointermove', onPointerMove);
            root.removeEventListener('pointerleave', closeSoon);
        };
    }, [layerRef, hovered]);

    const annotation = hovered && editor.drawn.find(({ id }) => id === hovered.id);
    if (!annotation) return null;
    // The open list shows the selected one already; that of the redactions can leave it out.
    const isListed = editor.isListOpen && !editor.listsRedactions && !annotation.redaction;
    if (isListed && editor.selectedId === annotation.id) return null;
    const { x, y } = hovered;
    const anchor = { getBoundingClientRect: () => new DOMRect(x, y - POINTER_GAP, 0, 2 * POINTER_GAP) };
    return (
        <Popover
            open
            onOpenChange={() => {
                // It stays closed while the pointer does not go elsewhere, and no other one opens.
                clearTimeout(opening.current);
                visited.current = hovered.id;
                setHovered(undefined);
            }}
        >
            <PopoverAnchor virtualRef={{ current: anchor }} />
            <PopoverContent
                ref={cardRef}
                // Another one is placed again.
                key={annotation.id}
                role="tooltip"
                side="top"
                className="pointer-events-auto flex w-auto max-w-72 flex-col gap-1 p-2 text-sm"
                // It only tells: the focus stays where it is, also after a press on it.
                onOpenAutoFocus={(event) => event.preventDefault()}
                onCloseAutoFocus={(event) => event.preventDefault()}
                // It closes the card alone, and not what is being written.
                onEscapeKeyDown={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.preventDefault()}
                // React tells the page too, which would select what is there.
                onClick={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
            >
                <AnnotationSummary annotation={annotation} />
            </PopoverContent>
        </Popover>
    );
}

function AnnotationSummary({ annotation }: { annotation: PdfAnnotation }) {
    const { t } = useUITranslation();
    const { formatDateTime } = useLocaleFormat();
    const { text, mentions, reason, author, updatedAt, importedFrom, assignee, redaction } = annotation;
    const { replies = [], isResolved, isDraft } = annotation;
    const foundName = useFoundName()(annotation);
    const time = importedFrom ? importedFrom.createdAt : updatedAt;
    return (
        <>
            <div className="font-medium">{useAnnotationName()(annotation)}</div>
            <div className="flex flex-wrap gap-x-2 text-xs text-muted wrap-anywhere">
                <bdi>
                    {importedFrom
                        ? (importedFrom.author ?? t('pdf.unknownAuthor'))
                        : author && <UserName userRef={author} />}
                </bdi>
                {time && <span>{formatDateTime(time, SHORT_DATE)}</span>}
            </div>
            {reason && (
                <p dir="auto" className="font-medium wrap-anywhere">
                    {reason}
                </p>
            )}
            {text && (
                <div className="line-clamp-6">
                    <CommentText text={text} mentions={mentions} />
                </div>
            )}
            <div className="flex flex-wrap gap-x-2 text-xs text-muted wrap-anywhere empty:hidden">
                {redaction && <RedactionStatus status={redaction.status} />}
                {foundName && <span>{t('pdf.foundBy', { name: foundName })}</span>}
                {isDraft && <span>{t('pdf.draft')}</span>}
                {isResolved && <span className="text-success">{t('pdf.resolved')}</span>}
                {assignee && (
                    <span>
                        {t('pdf.assignedTo')} <UserName userRef={assignee} />
                    </span>
                )}
                {replies.length > 0 && <span>{t('pdf.replyCount', { count: replies.length })}</span>}
            </div>
        </>
    );
}
