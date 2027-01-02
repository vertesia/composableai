import { Button, cn } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { MessageSquarePlus } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnnotationLayout } from '../pdf-viewer/annotations/AnnotationLayout.js';
import { useAnnotationName } from '../pdf-viewer/annotations/AnnotationParts.js';
import {
    AnnotationListButton,
    AnnotationStatus,
    AnnotationVisibilityButton,
} from '../pdf-viewer/annotations/AnnotationToolbar.js';
import { PlayerContext, roundTime } from '../pdf-viewer/annotations/time.js';
import type { PdfAnnotation, PdfAnnotations } from '../pdf-viewer/annotations/types.js';
import {
    type AnnotationEditor,
    DEFAULT_COLORS,
    useAnnotationEditor,
} from '../pdf-viewer/annotations/useAnnotationEditor.js';
import { formatDuration } from './formats.js';

/** What a player needs to be shown with annotations. */
export interface MediaAnnotationProps {
    /** The annotations of `object`, with the tools to change them. Those on a moment or a part are on its line of time. */
    annotations?: PdfAnnotations;
    /**
     * A flex row of the host that gets the buttons of the annotations. `null` until it is there. Give it from the start
     * when the annotations come later: the player then goes on when they do.
     */
    headerContainer?: HTMLElement | null;
}

interface AnnotatedMediaProps extends MediaAnnotationProps {
    playerRef: RefObject<HTMLMediaElement | null>;
    /** Of the player: whether it takes the height that there is, as a picture does. */
    isTall?: boolean;
    className?: string;
    /** The player. */
    children: ReactNode;
}

/** A player with the comments on its moments and parts: in a list beside it, and on a line of time below it. */
export function AnnotatedMedia({
    annotations,
    headerContainer,
    playerRef,
    isTall,
    className,
    children,
}: AnnotatedMediaProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const editor = useAnnotationEditor(annotations, rootRef, rootRef, headerContainer);
    const [duration, setDuration] = useState<number>();
    useEffect(() => {
        const player = playerRef.current;
        if (!player) return;
        // Some recordings do not tell how long they are.
        const update = () => setDuration(Number.isFinite(player.duration) ? player.duration : undefined);
        update();
        player.addEventListener('durationchange', update);
        return () => player.removeEventListener('durationchange', update);
    }, [playerRef]);
    const player = useMemo(
        () => ({
            getTime: () => roundTime(playerRef.current?.currentTime ?? 0),
            duration: duration === undefined ? undefined : roundTime(duration),
        }),
        [playerRef, duration],
    );

    const { revealCount } = editor;
    const revealed = annotations?.items.find(({ id }) => id === editor.selectedId);
    const revealedRef = useRef(revealed);
    revealedRef.current = revealed;
    useEffect(() => {
        const { time, isOnEarlierFile } = revealedRef.current ?? {};
        if (revealCount === 0 || !time || isOnEarlierFile || !playerRef.current) return;
        playerRef.current.pause();
        playerRef.current.currentTime = time.start;
    }, [revealCount, playerRef]);

    const buttons = annotations && (
        <div className="flex flex-auto items-center justify-end gap-x-0.5">
            {annotations.visibility && <AnnotationVisibilityButton editor={editor} />}
            {editor.isShown && <AnnotationListButton editor={editor} />}
        </div>
    );
    return (
        <PlayerContext.Provider value={player}>
            <div ref={rootRef} className={cn('flex flex-col', className)}>
                {headerContainer === undefined
                    ? buttons && <div className="flex shrink-0 px-2 py-1">{buttons}</div>
                    : headerContainer && createPortal(buttons, headerContainer)}
                <AnnotationLayout
                    editor={editor}
                    // It has one. Where the comment is in time is shown by the effect above.
                    onShowPage={() => {}}
                    currentPage={1}
                    className="flex flex-col"
                    listClassName="bg-muted"
                >
                    <div className={isTall ? 'min-h-0 flex-1' : 'shrink-0'}>{children}</div>
                    {annotations && editor.isShown && (
                        <TimeLine editor={editor} playerRef={playerRef} duration={duration ?? 0} />
                    )}
                </AnnotationLayout>
                <AnnotationStatus editor={editor} />
            </div>
        </PlayerContext.Provider>
    );
}

type TimedAnnotation = PdfAnnotation & { time: NonNullable<PdfAnnotation['time']> };

const isTimed = (item: PdfAnnotation): item is TimedAnnotation =>
    item.time !== undefined && !item.isOnEarlierFile && !item.redaction;

interface TimeLineProps {
    editor: AnnotationEditor;
    playerRef: RefObject<HTMLMediaElement | null>;
    /** In seconds, or 0 while it is not known. */
    duration: number;
}

/** The comments where they are in time, and the button that adds one there. */
function TimeLine({ editor, playerRef, duration }: TimeLineProps) {
    const { t } = useUITranslation();
    const nameOf = useAnnotationName();
    const [time, setTime] = useState(0);
    useEffect(() => {
        const player = playerRef.current;
        if (!player) return;
        const update = () => setTime(player.currentTime);
        update();
        const events = ['timeupdate', 'seeking'];
        for (const event of events) player.addEventListener(event, update);
        return () => {
            for (const event of events) player.removeEventListener(event, update);
        };
    }, [playerRef]);

    const items = editor.shown.filter(isTimed).sort((a, b) => a.time.start - b.time.start);
    const placeOf = (seconds: number) => `${Math.min(1, seconds / duration) * 100}%`;
    return (
        <div className="flex shrink-0 items-center gap-2 bg-muted px-2 py-1">
            {editor.annotations?.canAdd && (
                <Button
                    variant="outline"
                    size="xs"
                    className="shrink-0 tabular-nums"
                    // One text at a time: another one that is being written would be lost.
                    isDisabled={editor.isUnsaved}
                    onClick={() => {
                        const player = playerRef.current;
                        if (!player) return;
                        player.pause();
                        editor.startComment({ start: roundTime(player.currentTime) });
                    }}
                >
                    <MessageSquarePlus />
                    {t('pdf.commentAt', { time: formatDuration(time) })}
                </Button>
            )}
            {duration > 0 && items.length > 0 && (
                // Time goes the same way as in the player, in every language.
                // biome-ignore lint/a11y/useSemanticElements: a group of places in time, not of form fields
                <div role="group" dir="ltr" aria-label={t('pdf.commentsInTime')} className="relative mx-3 h-6 flex-1">
                    <div className="absolute inset-x-0 top-1/2 h-px bg-border" />
                    {items.map((item) => {
                        const {
                            id,
                            text,
                            color = item.shape.type === 'other' ? undefined : DEFAULT_COLORS[item.shape.type],
                        } = item;
                        const { start, end } = item.time;
                        const isSelected = editor.selectedId === id;
                        return (
                            <div key={id}>
                                {end !== undefined && (
                                    <div
                                        className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full"
                                        style={{
                                            left: placeOf(start),
                                            width: placeOf(Math.max(0, Math.min(end, duration) - start)),
                                            backgroundColor: color,
                                        }}
                                    />
                                )}
                                <Button
                                    variant="unstyled"
                                    size="none"
                                    className="absolute top-0 flex size-6 -translate-x-1/2 items-center justify-center"
                                    style={{ left: placeOf(start) }}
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
                                            'size-3 rounded-full border border-foreground',
                                            isSelected && 'ring-2 ring-info ring-offset-1 ring-offset-background',
                                        )}
                                        style={{ backgroundColor: color }}
                                    />
                                </Button>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
