import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { roundTime } from '../pdf-viewer/annotations/time.js';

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

/** What is drawn on a video belongs to one of its pictures. It is seen while the player is stopped there. */
export function usePictureTime(videoRef: RefObject<HTMLMediaElement | null>, isEnabled: boolean) {
    /** Where the player is stopped. `undefined` while it plays or looks for a place, and before it showed any picture. */
    const [stoppedAt, setStoppedAt] = useState<number>();
    /** When the picture on the screen starts, as the browser tells for each one that it shows. */
    const shownTime = useRef<number>(undefined);
    useEffect(() => {
        const video = videoRef.current;
        if (!isEnabled || !(video instanceof HTMLVideoElement)) return;
        const update = () => setStoppedAt(video.paused && !video.seeking ? video.currentTime : undefined);
        // At the very start, it may show another picture: its poster.
        const start = () => {
            const isPictureShown = !video.poster && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
            if (video.currentTime > 0 || isPictureShown) update();
        };
        start();
        video.addEventListener('loadeddata', start);
        const events = ['play', 'pause', 'seeking', 'seeked'];
        for (const event of events) video.addEventListener(event, update);
        // It plays another file, from the start.
        const forget = () => {
            shownTime.current = undefined;
            setStoppedAt(undefined);
        };
        video.addEventListener('emptied', forget);

        let request: number | undefined;
        const next = () => {
            // Not in every browser that is still used.
            request = video.requestVideoFrameCallback?.((_now, { mediaTime }) => {
                shownTime.current = mediaTime;
                next();
            });
        };
        next();
        return () => {
            for (const event of events) video.removeEventListener(event, update);
            video.removeEventListener('loadeddata', start);
            video.removeEventListener('emptied', forget);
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

    const isStoppedAt = useCallback(
        (seconds: number) => {
            const video = videoRef.current;
            return video !== null && stoppedAt !== undefined && isSameTime(stoppedAt, placeOf(video, seconds));
        },
        [videoRef, stoppedAt],
    );
    return { stopAt, isStoppedAt, isStopped: stoppedAt !== undefined };
}
