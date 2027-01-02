import { Button, cn, PortalContainerContext, Spinner, usePortalContainer, useToast } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import {
    BufferingIndicator,
    CaptionsRadioGroup,
    Container,
    createI18n,
    createPlayer,
    FullscreenButton,
    Menu,
    MuteButton,
    PiPButton,
    PlayButton,
    PlaybackRateRadioGroup,
    selectError,
    selectFullscreen,
    selectPlaybackRate,
    selectTextTrack,
    selectTime,
    selectVolume,
    TimeSlider,
    usePlayer,
    VolumeSlider,
} from '@videojs/react';
import { audioFeatures } from '@videojs/react/audio';
import { videoFeatures } from '@videojs/react/video';
import {
    Captions,
    Check,
    Download,
    Gauge,
    Maximize2,
    Minimize2,
    Pause,
    PictureInPicture2,
    Play,
    RotateCcw,
    StepBack,
    StepForward,
    Volume2,
    VolumeX,
} from 'lucide-react';
import { type HTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject, useMemo, useState } from 'react';
import { formatDuration } from './formats.js';
import { usePictureSteps } from './usePictureSteps.js';

const { Player: VideoPlayer } = createPlayer({ features: videoFeatures });
const { Player: AudioPlayer } = createPlayer({ features: audioFeatures });
// Not the one of the library: it brings its texts in some 50 languages. What a screen reader is told is in ours.
const { I18nProvider } = createI18n();

/** What the arrows of the keyboard go over, in seconds (copied from the players of YouTube and Video.js). */
const ARROW_STEP = 5;

interface PlayerFrameProps {
    playerRef: RefObject<HTMLMediaElement | null>;
    isVideo?: boolean;
    /** The element that plays, one of Video.js. */
    children: ReactNode;
    /** Over the picture of a video. */
    overlay?: ReactNode;
    /** Of the element around the picture. A click on the picture plays or pauses, unless its handler prevents it. */
    pictureProps?: HTMLAttributes<HTMLDivElement>;
    /** Under the line of time, as wide as it. */
    tracks?: ReactNode;
    /** Beside the time. */
    actions?: ReactNode;
    /** After the other buttons. */
    endActions?: ReactNode;
    /** Saves the file, where nothing around the player offers it. */
    onDownload?: () => Promise<void>;
    /** In place of the button that gives the whole screen to the player alone. */
    fullscreenButton?: ReactNode;
    /** The keys of the keyboard are for something else. */
    isKeyboardTaken?: boolean;
    className?: string;
}

/**
 * A video or a sound with its controls, which look as the rest of the platform and do as the ones of a browser. They are
 * below the picture, never over it: all of it can be seen and drawn on.
 */
export function PlayerFrame(props: PlayerFrameProps) {
    const { t, i18n } = useUITranslation();
    const translations = useMemo(
        () => ({
            time: {
                // The library puts the times in.
                position: t('media.position', { current: '{current}', duration: '{duration}' }),
                unknown: t('media.unknownTime'),
            },
            volume: { mutedValue: t('media.mutedValue', { percent: '{percent}' }) },
            menu: { off: t('media.captionsOff'), captions: t('media.captions'), subtitles: t('media.subtitles') },
        }),
        [t],
    );
    const Player = props.isVideo ? VideoPlayer : AudioPlayer;
    return (
        <I18nProvider locale={i18n.language} translations={translations}>
            <Player>
                <Frame {...props} />
            </Player>
        </I18nProvider>
    );
}

const isIn = (target: EventTarget, selector: string) => target instanceof Element && target.closest(selector) !== null;

