import {
    AUDIO_RENDITION_NAME,
    type AudioMetadata,
    type AudioResult,
    ContentNature,
    type ContentObject,
} from '@vertesia/common';
import { cn, Spinner } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { Audio } from '@videojs/react/audio';
import { useEffect, useRef, useState } from 'react';
import { useBrowserFileUrl } from '../document-viewer/useBrowserFileUrl.js';
import { AnnotatedMedia, type MediaAnnotationProps } from './AnnotatedMedia.js';
import { downloadMedia } from './downloadMedia.js';
import { WEB_SUPPORTED_AUDIO_FORMATS } from './formats.js';
import { PlayerFrame } from './PlayerFrame.js';
import { useStableMediaObject } from './useStableMediaObject.js';

interface AudioPanelProps extends MediaAnnotationProps {
    /** Direct signed URL — used as-is, no resolution. */
    url?: string;
    /** Storage path; resolved via `client.files.getDownloadUrl`. */
    source?: string;
    /** ContentObject — uses the audio rendition or falls back to the original if web-supported. */
    object?: ContentObject;
    /** Audio result metadata used to make raw PCM playable in browser media controls. */
    audio?: AudioResult;
    /** Extra classes for the wrapper. */
    className?: string;
}

export interface PcmFormat {
    sampleRate: number;
    channels: number;
}

function pcmFormat(audio?: AudioResult): PcmFormat | undefined {
    if (
        audio?.container !== 'raw' ||
        audio.codec !== 'pcm' ||
        audio.sample_encoding !== 'int16' ||
        audio.byte_order !== 'little' ||
        !audio.sample_rate ||
        !audio.channels
    ) {
        return undefined;
    }

    return { sampleRate: audio.sample_rate, channels: audio.channels };
}

/** Wrap provider PCM16-LE bytes in a WAV header so browser media controls can decode them. */
export function pcm16LeToWav(pcm: ArrayBuffer, format: PcmFormat): Blob {
    const headerSize = 44;
    const bytesPerSample = 2;
    const blockAlign = format.channels * bytesPerSample;
    const bytesPerSecond = format.sampleRate * blockAlign;
    const wav = new ArrayBuffer(headerSize);
    const view = new DataView(wav);
    const writeAscii = (offset: number, value: string) => {
        for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index));
    };

    writeAscii(0, 'RIFF');
    view.setUint32(4, 36 + pcm.byteLength, true);
    writeAscii(8, 'WAVE');
    writeAscii(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, format.channels, true);
    view.setUint32(24, format.sampleRate, true);
    view.setUint32(28, bytesPerSecond, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeAscii(36, 'data');
    view.setUint32(40, pcm.byteLength, true);

    return new Blob([wav, pcm], { type: 'audio/wav' });
}

/**
 * Renders an audio player from a direct URL, a storage source path, or a Vertesia ContentObject.
 * Resolution priority: `url` > `source` > `object`.
 */
