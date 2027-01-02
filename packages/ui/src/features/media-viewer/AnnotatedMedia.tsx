import { pictureGeometry } from '@vertesia/common';
import { Button, cn, useFullscreenLayer } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { selectTime, usePlayer } from '@videojs/react';
import { Maximize2, MessageSquarePlus, Minimize2 } from 'lucide-react';
import {
    type KeyboardEvent,
    type MouseEvent,
    type PointerEvent,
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
import {
    AnnotationListButton,
    AnnotationStatus,
    AnnotationToolbar,
    AnnotationVisibilityButton,
    DraftsButton,
} from '../pdf-viewer/annotations/AnnotationToolbar.js';
import { PictureContext } from '../pdf-viewer/annotations/picture.js';
import { PlayerContext, roundTime } from '../pdf-viewer/annotations/time.js';
import type { PdfAnnotation, PdfAnnotations } from '../pdf-viewer/annotations/types.js';
import {
    type AnnotationEditor,
    type PicturesInTime,
    useAnnotationEditor,
} from '../pdf-viewer/annotations/useAnnotationEditor.js';
import { AnnotationTracks } from './AnnotationTracks.js';
import { formatDuration } from './formats.js';
import { PlayerFrame } from './PlayerFrame.js';
import { isAt, seek, usePictureBox, usePictureTime } from './usePlayerPicture.js';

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
    /** The element that plays. */
    children: ReactNode;
}

/**
 * A player with the comments on its moments and parts: in a list beside it, and on tracks below its line of time.
 * What is drawn on a video is over its pictures at the same time.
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
    const { stopAt, isStoppedAt, isStopped, isShown } = usePictureTime(playerRef, isVideo && annotations !== undefined);
    /** Of the picture that is drawn on, while a tool is on. */
    const drawingTime = useRef(0);
    const drawnRef = useRef<PdfAnnotation[]>([]);
    const inTime: PicturesInTime = {
        isShown: useCallback((time) => time !== undefined && isShown(time), [isShown]),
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

    const isWaiting = editor.tool !== undefined && !isStopped;
    /** Nothing is drawn with the keyboard either on another picture. Escape still stops the tool. */
    const onKeyDown = (event: KeyboardEvent) => {
        if (!isWaiting || event.key === 'Escape' || event.key === 'Tab') return;
        event.preventDefault();
        event.stopPropagation();
    };
    /** What is moved or resized stays on the screen until it is let go. */
    const onPointerDown = ({ target }: PointerEvent) => {
        if (target !== playerRef.current) playerRef.current?.pause();
    };
    /** A click on a drawing selects it, instead of playing. */
    const onPictureClick = (event: MouseEvent) => {
        const { target, clientX: x, clientY: y } = event;
        if (!editor.isShown) return;
        if (editor.tool) {
            // Beside the picture: playing would end the tool.
            if (target === playerRef.current) event.preventDefault();
            return;
        }
        if (!editor.annotationAt(1, x, y)) return;
        event.preventDefault();
        playerRef.current?.pause();
        editor.clickPage(1, x, y, event.detail);
    };

    const buttons = annotations && (
        <>
            {annotations.visibility && <AnnotationVisibilityButton editor={editor} />}
            {editor.isShown && <AnnotationListButton editor={editor} />}
        </>
    );
    // The screen of the browser has the player alone, without the tools and the list.
    const fillsWindow = isVideo && annotations !== undefined && (editor.isShown || isFullscreen);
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
                {header &&
                    createPortal(
                        <div className="flex flex-auto items-center justify-end gap-x-0.5">{buttons}</div>,
                        header,
                    )}
                <AnnotationLayout
                    editor={editor}
                    // It has one. Where the comment is in time is shown by the effect above.
                    onShowPage={() => {}}
                    currentPage={1}
                    className={
                        isVideo
                            ? 'relative grid grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] bg-background'
                            : 'flex flex-col'
                    }
                    listClassName="bg-muted"
                >
                    {hasTools && <AnnotationToolbar editor={editor} currentPage={1} />}
                    <PlayerFrame
                        playerRef={playerRef}
                        isVideo={isVideo}
                        // Nothing may cover the picture that is drawn on.
                        hasControlsBelow={!isVideo || (annotations !== undefined && editor.isShown)}
                        className={isVideo ? 'col-start-2 row-start-1' : 'shrink-0'}
                        isKeyboardTaken={editor.tool !== undefined}
                        pictureProps={{ onKeyDownCapture: onKeyDown, onPointerDown, onClick: onPictureClick }}
                        overlay={
                            hasTools && (
                                <>
                                    {box && (
                                        <AnnotationLayer
                                            editor={editor}
                                            pageNumber={1}
                                            geometry={geometry}
                                            rotation={0}
                                            pageWidth={box.width}
                                            box={box}
                                        />
                                    )}
                                    {/* Nothing is drawn on another picture, while the player looks for the one of the tool. */}
                                    {isWaiting && (
                                        <div data-waits-for-picture className="absolute inset-0 cursor-progress" />
                                    )}
                                </>
                            )
                        }
                        tracks={
                            annotations &&
                            editor.isShown && (
                                <AnnotationTracks editor={editor} playerRef={playerRef} duration={duration ?? 0} />
                            )
                        }
                        actions={
                            annotations?.canAdd &&
                            editor.isShown && (
                                <>
                                    <CommentButton editor={editor} playerRef={playerRef} />
                                    {/* The tools have it, and a sound has none. */}
                                    {!hasTools && <DraftsButton editor={editor} />}
                                </>
                            )
                        }
                        endActions={header === undefined && buttons}
                        fullscreenButton={
                            fillsWindow && (
                                <Button
                                    ref={fullscreenButtonRef}
                                    variant="ghost"
                                    size="xs"
                                    title={isFullscreen ? t('pdf.closeFullscreen') : t('pdf.fullscreen')}
                                    onClick={() => setIsFullscreen(!isFullscreen)}
                                >
                                    {isFullscreen ? <Minimize2 /> : <Maximize2 />}
                                </Button>
                            )
                        }
                    >
                        {children}
                    </PlayerFrame>
                </AnnotationLayout>
                {/* The tools have one. */}
                {!hasTools && <AnnotationStatus editor={editor} />}
            </div>
        </PlayerContext.Provider>
    );
    return <PictureContext.Provider value={isVideo}>{content}</PictureContext.Provider>;
}

/** Adds a comment at the time of the player. */
function CommentButton({
    editor,
    playerRef,
}: {
    editor: AnnotationEditor;
    playerRef: RefObject<HTMLMediaElement | null>;
}) {
    const { t } = useUITranslation();
    const { currentTime = 0 } = usePlayer(selectTime) ?? {};
    return (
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
            {t('pdf.commentAt', { time: formatDuration(currentTime) })}
        </Button>
    );
}
