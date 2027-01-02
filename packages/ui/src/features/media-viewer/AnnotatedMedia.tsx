import { pictureGeometry } from '@vertesia/common';
import { Button, cn, useFullscreenLayer } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Maximize2, MessageSquarePlus, X } from 'lucide-react';
import {
    type KeyboardEvent,
    type MouseEvent,
    type ReactNode,
    type RefObject,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AnnotationLayer } from '../pdf-viewer/annotations/AnnotationLayer.js';
import { AnnotationLayout } from '../pdf-viewer/annotations/AnnotationLayout.js';
import { useAnnotationName } from '../pdf-viewer/annotations/AnnotationParts.js';
import {
    AnnotationListButton,
    AnnotationStatus,
    AnnotationToolbar,
    AnnotationVisibilityButton,
} from '../pdf-viewer/annotations/AnnotationToolbar.js';
import { PictureContext } from '../pdf-viewer/annotations/picture.js';
import { PlayerContext, roundTime } from '../pdf-viewer/annotations/time.js';
import type { PdfAnnotation, PdfAnnotations } from '../pdf-viewer/annotations/types.js';
import {
    type AnnotationEditor,
    DEFAULT_COLORS,
    type PicturesInTime,
    useAnnotationEditor,
} from '../pdf-viewer/annotations/useAnnotationEditor.js';
import { formatDuration } from './formats.js';
import { isAt, seek, usePictureBox, usePictureTime } from './usePlayerPicture.js';

/**
 * The height of the controls of the browser at the bottom of a video, in CSS pixels (chosen: a little more than in
 * Chrome, whose are the highest). A click there is for them, also on a drawing.
 */
const CONTROLS_HEIGHT = 80;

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
    /** Whether it is a video: it takes the height that there is, and its pictures can be drawn on. */
    isVideo?: boolean;
    className?: string;
    /** The player. */
    children: ReactNode;
}

/**
 * A player with the comments on its moments and parts: in a list beside it, and on a line of time below it. What is drawn
 * on a picture of a video is over it while the player is stopped there.
 */