export function AudioPanel({
    url,
    source,
    object: givenObject,
    audio,
    className,
    annotations,
    headerContainer,
}: AudioPanelProps) {
    const playerRef = useRef<HTMLAudioElement>(null);
    // Not reloaded when the page reloads the same object (after an edit).
    const object = useStableMediaObject(givenObject);
    const { t } = useUITranslation();
    const { client } = useUserSession();
    const browserFileUrl = useBrowserFileUrl(client.files, source ?? object?.content?.source ?? url);
    const [audioUrl, setAudioUrl] = useState<string | undefined>(url);
    const [isLoading, setIsLoading] = useState<boolean>(!url && (!!source || !!object));

    const metadata = object?.metadata as AudioMetadata | undefined;
    const renditions = metadata?.renditions || [];
    const audioRendition = renditions.find((r) => r.name === AUDIO_RENDITION_NAME);
    const isOriginalWebSupported = object?.content?.type && WEB_SUPPORTED_AUDIO_FORMATS.includes(object.content.type);
    const showsObjectFallbackEmpty =
        !!object && object.metadata?.type === ContentNature.Audio && !audioRendition && !isOriginalWebSupported;

    const file = url ?? source ?? `${object?.id}:${object?.content?.source}:${object?.content?.etag}`;
    const shownFile = useRef<string>(undefined);
    useEffect(() => {
        let generatedUrl: string | undefined;
        const controller = new AbortController();
        const { signal } = controller;
        // A copy of the same file that is made meanwhile replaces it in the player: a comment that is being written stays.
        if (shownFile.current !== file || audio) setAudioUrl(undefined);
        shownFile.current = file;

        const setPlayableUrl = async (downloadUrl: string) => {
            signal.throwIfAborted();
            const format = pcmFormat(audio);
            if (!format) {
                if (!signal.aborted) setAudioUrl(downloadUrl);
                return;
            }

            const response = await fetch(downloadUrl, { signal });
            if (!response.ok) throw new Error(`Failed to fetch PCM audio: ${response.status}`);
            const pcm = await response.arrayBuffer();
            signal.throwIfAborted();
            generatedUrl = URL.createObjectURL(pcm16LeToWav(pcm, format));
            setAudioUrl(generatedUrl);
        };

        const load = async () => {
            try {
                if (url) {
                    await setPlayableUrl(
                        client.files.isAuthenticatedDownloadUrl?.(url) ? await browserFileUrl({ url }) : url,
                    );
                    return;
                }

                if (source) {
                    const downloadUrl = await client.files.getDownloadUrl(source);
                    await setPlayableUrl(await browserFileUrl(downloadUrl));
                    return;
                }

                if (!object) return;
                if (object.metadata?.type !== ContentNature.Audio) return;

                let downloadUrl: Awaited<ReturnType<typeof client.files.getDownloadUrl>> | undefined;
                if (audioRendition?.content?.source) {
                    downloadUrl = await client.files.getDownloadUrl(audioRendition.content.source);
                } else if (isOriginalWebSupported && object.content?.source) {
                    downloadUrl = await client.files.getDownloadUrl(object.content.source);
                }
                if (downloadUrl) {
                    await setPlayableUrl(await browserFileUrl(downloadUrl));
                }
            } catch (error) {
                if (!signal.aborted) console.error('Failed to get audio URL', error);
            } finally {
                if (!signal.aborted) {
                    setIsLoading(false);
                }
            }
        };

        if (url || source || object) {
            setIsLoading(true);
            void load();
        } else {
            setIsLoading(false);
        }
        return () => {
            controller.abort();
            if (generatedUrl) {
                URL.revokeObjectURL(generatedUrl);
            }
        };
    }, [file, url, source, object, audio, audioRendition, isOriginalWebSupported, client, browserFileUrl]);

    if (showsObjectFallbackEmpty) {
        return (
            <div className={`flex justify-center items-center h-[200px] text-muted ${className ?? ''}`.trim()}>
                <div className="text-center">
                    <p>{t('store.noAudioRendition')}</p>
                    <p className="text-sm mt-2">{t('store.audioFormatRequired')}</p>
                </div>
            </div>
        );
    }

    if (isLoading && !audioUrl) {
        return (
            <div className={`flex justify-center items-center h-[200px] ${className ?? ''}`.trim()}>
                <Spinner size="md" />
            </div>
        );
    }

    if (!audioUrl) {
        return (
            <div className={`flex justify-center items-center h-[200px] text-muted ${className ?? ''}`.trim()}>
                {t('media.failedToLoadAudio')}
            </div>
        );
    }

    const isAnnotated = annotations !== undefined || headerContainer !== undefined;
    const player = <Audio ref={playerRef} src={audioUrl} fallback={t('media.audioNotSupported')} />;
    if (!isAnnotated)
        return (
            <div className={cn('flex flex-col items-center', className)}>
                <PlayerFrame
                    playerRef={playerRef}
                    // The page of an object has its download, which it can refuse, and so does who gives an address.
                    onDownload={
                        source && !url && !givenObject
                            ? () => downloadMedia(client.files, source, audioUrl, pcmFormat(audio) && 'audio.wav')
                            : undefined
                    }
                    className="w-full max-w-2xl rounded-md border border-border pt-1"
                >
                    {player}
                </PlayerFrame>
            </div>
        );
    const isOpen = annotations !== undefined && annotations.visibility?.isShown !== false;
    return (
        <AnnotatedMedia
            annotations={annotations}
            headerContainer={headerContainer}
            playerRef={playerRef}
            // Without the list, as high as the player. The layout needs a height to share.
            className={cn(isOpen ? 'h-full' : 'h-20', className)}
        >
            {player}
        </AnnotatedMedia>
    );
}
