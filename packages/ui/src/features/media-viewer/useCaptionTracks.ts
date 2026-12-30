import type { ZenoClient } from '@vertesia/client';
import type { ContentObject, TranscriptSegment } from '@vertesia/common';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useEffect, useMemo, useState } from 'react';
import { getDocumentLanguage } from '../document-viewer/documentLanguage.js';

/** A WebVTT file with the captions of a video in one language. */
export interface VideoCaptions {
    /** Storage path of the file. */
    source?: string;
    /** URL of the file, in place of `source`. */
    url?: string;
    /** Language of the captions, as a BCP 47 tag such as `fr` or `pt-BR`. */
    language: string;
    /** Name in the captions menu of the player. The name of the language by default. */
    label?: string;
}

export interface CaptionTrack {
    src: string;
    language?: string;
    label: string;
}

/** How long the last caption stays when the transcript does not say when it ends, in seconds (chosen). */
const LAST_CAPTION_SECONDS = 5;

function formatVttTime(seconds: number): string {
    const ms = Math.round(seconds * 1000);
    const pad = (value: number, length = 2) => String(value).padStart(length, '0');
    return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
}

function escapeVttText(text: string): string {
    return text
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replace(/\s*\n\s*/g, '\n')
        .trim();
}

/** Writes the timed segments of a transcript as WebVTT, naming the speaker at each change when there are several. */
export function transcriptToVtt(
    segments: readonly TranscriptSegment[],
    speakerLabel: (speaker: number) => string,
): string | undefined {
    // Numbered in the order they speak: the numbers of a transcript may start at 0.
    const speakers = [...new Set(segments.map((segment) => segment.speaker))].filter(
        (speaker) => speaker !== undefined,
    );
    let speaker: number | undefined;
    const cues = segments.flatMap((segment, index) => {
        const text = escapeVttText(segment.text);
        const end = segment.end ?? segments[index + 1]?.start ?? segment.start + LAST_CAPTION_SECONDS;
        if (!text || end <= segment.start) return [];
        const isNewSpeaker = speakers.length > 1 && segment.speaker !== undefined && segment.speaker !== speaker;
        speaker = segment.speaker;
        const number = speaker === undefined ? 0 : speakers.indexOf(speaker) + 1;
        const prefix = isNewSpeaker ? `${escapeVttText(speakerLabel(number))}: ` : '';
        return [`${formatVttTime(segment.start)} --> ${formatVttTime(end)}\n${prefix}${text}`];
    });
    return cues.length > 0 ? `WEBVTT\n\n${cues.join('\n\n')}\n` : undefined;
}

function languageName(language: string, displayLanguage: string): string {
    try {
        return new Intl.DisplayNames([displayLanguage], { type: 'language' }).of(language) ?? language;
    } catch {
        // Not a language tag.
        return language;
    }
}

/**
 * The caption tracks of a video: the ones given, else one made from the transcript of the object. Each is a file in
 * memory, because a browser loads no track from another origin into a player that does not ask for CORS.
 */
export function useCaptionTracks(
    files: ZenoClient['files'],
    object: ContentObject | undefined,
    captions: readonly VideoCaptions[] | undefined,
): CaptionTrack[] {
    const { t, i18n } = useUITranslation();
    const [tracks, setTracks] = useState<CaptionTrack[]>([]);

    // Compared by value: a page that reloads its object, or builds the list on each render, must not reload the tracks.
    const captionsKey = JSON.stringify(captions ?? []);
    const transcript = object?.transcript;
    // The transcript of an earlier version of the file does not match what is said in this one.
    const etag = object?.content?.etag;
    const isCurrent = !etag || (transcript?.etag ?? object?.text_etag) === etag;
    const vtt = useMemo(
        () =>
            isCurrent && transcript?.segments
                ? transcriptToVtt(transcript.segments, (number) => t('store.captionSpeaker', { number }))
                : undefined,
        [isCurrent, transcript, t],
    );
    const vttLanguage = getDocumentLanguage(object) ?? transcript?.segments?.[0]?.language;

    useEffect(() => {
        const given = JSON.parse(captionsKey) as VideoCaptions[];
        const urls: string[] = [];
        let active = true;
        const addTrack = (text: string, language: string | undefined, label: string | undefined): CaptionTrack => {
            const src = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
            urls.push(src);
            return {
                src,
                language,
                label: label ?? (language ? languageName(language, i18n.language) : t('store.captions')),
            };
        };
        const load = async ({ source, url, language, label }: VideoCaptions) => {
            const downloadUrl = url ?? (source ? (await files.getDownloadUrl(source)).url : undefined);
            if (!downloadUrl) return undefined;
            const response = await files.fetchDownloadUrl(downloadUrl);
            if (!response.ok) throw new Error(`Could not download captions (HTTP ${response.status})`);
            const text = await response.text();
            return active ? addTrack(text, language, label) : undefined;
        };

        if (given.length > 0) {
            void Promise.all(
                given.map((caption) =>
                    load(caption).catch((error: unknown) => {
                        console.error('Failed to load captions', error);
                        return undefined;
                    }),
                ),
            ).then((loaded) => {
                if (active) setTracks(loaded.filter((track) => track !== undefined));
            });
        } else {
            setTracks(vtt ? [addTrack(vtt, vttLanguage, undefined)] : []);
        }
        return () => {
            active = false;
            setTracks([]);
            for (const url of urls) URL.revokeObjectURL(url);
        };
    }, [captionsKey, vtt, vttLanguage, files, t, i18n.language]);

    return tracks;
}