export function AnnotatedMedia({
    annotations,
    headerContainer,
    playerRef,
    isVideo = false,
    className,
    children,
}: AnnotatedMediaProps) {
    const { t } = useUITranslation();
    const rootRef = useRef<HTMLDivElement>(null);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
    const layerProps = useFullscreenLayer(rootRef, {
        label: t('pdf.videoViewer'),
        isOpen: isFullscreen,
        onClose: () => setIsFullscreen(false),
        returnFocusRef: fullscreenButtonRef,
    });
    const header = isFullscreen ? undefined : headerContainer;

    const picture = usePictureBox(playerRef, isVideo && annotations !== undefined);
    const { width = 0, height = 0, box } = picture ?? {};
    const geometry = useMemo(() => pictureGeometry({ width, height }), [width, height]);
    const { stopAt, isStoppedAt, isStopped } = usePictureTime(playerRef, isVideo && annotations !== undefined);
    /** Of the picture that is drawn on, while a tool is on. */
    const drawingTime = useRef(0);
    const drawnRef = useRef<PdfAnnotation[]>([]);
    const inTime: PicturesInTime = {
        isShown: useCallback((time) => time !== undefined && isStoppedAt(time.start), [isStoppedAt]),
        onStart: (annotation) => {
            // Beside what is drawn on the picture already, which can have another time than its start. Not what is later than
            // the end, which the last picture shows.
            const end = playerRef.current?.duration ?? 0;
            const there = drawnRef.current.find(({ time }) => time && isStoppedAt(time.start) && !(time.start > end));
            drawingTime.current = stopAt((annotation ?? there)?.time?.start);
        },
        getTime: () => ({ start: drawingTime.current }),
    };
    const editor = useAnnotationEditor(annotations, rootRef, rootRef, header, isVideo ? inTime : undefined);
    drawnRef.current = editor.drawn;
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
        seek(playerRef.current, time.start);
    }, [revealCount, playerRef]);

    // What is drawn belongs to the picture that it was started on: it is saved there when another one comes.
    const { tool } = editor;
    const finishRef = useRef(editor.finish);
    finishRef.current = editor.finish;
    useEffect(() => {
        const player = playerRef.current;
        if (!tool || !player) return;
        const finish = () => finishRef.current();
        const onSeeking = () => !isAt(player, drawingTime.current) && finish();
        // The last one: another file is played.
        const events = ['play', 'emptied'];
        for (const event of events) player.addEventListener(event, finish);
        player.addEventListener('seeking', onSeeking);
        return () => {
            for (const event of events) player.removeEventListener(event, finish);
            player.removeEventListener('seeking', onSeeking);
        };
    }, [tool, playerRef]);

    const isOnControls = (y: number) =>
        playerRef.current !== null && y > playerRef.current.getBoundingClientRect().bottom - CONTROLS_HEIGHT;
    const isWaiting = editor.tool !== undefined && !isStopped;
    /** Nothing is drawn with the keyboard either on another picture. Escape still stops the tool. */
    const onKeyDown = (event: KeyboardEvent) => {
        if (!isWaiting || event.key === 'Escape' || event.key === 'Tab') return;
        event.preventDefault();
        event.stopPropagation();
    };
    /** A click on a drawing selects it, instead of what the browser does: it plays the video, or fills the screen. */
    const onPictureClick = (event: MouseEvent) => {
        const { target, clientX: x, clientY: y } = event;
        if (!editor.isShown || (target === playerRef.current && isOnControls(y))) return;
        if (editor.tool) {
            // Beside the picture: playing would end the tool.
            if (target === playerRef.current) event.preventDefault();
            return;
        }
        if (!editor.annotationAt(1, x, y)) return;
        event.preventDefault();
        if (event.type === 'click') editor.clickPage(1, x, y, event.detail);
    };

    const buttons = annotations && (
        <div className="flex flex-auto items-center justify-end gap-x-0.5">
            {annotations.visibility && <AnnotationVisibilityButton editor={editor} />}
            {editor.isShown && <AnnotationListButton editor={editor} />}
            {isVideo && editor.isShown && !isFullscreen && (
                <Button
                    ref={fullscreenButtonRef}
                    variant="ghost"
                    size="xs"
                    title={t('pdf.fullscreen')}
                    tooltipPlacement="bottom"
                    onClick={() => setIsFullscreen(true)}
                >
                    <Maximize2 />
                </Button>
            )}
            {isFullscreen && (
                <Button
                    variant="ghost"
                    size="xs"
                    title={t('pdf.closeFullscreen')}
                    onClick={() => setIsFullscreen(false)}
                >
                    <X />
                </Button>
            )}
        </div>
    );
    const hasTools = picture !== undefined && annotations !== undefined && editor.isShown;
    const content = (
        <PlayerContext.Provider value={player}>
            <div
                ref={rootRef}
                {...layerProps}
                className={cn(
                    'flex flex-col',
                    isFullscreen ? 'fixed inset-0 z-50 overflow-hidden bg-background outline-none' : className,
                )}
            >
                {header === undefined
                    ? buttons && <div className="flex shrink-0 px-2 py-1">{buttons}</div>
                    : header && createPortal(buttons, header)}
                <AnnotationLayout
                    editor={editor}
                    // It has one. Where the comment is in time is shown by the effect above.
                    onShowPage={() => {}}
                    currentPage={1}
                    className={
                        isVideo
                            ? 'relative grid grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto_auto] bg-background'
                            : 'flex flex-col'
                    }
                    listClassName="bg-muted"
                >
                    {hasTools && <AnnotationToolbar editor={editor} currentPage={1} />}
                    {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the mouse, the list does the same. */}
                    {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
                    <div
                        // Where the left of a picture is must not depend on the language of the page.
                        dir={isVideo ? 'ltr' : undefined}
                        className={isVideo ? 'relative col-start-2 row-start-1 bg-black' : 'shrink-0'}
                        onKeyDownCapture={onKeyDown}
                        onClick={onPictureClick}
                        onDoubleClick={onPictureClick}
                    >
                        {children}
                        {hasTools && box && (
                            <AnnotationLayer
                                editor={editor}
                                pageNumber={1}
                                geometry={geometry}
                                rotation={0}
                                pageWidth={box.width}
                                box={box}
                                // The player can have a black band below the picture.
                                controlsHeight={Math.max(0, CONTROLS_HEIGHT - box.top)}
                            />
                        )}
                        {/* Nothing is drawn on another picture, while the player looks for the one of the tool. */}
                        {hasTools && isWaiting && (
                            <div data-waits-for-picture className="absolute inset-0 cursor-progress" />
                        )}
                    </div>
                    {annotations && editor.isShown && (
                        <TimeLine editor={editor} playerRef={playerRef} duration={duration ?? 0} />
                    )}
                </AnnotationLayout>
                {/* The tools have one. */}
                {!hasTools && <AnnotationStatus editor={editor} />}
            </div>
        </PlayerContext.Provider>
    );
    return <PictureContext.Provider value={isVideo}>{content}</PictureContext.Provider>;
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
        <div className="col-span-full row-start-3 flex shrink-0 items-center gap-2 bg-muted px-2 py-1">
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