function Frame({
    playerRef,
    isVideo = false,
    children,
    overlay,
    pictureProps,
    tracks,
    actions,
    endActions,
    onDownload,
    fullscreenButton,
    isKeyboardTaken = false,
    className,
}: PlayerFrameProps) {
    const { t } = useUITranslation();
    const step = usePictureSteps(playerRef);
    const volume = usePlayer(selectVolume);
    const error = usePlayer(selectError)?.error;
    const isFullscreen = usePlayer(selectFullscreen)?.isFullscreen;
    const [container, setContainer] = useState<HTMLElement | null>(null);
    const around = usePortalContainer();
    const togglePlay = () => {
        const player = playerRef.current;
        if (!player) return;
        // A browser can refuse to play, as a file that it cannot read: that is an error of the player, shown below.
        if (player.paused) player.play().catch(() => {});
        else player.pause();
    };
    const seekBy = (seconds: number) => {
        const player = playerRef.current;
        if (!player || !(player.duration > 0)) return;
        player.currentTime = Math.min(Math.max(0, player.currentTime + seconds), player.duration);
    };
    // Not with the shortcuts of Video.js: these come before the keys of the sliders, which use some of the same ones.
    const onKeyDown = (event: KeyboardEvent) => {
        const { key, target, repeat } = event;
        if (event.defaultPrevented || isKeyboardTaken || event.metaKey || event.ctrlKey || event.altKey) return;
        if (isIn(target, 'input, textarea, select, [contenteditable], [role="menu"]')) return;
        const actionOf: Record<string, (() => unknown) | undefined> = {
            ' ': isIn(target, 'button, a') ? undefined : () => !repeat && togglePlay(),
            ArrowLeft: () => seekBy(-ARROW_STEP),
            ArrowRight: () => seekBy(ARROW_STEP),
            ',': isVideo ? () => step(-1, repeat) : undefined,
            '.': isVideo ? () => step(1, repeat) : undefined,
            // As its button, which also takes a volume of 0 for muted.
            m: () => !repeat && volume?.setMuted(!(volume.muted || volume.volume === 0)),
        };
        const action = actionOf[key];
        if (!action) return;
        event.preventDefault();
        action();
    };

    return (
        // On the whole screen nothing around the player is drawn: what floats over it, such as the names of its buttons,
        // has to be in it.
        <PortalContainerContext.Provider value={isFullscreen && container ? container : around}>
            <Container
                ref={setContainer}
                aria-label={t('media.player')}
                // Time goes from left to right in every language, and so do the sides of a picture.
                dir="ltr"
                className={cn(
                    'flex min-w-0 flex-col overflow-hidden bg-background text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    className,
                )}
                onKeyDown={onKeyDown}
            >
                {isVideo ? (
                    // biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the mouse, the button does the same.
                    // biome-ignore lint/a11y/useKeyWithClickEvents: as above.
                    <div
                        {...pictureProps}
                        className="relative min-h-0 flex-1 bg-black"
                        onClick={(event) => {
                            pictureProps?.onClick?.(event);
                            if (!event.defaultPrevented && event.target === playerRef.current) togglePlay();
                        }}
                    >
                        {children}
                        {overlay}
                        <BufferingIndicator
                            className="pointer-events-none absolute inset-0 flex items-center justify-center"
                            render={(props, { visible }) => (
                                <div {...props}>
                                    {visible && !error && <Spinner size="lg" className="text-white" />}
                                </div>
                            )}
                        />
                    </div>
                ) : (
                    children
                )}
                {error && (
                    <p role="alert" className="shrink-0 px-3 py-1 text-sm text-destructive">
                        {isVideo ? t('media.failedToLoadVideo') : t('media.failedToLoadAudio')}
                    </p>
                )}
                <div className="@container flex shrink-0 flex-col px-2 pb-1">
                    <TimeLine isVideo={isVideo} />
                    {tracks}
                    <div className="flex flex-wrap items-center gap-x-0.5 gap-y-1">
                        <PlayControl />
                        {isVideo && (
                            <>
                                <Button
                                    variant="ghost"
                                    size="xs"
                                    title={t('media.previousPicture')}
                                    onClick={() => step(-1)}
                                >
                                    <StepBack />
                                </Button>
                                <Button
                                    variant="ghost"
                                    size="xs"
                                    title={t('media.nextPicture')}
                                    onClick={() => step(1)}
                                >
                                    <StepForward />
                                </Button>
                            </>
                        )}
                        <CurrentTime isExact={isVideo} />
                        {actions}
                        <div className="flex-1" />
                        <VolumeControl />
                        <SpeedMenu />
                        {isVideo && <CaptionsMenu />}
                        {isVideo && <PictureInPictureControl />}
                        {endActions}
                        {onDownload && <DownloadButton onDownload={onDownload} />}
                        {fullscreenButton || (isVideo && <FullscreenControl />)}
                    </div>
                </div>
            </Container>
        </PortalContainerContext.Provider>
    );
}

/**
 * The thumb of a slider: a dot in the middle of what a finger needs (WCAG 2.5.8), with a ring when the keyboard is on it.
 */
