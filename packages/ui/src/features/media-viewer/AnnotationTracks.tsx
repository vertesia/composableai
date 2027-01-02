import { Button, cn } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { selectTime, usePlayer } from '@videojs/react';
import { type MouseEvent, type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAnnotationName } from '../pdf-viewer/annotations/AnnotationParts.js';
import type { PdfAnnotation } from '../pdf-viewer/annotations/types.js';
import { type AnnotationEditor, DEFAULT_COLORS } from '../pdf-viewer/annotations/useAnnotationEditor.js';
import { assignLanes } from './lanes.js';

type TimedAnnotation = PdfAnnotation & { time: NonNullable<PdfAnnotation['time']> };

const isTimed = (item: PdfAnnotation): item is TimedAnnotation =>
    item.time !== undefined && !item.isOnEarlierFile && !item.redaction;

/** The height of a track, and the least width of what is on it, in CSS pixels: what a finger needs (WCAG 2.5.8). */
const TRACK = 24;
/** The space between two annotations on a track, in CSS pixels (chosen). */
const GAP = 2;

interface AnnotationTracksProps {
    editor: AnnotationEditor;
    playerRef: RefObject<HTMLMediaElement | null>;
    /** In seconds, or 0 while it is not known. */
    duration: number;
}

/**
 * The annotations where they are in time, below the line of the player: a part is as long as it lasts, and a moment is a
 * dot. Those at the same time are on tracks below each other.
 */
export function AnnotationTracks({ editor, playerRef, duration }: AnnotationTracksProps) {
    const { t } = useUITranslation();
    const nameOf = useAnnotationName();
    const ref = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(0);
    const { shown } = editor;
    const items = useMemo(() => shown.filter(isTimed), [shown]);
    const hasTracks = duration > 0 && items.length > 0;
    useLayoutEffect(() => {
        const element = ref.current;
        if (!hasTracks || !element) return;
        const measure = () => setWidth(element.clientWidth);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, [hasTracks]);
    const placed = useMemo(() => {
        const places = items.map((item) => {
            const start = (Math.min(item.time.start, duration) / duration) * width;
            if (item.time.end === undefined) return { item, left: start - TRACK / 2, width: TRACK };
            const length = Math.max(TRACK, (Math.min(item.time.end, duration) / duration) * width - start);
            // One at the end is not out of the player.
            return { item, left: Math.min(start, width + TRACK / 2 - length), width: length };
        });
        return assignLanes(places, GAP);
    }, [items, duration, width]);
    if (!hasTracks) return null;

    const onClick = ({ target, currentTarget, clientX }: MouseEvent) => {
        if (!playerRef.current || (target instanceof Element && target.closest('button'))) return;
        const box = currentTarget.getBoundingClientRect();
        const place = Math.min(Math.max(0, (clientX - box.left) / box.width), 1);
        playerRef.current.currentTime = place * duration;
    };
    return (
        // Three tracks and a half: the last one shows that there are more.
        <div className="mb-1 max-h-[84px] shrink-0 overflow-x-clip overflow-y-auto border-t border-border px-2 [scrollbar-width:none]">
            {/* biome-ignore lint/a11y/useSemanticElements: a group of places in time, not of form fields */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: a shortcut for the mouse, the line of time does the same. */}
            <div
                ref={ref}
                role="group"
                aria-label={t('pdf.commentsInTime')}
                className="relative cursor-pointer"
                style={{ height: TRACK * Math.max(...placed.map(({ lane }) => lane + 1)) }}
                onClick={onClick}
            >
                {placed.map(({ item, left, width: itemWidth, lane }) => {
                    const {
                        id,
                        text,
                        color = item.shape.type === 'other' ? undefined : DEFAULT_COLORS[item.shape.type],
                    } = item;
                    const isSelected = editor.selectedId === id;
                    const isPart = item.time.end !== undefined;
                    return (
                        <Button
                            key={id}
                            variant="unstyled"
                            size="none"
                            className="absolute justify-center rounded-sm"
                            style={{ left, top: lane * TRACK, width: itemWidth, height: TRACK }}
                            title={text}
                            // Two can be at the same time.
                            aria-label={[nameOf(item), text].filter(Boolean).join(': ')}
                            aria-current={isSelected || undefined}
                            onClick={() => {
                                editor.setIsListOpen(true);
                                editor.reveal(item);
                            }}
                        >
                            <span
                                className={cn(
                                    'flex items-center overflow-hidden border border-foreground',
                                    isPart ? 'h-5 w-full rounded-sm bg-background' : 'size-3 rounded-full',
                                    isSelected && 'ring-2 ring-info ring-offset-1 ring-offset-background',
                                )}
                                style={isPart ? undefined : { backgroundColor: color }}
                            >
                                {isPart && (
                                    <>
                                        <span
                                            className="w-1.5 shrink-0 self-stretch"
                                            style={{ backgroundColor: color }}
                                        />
                                        <span dir="auto" className="truncate px-1 text-xs text-foreground">
                                            {text}
                                        </span>
                                    </>
                                )}
                            </span>
                        </Button>
                    );
                })}
                <PlayHead duration={duration} />
            </div>
        </div>
    );
}

/** Where the player is. On its own: it moves with each picture, and the annotations do not. */
function PlayHead({ duration }: { duration: number }) {
    const { currentTime = 0 } = usePlayer(selectTime) ?? {};
    return (
        <div
            className="pointer-events-none absolute inset-y-0 w-px bg-primary"
            style={{ left: `${Math.min(1, currentTime / duration) * 100}%` }}
        />
    );
}
