import { type RefObject, useCallback, useEffect, useRef } from 'react';

/** How many of them are a picture apart. The next ones are each twice as far (chosen: most recordings need no more). */
const CLOSE_TRIES = 3;
/** How long a picture lasts while the video did not tell, in seconds (chosen: as in the fastest usual recordings). */
const SHORTEST_PICTURE = 1 / 60;
/** How far from the edge of a picture it goes: a browser can take the edge itself for the picture before. */
const MARGIN = SHORTEST_PICTURE / 2;
/** What is gone over at once in a browser that does not tell which picture it shows (chosen: a usual picture). */
const BLIND_STEP = 1 / 30;
/** How many places are tried for another picture (chosen: a recording of a screen can show one for some 15 seconds). */
const MAX_TRIES = 12;
/**
 * How many times the page is drawn before a place counts as having the same picture, once the player is there (chosen: a
 * tenth of a second). Not a time: a busy page is drawn less often, and is told of its pictures as late.
 */
const DRAWN_BEFORE = 6;

/**
 * Goes to the next picture of a video, or to the one before. No browser has it, nor tells how long a picture lasts: it
 * only tells when the one that it shows starts, so the player goes on until that changes.
 */
export function usePictureSteps(playerRef: RefObject<HTMLMediaElement | null>) {
    /** When the picture on the screen starts. */
    const shown = useRef<number>(undefined);
    /** How long a picture lasts, as far as it was seen. */
    const length = useRef<number>(undefined);
    useEffect(() => {
        const video = playerRef.current;
        if (!(video instanceof HTMLVideoElement)) return;
        const learn = (seconds: number) => {
            if (seconds > 0) length.current = Math.min(length.current ?? seconds, seconds);
        };
        let count: number | undefined;
        let request: number | undefined;
        const next = () => {
            request = video.requestVideoFrameCallback?.((_now, { mediaTime, presentedFrames }) => {
                // One after the other, while it plays.
                if (!video.paused && shown.current !== undefined && presentedFrames === (count ?? 0) + 1)
                    learn(mediaTime - shown.current);
                shown.current = mediaTime;
                count = presentedFrames;
                next();
            });
        };
        next();
        const forget = () => {
            shown.current = undefined;
            length.current = undefined;
        };
        video.addEventListener('emptied', forget);
        return () => {
            video.removeEventListener('emptied', forget);
            if (request !== undefined) video.cancelVideoFrameCallback(request);
        };
    }, [playerRef]);

    /** The steps that are still to be done, backwards when negative: the user can be faster than the player. */
    const wanted = useRef(0);
    const going = useRef<AbortController>(undefined);
    useEffect(() => () => going.current?.abort(), []);
    return useCallback(
        async (direction: 1 | -1, isRepeated = false) => {
            const video = playerRef.current;
            if (!(video instanceof HTMLVideoElement) || video.error) return;
            if (!(video.duration > 0 && Number.isFinite(video.duration))) return;
            // A key that is held does not go on once it is released.
            if (going.current && isRepeated) return;
            wanted.current += direction;
            if (going.current) return;
            video.pause();
            const controller = new AbortController();
            going.current = controller;
            const run: Run = { signal: controller.signal };
            // Whatever else the user does then ends it: to play, to go to another place, or to open another file. So does a file that cannot be read on.
            const stop = () => controller.abort();
            const { signal } = controller;
            video.addEventListener('play', () => !video.paused && stop(), { signal });
            video.addEventListener('emptied', stop, { signal });
            video.addEventListener('error', stop, { signal });
            const stopElsewhere = () => Math.abs(video.currentTime - (run.to ?? Number.NaN)) > 0.001 && stop();
            video.addEventListener('seeking', stopElsewhere, { signal });
            try {
                while (wanted.current !== 0 && !signal.aborted) {
                    const next = wanted.current > 0 ? 1 : -1;
                    wanted.current -= next;
                    await goToPicture(video, next, shown, length, run);
                }
            } finally {
                stop();
                wanted.current = 0;
                going.current = undefined;
            }
        },
        [playerRef],
    );
}

interface Run {
    signal: AbortSignal;
    /** Where it is going. */
    to?: number;
}

async function goToPicture(
    video: HTMLVideoElement,
    direction: 1 | -1,
    shown: RefObject<number | undefined>,
    length: RefObject<number | undefined>,
    run: Run,
) {
    // The user went somewhere that is not there yet: from that picture, not from the one that is still shown.
    if (video.seeking) await goTo(video, video.currentTime, run);
    if (run.signal.aborted) return;
    const from = shown.current;
    if (from === undefined || video.currentTime < from - 0.001) {
        await goTo(video, video.currentTime + direction * BLIND_STEP, run);
        return;
    }
    const isSame = () => !run.signal.aborted && shown.current === from;
    if (direction < 0) {
        for (let i = 0; i < MAX_TRIES && isSame(); i++) {
            const to = from - MARGIN - i * SHORTEST_PICTURE;
            await goTo(video, to, run);
            if (to <= 0) return;
        }
        return;
    }

    /** The last place that is known to have the same picture. */
    let last = Math.max(from, video.currentTime);
    const step = length.current ?? SHORTEST_PICTURE;
    // Just before the next one is expected, which tells that no other is between them, then in the middle of each.
    const placeAt = (i: number) => {
        if (i === 0) return from + step - MARGIN;
        return from + step * (i <= CLOSE_TRIES ? i + 0.5 : (CLOSE_TRIES + 0.5) * 2 ** (i - CLOSE_TRIES));
    };
    let first = 0;
    while (placeAt(first) <= last) first++;
    for (let i = first; i < first + MAX_TRIES && isSame(); i++) {
        const to = placeAt(i);
        await goTo(video, to, run);
        if (isSame()) last = to;
        if (to >= video.duration) break;
    }
    let next = shown.current;
    if (run.signal.aborted || next === undefined || next === from) return;
    // The pictures of a recording can have different lengths: it looks back for those that it passed over, first just
    // before the one that it found, then in the middle, as there can be many.
    for (let i = 0; i < 2 * MAX_TRIES && next - last > 1.1 * SHORTEST_PICTURE; i++) {
        const to = i % 2 === 0 ? next - MARGIN : (last + next) / 2;
        await goTo(video, to, run);
        if (run.signal.aborted) return;
        if (isSame()) last = to;
        else next = shown.current ?? next;
    }
    if (isSame()) await goTo(video, next + MARGIN, run);
    length.current = Math.min(length.current ?? next - from, next - from);
}

/** Done once the picture of that place is on the screen, or the run is over. */
const goTo = (video: HTMLVideoElement, seconds: number, run: Run) =>
    new Promise<void>((resolve) => {
        const controller = new AbortController();
        const { signal } = controller;
        let drawing = 0;
        let request: number | undefined;
        const end = () => {
            controller.abort();
            cancelAnimationFrame(drawing);
            if (request !== undefined) video.cancelVideoFrameCallback(request);
            resolve();
        };
        // After the one that remembers it, which was asked for before.
        request = video.requestVideoFrameCallback?.(end);
        video.addEventListener(
            'seeked',
            () => {
                // None may come when it is the same picture.
                const wait = (times: number) => {
                    drawing = requestAnimationFrame(() => (times > 1 ? wait(times - 1) : end()));
                };
                if (request === undefined) end();
                else wait(DRAWN_BEFORE);
            },
            { signal },
        );
        run.signal.addEventListener('abort', end, { signal });
        run.to = Math.min(Math.max(0, seconds), video.duration);
        video.currentTime = run.to;
    });
