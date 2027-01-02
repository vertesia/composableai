import { ContentNature, type ContentObject, POSTER_RENDITION_NAME, type VideoMetadata } from '@vertesia/common';
import { cn, Spinner } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { Video } from '@videojs/react/video';
import { useEffect, useRef, useState } from 'react';
import { useBrowserFileUrl } from '../document-viewer/useBrowserFileUrl.js';
import { AnnotatedMedia, type MediaAnnotationProps } from './AnnotatedMedia.js';
import { downloadMedia } from './downloadMedia.js';
import { WEB_SUPPORTED_VIDEO_FORMATS } from './formats.js';
import { PlayerFrame } from './PlayerFrame.js';
import { useCaptionTracks, type VideoCaptions } from './useCaptionTracks.js';
import { useStableMediaObject } from './useStableMediaObject.js';

interface VideoPanelProps extends MediaAnnotationProps {
    /** Direct signed URL — used as-is, no resolution. */
    url?: string;
    /** Storage path; resolved via `client.files.getDownloadUrl`. */
    source?: string;
    /**
     * ContentObject — picks an mp4/webm rendition or falls back to the original if web-supported. With `url` or `source`,
     * only its transcript is used, for the captions.
     */
    object?: ContentObject;
    /**
     * Captions, one WebVTT file per language. Without them, the captions come from the transcript of `object`, which
     * nobody may have checked: WCAG 1.2.2 asks for captions that match what is said.
     */
    captions?: VideoCaptions[];
    /** Extra classes for the wrapper. */
    className?: string;
}

/**
 * Renders a video from a direct URL, a storage source path, or a Vertesia ContentObject.
 * Resolution priority: `url` > `source` > `object`. Poster image only resolves in object mode.
 */
export function VideoPanel({
    url,
    source,
    object: givenObject,
    captions,
    className,
    annotations,
    headerContainer,
}: VideoPanelProps) {
    const playerRef = useRef<HTMLVideoElement>(null);
    // Not reloaded when the page reloads the same object (after an edit): a playing video goes on.
    const object = useStableMediaObject(givenObject);
    const { t } = useUITranslation();
    const { client } = useUserSession();
    const browserFileUrl = useBrowserFileUrl(client.files, source ?? object?.content?.source ?? url);
    // From the object as given: its transcript may arrive after the video has started.
    const captionTracks = useCaptionTracks(client.files, givenObject, captions);
    const [videoUrl, setVideoUrl] = useState<string | undefined>(url);
    const [posterUrl, setPosterUrl] = useState<string>();
    const [isLoading, setIsLoading] = useState<boolean>(!url && (!!source || !!object));

    const metadata = object?.metadata as VideoMetadata | undefined;
    const renditions = metadata?.renditions || [];
    const webRendition =
        renditions.find((r) => r.content.type === 'video/mp4') ||
        renditions.find((r) => r.content.type === 'video/webm');
    const isOriginalWebSupported = object?.content?.type && WEB_SUPPORTED_VIDEO_FORMATS.includes(object.content.type);
    const isFromObject = !url && !source;
    const poster = isFromObject ? renditions.find((r) => r.name === POSTER_RENDITION_NAME) : undefined;
    const showsObjectFallbackEmpty =
        isFromObject &&
        !!object &&
        object.metadata?.type === ContentNature.Video &&
        !webRendition &&
        !isOriginalWebSupported;

    const file = url ?? source ?? `${object?.id}:${object?.content?.source}:${object?.content?.etag}`;
    const shownFile = useRef<string>(undefined);
    useEffect(() => {
        // A copy of the same file that is made meanwhile replaces it in the player: a comment that is being written stays.
        if (shownFile.current !== file) {
            setVideoUrl(undefined);
            setPosterUrl(undefined);
        }
        shownFile.current = file;
        if (url && !client.files.isAuthenticatedDownloadUrl?.(url)) {
            setVideoUrl(url);
            setIsLoading(false);
            return;
        }

        // The one of a file that was replaced meanwhile can come last.
        let isReplaced = false;
        const show = (loaded: string) => {
            if (!isReplaced) setVideoUrl(loaded);
        };
        const load = async () => {
            try {
                if (url) {
                    show(await browserFileUrl({ url }));
                    return;
                }
                if (source) {
                    const downloadUrl = await client.files.getDownloadUrl(source);
                    show(await browserFileUrl(downloadUrl));
                    return;
                }

                if (!object) return;
                if (object.metadata?.type !== ContentNature.Video) return;

                let downloadUrl: Awaited<ReturnType<typeof client.files.getDownloadUrl>> | undefined;
                if (webRendition?.content?.source) {
                    downloadUrl = await client.files.getDownloadUrl(webRendition.content.source);
                } else if (isOriginalWebSupported && object.content?.source) {
                    downloadUrl = await client.files.getDownloadUrl(object.content.source);
                }
                if (downloadUrl) {
                    show(await browserFileUrl(downloadUrl));
                }
            } catch (error) {
                console.error('Failed to get video URL', error);
            } finally {
                if (!isReplaced) setIsLoading(false);
            }
        };

        if (url || source || object) {
            setIsLoading(true);
            void load();
        } else {
            setIsLoading(false);
        }
        return () => {
            isReplaced = true;
        };
    }, [file, url, source, object, webRendition, isOriginalWebSupported, client, browserFileUrl]);

    useEffect(() => {
        if (!poster?.content?.source) return;
        let isReplaced = false;
        client.files
            .getDownloadUrl(poster.content.source)
            .then(browserFileUrl)
            .then((loaded) => {
                if (!isReplaced) setPosterUrl(loaded);
            })
            .catch((error) => console.error('Failed to load poster image', error));
        return () => {
            isReplaced = true;
        };
    }, [poster, client, browserFileUrl]);

    if (showsObjectFallbackEmpty) {
        return (
            <div className={cn('flex h-[400px] items-center justify-center text-muted', className)}>
                <div className="text-center">
                    <p>{t('store.noVideoRendition')}</p>
                    <p className="text-sm mt-2">{t('store.videoFormatRequired')}</p>
                </div>
            </div>
        );
    }

    if (isLoading && !videoUrl) {
        return (
            <div className={cn('flex h-[400px] items-center justify-center', className)}>
                <Spinner size="md" />
            </div>
        );
    }

    if (!videoUrl) {
        return (
            <div className={cn('flex h-[400px] items-center justify-center text-muted', className)}>
                {t('media.failedToLoadVideo')}
            </div>
        );
    }

    const isAnnotated = annotations !== undefined || headerContainer !== undefined;
    const player = (
        <Video
            ref={playerRef}
            src={videoUrl}
            poster={posterUrl}
            // Or a phone would show it alone on its screen, with the controls of its browser.
            playsInline
            className="size-full object-contain"
            fallback={t('media.videoNotSupported')}
        >
            {captionTracks.map((track) => (
                <track key={track.src} kind="captions" src={track.src} srcLang={track.language} label={track.label} />
            ))}
        </Video>
    );
    if (!isAnnotated)
        return (
            <PlayerFrame
                playerRef={playerRef}
                isVideo
                // The page of an object has its download, which it can refuse, and so does who gives an address.
                onDownload={
                    source && !url && !givenObject ? () => downloadMedia(client.files, source, videoUrl) : undefined
                }
                className={cn('size-full', className)}
            >
                {player}
            </PlayerFrame>
        );
    return (
        <AnnotatedMedia
            annotations={annotations}
            headerContainer={headerContainer}
            playerRef={playerRef}
            isVideo
            className={className}
        >
            {player}
        </AnnotatedMedia>
    );
}