const THUMB =
    "absolute top-1/2 flex size-[24px] rounded-full -translate-x-1/2 -translate-y-1/2 items-center justify-center outline-none before:size-3 before:rounded-full before:bg-primary before:content-[''] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const SLIDER = 'group relative flex h-[24px] cursor-pointer touch-none items-center select-none';
const SLIDER_TRACK = 'relative h-1 w-full overflow-hidden rounded-full bg-input';
const SLIDER_FILL = 'absolute inset-y-0 inset-s-0 w-(--media-slider-fill) bg-primary';

function TimeLine({ isVideo }: { isVideo: boolean }) {
    const { t } = useUITranslation();
    return (
        // As far from the sides as the middle of the thumb needs.
        <TimeSlider.Root label={t('media.seek')} className={cn(SLIDER, 'mx-2')}>
            <TimeSlider.Track className={SLIDER_TRACK}>
                <TimeSlider.Buffer className="absolute inset-y-0 inset-s-0 w-(--media-slider-buffer) bg-foreground/50" />
                <TimeSlider.Fill className={SLIDER_FILL} />
            </TimeSlider.Track>
            <TimeSlider.Thumb className={cn(THUMB, 'left-(--media-slider-fill)')} />
            <TimeSlider.Preview
                className={cn(
                    'pointer-events-none absolute z-10 rounded-sm border border-border bg-popover px-1.5 py-0.5 text-xs text-popover-foreground tabular-nums opacity-0 group-data-pointing:opacity-100',
                    // Nothing is above the line of time of a sound, where it would be cut.
                    isVideo ? 'bottom-full' : 'top-full',
                )}
            >
                <TimeSlider.Value type="pointer" />
            </TimeSlider.Preview>
        </TimeSlider.Root>
    );
}

/** `isExact` to a hundredth of a second, so that each picture of a video has its own. */
function CurrentTime({ isExact }: { isExact: boolean }) {
    const { currentTime = 0, duration = 0 } = usePlayer(selectTime) ?? {};
    const hundredths = Math.floor(currentTime * 100 + 1e-6);
    const fraction = isExact ? `.${String(hundredths % 100).padStart(2, '0')}` : '';
    return (
        <span className="px-1 text-xs whitespace-nowrap text-muted tabular-nums">
            {formatDuration(Math.floor(hundredths / 100))}
            {fraction}
            {Number.isFinite(duration) && duration > 0 && ` / ${formatDuration(duration)}`}
        </span>
    );
}

function PlayControl() {
    const { t } = useUITranslation();
    return (
        <PlayButton
            render={(props, { ended, paused }) => (
                <ControlButton
                    {...props}
                    title={ended ? t('media.replay') : paused ? t('media.play') : t('media.pause')}
                >
                    {ended ? <RotateCcw /> : paused ? <Play /> : <Pause />}
                </ControlButton>
            )}
        />
    );
}

function VolumeControl() {
    const { t } = useUITranslation();
    return (
        <>
            <MuteButton
                render={(props, { muted }) => (
                    <ControlButton {...props} title={muted ? t('media.unmute') : t('media.mute')}>
                        {muted ? <VolumeX /> : <Volume2 />}
                    </ControlButton>
                )}
            />
            <VolumeSlider.Root label={t('media.volume')} className={cn(SLIDER, 'mx-2 w-12 @md:w-16')}>
                <VolumeSlider.Track className={SLIDER_TRACK}>
                    <VolumeSlider.Fill className={SLIDER_FILL} />
                </VolumeSlider.Track>
                <VolumeSlider.Thumb className={cn(THUMB, 'left-(--media-slider-fill)')} />
            </VolumeSlider.Root>
        </>
    );
}

function PictureInPictureControl() {
    const { t } = useUITranslation();
    return (
        <PiPButton
            render={(props, { pip }) => (
                <ControlButton {...props} title={pip ? t('media.exitPictureInPicture') : t('media.pictureInPicture')}>
                    <PictureInPicture2 />
                </ControlButton>
            )}
        />
    );
}

function FullscreenControl() {
    const { t } = useUITranslation();
    return (
        <FullscreenButton
            render={(props, { fullscreen }) => (
                <ControlButton {...props} title={fullscreen ? t('pdf.closeFullscreen') : t('pdf.fullscreen')}>
                    {fullscreen ? <Minimize2 /> : <Maximize2 />}
                </ControlButton>
            )}
        />
    );
}

