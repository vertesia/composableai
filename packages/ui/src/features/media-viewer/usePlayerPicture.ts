import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { roundTime } from '../pdf-viewer/annotations/time.js';
import type { PdfAnnotationTime } from '../pdf-viewer/annotations/types.js';

/**
 * How much later than a time the player is put, in seconds: Chrome goes to 4.099999 for 4.1, which can be the picture
 * before (chosen: less than half a millisecond, so that the time is still read back as it was).
 */
const SEEK_MARGIN = 0.0002;
/** How far the player can be from a time that it was put at, in seconds (chosen: less than any picture lasts). */
const SAME_TIME = 0.0015;

/** Puts a player at a time of an annotation. */
export const seek = (player: HTMLMediaElement, seconds: number) => {
    player.currentTime = seconds + SEEK_MARGIN;
};

const isSameTime = (a: number, b: number) => Math.abs(a - b) < SAME_TIME;

/** Where the player stops for a time: at its end, when the file was cut since. */
const placeOf = ({ duration }: HTMLMediaElement, seconds: number) =>
    Number.isFinite(duration) ? Math.min(seconds, duration) : seconds;

/** Whether the player is at a time that it was put at. */
export const isAt = (player: HTMLMediaElement, seconds: number) =>
    isSameTime(player.currentTime, placeOf(player, seconds));

/**
 * To the millisecond, upwards: a time just before the one of a picture shows the picture before it. What is added to a
 * whole number of milliseconds by the computation does not count.
 */
const roundTimeUp = (seconds: number) => Math.ceil(seconds * 1000 - 1e-4) / 1000;

interface PictureSize {
    width: number;
    height: number;
}

/** Where a picture is in the frame that it fits in, in CSS pixels. */
export function fitPicture(picture: PictureSize, frame: PictureSize) {
    const scale = Math.min(frame.width / picture.width, frame.height / picture.height);
    const [width, height] = [picture.width * scale, picture.height * scale];
    return { left: (frame.width - width) / 2, top: (frame.height - height) / 2, width, height };
}