/** A button of Video.js that looks as ours. Its name is the one of its tooltip. */
function ControlButton({
    title,
    value,
    ...props
}: React.ComponentProps<'button'> & {
    title: string;
    /** What the button shows, which is then in its name too. */
    value?: string;
}) {
    const name = value === undefined ? title : `${title}: ${value}`;
    return <Button variant="ghost" size="xs" {...props} aria-label={name} title={title} />;
}

function DownloadButton({ onDownload }: { onDownload: () => Promise<void> }) {
    const { t } = useUITranslation();
    const toast = useToast();
    const [isLoading, setIsLoading] = useState(false);
    const download = async () => {
        setIsLoading(true);
        try {
            await onDownload();
        } catch (error) {
            console.error('Failed to download the file of a player', error);
            toast({ status: 'error', title: t('store.failedToDownloadFile') });
        } finally {
            setIsLoading(false);
        }
    };
    return (
        <Button variant="ghost" size="xs" title={t('pdf.download')} isDisabled={isLoading} onClick={download}>
            <Download />
        </Button>
    );
}

const MENU =
    'm-0 max-h-60 min-w-28 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md';
const MENU_ITEM =
    'flex min-h-6 cursor-pointer items-center justify-between gap-3 rounded-sm px-2 py-1 text-xs outline-none data-highlighted:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

/** A menu of the player with its button. */
function PlayerMenu({ children }: { children: ReactNode }) {
    const [isOpen, setIsOpen] = useState(false);
    return (
        // biome-ignore lint/a11y/noStaticElementInteractions: it only hears the keys of the menu and of its button.
        <div
            className="contents"
            // Not left to Video.js, which ignores the key once the dialog around the player left it to the menu.
            data-handles-escape={isOpen || undefined}
            onKeyDown={(event) => {
                if (event.key !== 'Escape' || !isOpen) return;
                event.preventDefault();
                setIsOpen(false);
            }}
        >
            <Menu.Root side="top" align="end" open={isOpen} onOpenChange={setIsOpen}>
                {children}
            </Menu.Root>
        </div>
    );
}

function SpeedMenu() {
    const { t } = useUITranslation();
    const { playbackRate = 1 } = usePlayer(selectPlaybackRate) ?? {};
    const speed = `${playbackRate}×`;
    return (
        <PlayerMenu>
            <PlaybackRateRadioGroup.Root label={t('media.speed')}>
                <Menu.Trigger render={(props) => <ControlButton {...props} title={t('media.speed')} value={speed} />}>
                    <Gauge />
                    {speed}
                </Menu.Trigger>
                <Menu.Popup className={MENU} tabIndex={-1}>
                    <Menu.Content aria-label={t('media.speed')}>
                        <PlaybackRateRadioGroup.Options
                            renderItem={(props, { label, checked }) => (
                                <Menu.RadioItem {...props} className={MENU_ITEM}>
                                    {label}
                                    {checked && <Check className="size-3" />}
                                </Menu.RadioItem>
                            )}
                        />
                    </Menu.Content>
                </Menu.Popup>
            </PlaybackRateRadioGroup.Root>
        </PlayerMenu>
    );
}

function CaptionsMenu() {
    const { t } = useUITranslation();
    const { textTrackList = [], subtitlesShowing = false } = usePlayer(selectTextTrack) ?? {};
    if (!textTrackList.some(({ kind }) => kind === 'captions' || kind === 'subtitles')) return null;
    return (
        <PlayerMenu>
            <CaptionsRadioGroup.Root label={t('media.captions')}>
                <Menu.Trigger render={(props) => <ControlButton {...props} title={t('media.captions')} />}>
                    <Captions className={cn(subtitlesShowing && 'text-info')} />
                </Menu.Trigger>
                <Menu.Popup className={MENU} tabIndex={-1}>
                    <Menu.Content aria-label={t('media.captions')}>
                        <CaptionsRadioGroup.Options
                            renderItem={(props, { label, checked }) => (
                                <Menu.RadioItem {...props} className={MENU_ITEM}>
                                    {label}
                                    {checked && <Check className="size-3" />}
                                </Menu.RadioItem>
                            )}
                        />
                    </Menu.Content>
                </Menu.Popup>
            </CaptionsRadioGroup.Root>
        </PlayerMenu>
    );
}