/** The picture of a video on the screen: its own size and its place in the player. Nothing until both are known. */
export function usePictureBox(videoRef: RefObject<HTMLMediaElement | null>, isEnabled: boolean) {
    const [picture, setPicture] = useState<PictureSize & { box: ReturnType<typeof fitPicture> }>();
    useEffect(() => {
        const video = videoRef.current;
        if (!isEnabled || !(video instanceof HTMLVideoElement)) return;
        const measure = () => {
            const { videoWidth: width, videoHeight: height, clientWidth, clientHeight } = video;
            const isShown = width > 0 && height > 0 && clientWidth > 0 && clientHeight > 0;
            // Hidden, as behind another tab, it keeps its last place.
            if (!isShown) return;
            setPicture({
                width,
                height,
                box: fitPicture({ width, height }, { width: clientWidth, height: clientHeight }),
            });
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(video);
        // The second one: a recording can change its size on the way.
        const events = ['loadedmetadata', 'resize'];
        for (const event of events) video.addEventListener(event, measure);
        return () => {
            observer.disconnect();
            for (const event of events) video.removeEventListener(event, measure);
        };
    }, [videoRef, isEnabled]);
    return picture;
}

/**
 * How long a drawing without an end is shown while the video plays, in seconds (chosen: long enough to be seen and
 * read). On its picture alone, it would only flash.
 */
const SHOWN_FOR = 2;

/** What is drawn on a video is over its pictures at the times of the drawing, while it plays and while it is stopped. */
export function usePictureTime(videoRef: RefObject<HTMLMediaElement | null>, isEnabled: boolean) {
    /** Where the player is stopped. `undefined` while it plays or looks for a place, and before it showed any picture. */
    const [stoppedAt, setStoppedAt] = useState<number>();
    /** When the picture on the screen starts, as the browser tells for each one that it shows. */
    const shownTime = useRef<number>(undefined);
    /**
     * Whether the player was put at its place. Else it was paused there: its time can then be later than the last one at
     * which its picture counts as shown, and a drawing must not go away while its handle is held.
     */
    const isPut = useRef(true);
    /** The time of what is on the screen. `undefined` before any picture. */
    const now = useRef<number>(undefined);

    // Each picture can change what is shown, but most do not: only then is anything rendered again.
    const [version, setVersion] = useState(0);
    const { isShown, answers } = useMemo(() => {
        void version;
        const answers = new Map<string, { time: PdfAnnotationTime; wasShown: boolean }>();
        const isShown = (time: PdfAnnotationTime) => {
            const is = isIn(videoRef.current, now.current, time);
            answers.set(`${time.start}-${time.end}`, { time, wasShown: is });
            return is;
        };
        return { isShown, answers };
    }, [videoRef, version]);
    const answersRef = useRef(answers);
    answersRef.current = answers;

    useEffect(() => {
        const video = videoRef.current;
        if (!isEnabled || !(video instanceof HTMLVideoElement)) return;
        const show = (time: number | undefined) => {
            now.current = time;
            for (const { time: asked, wasShown } of answersRef.current.values()) {
                if (isIn(video, time, asked) === wasShown) continue;
                setVersion((current) => current + 1);
                return;
            }
        };
        const update = () => {
            const isStopped = video.paused && !video.seeking;
            setStoppedAt(isStopped ? video.currentTime : undefined);
            // Until the other picture is there, the last one is.
            if (isStopped) show(isPut.current || video.ended ? video.currentTime : shownTime.current);
        };
        // At the very start, it may show another picture: its poster.
        const start = () => {
            const isPictureShown = !video.poster && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
            if (video.currentTime > 0 || isPictureShown) update();
        };
        start();
        video.addEventListener('loadeddata', start);
        const put = () => {
            isPut.current = true;
        };
        video.addEventListener('seeking', put);
        const events = ['play', 'pause', 'seeking', 'seeked'];
        for (const event of events) video.addEventListener(event, update);
        // It plays another file, from the start.
        const forget = () => {
            shownTime.current = undefined;
            setStoppedAt(undefined);
            show(undefined);
        };
        video.addEventListener('emptied', forget);

        let request: number | undefined;
        const next = () => {
            request = video.requestVideoFrameCallback((_now, { mediaTime }) => {
                shownTime.current = mediaTime;
                if (!video.paused) isPut.current = false;
                // The time that it was put at is known better.
                if (!isPut.current) show(mediaTime);
                next();
            });
        };
        // Not in every browser that is still used.
        const hasPictures = 'requestVideoFrameCallback' in video;
        const onTime = () => !video.paused && !video.seeking && show(video.currentTime);
        if (hasPictures) next();
        else (video as HTMLMediaElement).addEventListener('timeupdate', onTime);
        return () => {
            for (const event of events) video.removeEventListener(event, update);
            video.removeEventListener('seeking', put);
            video.removeEventListener('loadeddata', start);
            video.removeEventListener('emptied', forget);
            (video as HTMLMediaElement).removeEventListener('timeupdate', onTime);
            if (request !== undefined) video.cancelVideoFrameCallback(request);
        };
    }, [videoRef, isEnabled]);

    /** Stops the player at a time, or at the picture that it shows. Returns the time. */
    const stopAt = useCallback(
        (seconds?: number) => {
            const video = videoRef.current;
            if (!video) return 0;
            video.pause();
            const shown = video.seeking ? undefined : shownTime.current;
            const time = seconds ?? (shown === undefined ? roundTime(video.currentTime) : roundTimeUp(shown));
            // Also where it is already: it then shows its picture instead of its poster.
            seek(video, time);
            return time;
        },
        [videoRef],
    );

    const isStoppedAt = (seconds: number) => {
        const video = videoRef.current;
        return video !== null && stoppedAt !== undefined && isSameTime(stoppedAt, placeOf(video, seconds));
    };
    return { stopAt, isStoppedAt, isStopped: stoppedAt !== undefined, isShown };
}

/** Whether the picture at a time is one of those that a drawing is on. */
function isIn(player: HTMLMediaElement | null, now: number | undefined, { start, end }: PdfAnnotationTime) {
    if (!player || now === undefined || now < placeOf(player, start) - SAME_TIME) return false;
    // Up to the end of the recording, it is also on the last picture, which stays there.
    const until = Math.max((end ?? start + SHOWN_FOR) - SAME_TIME, start + SAME_TIME);
    return now < until || (end ?? start) >= player.duration;
}
