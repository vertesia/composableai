import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { usePictureSteps } from './usePictureSteps.js';

/** A player that shows the picture of a place a moment after it goes there. */
function playerOf(starts: number[], duration = 10) {
    const video = document.createElement('video');
    let callbacks = new Map<number, VideoFrameRequestCallback>();
    let count = 0;
    let time = 0;
    const visited: number[] = [];
    const pictureAt = (at: number) => starts.findLast((start) => start <= at + 1e-9) ?? 0;
    let isSlow = false;
    let isSeeking = false;
    const arrive = () => {
        isSeeking = false;
        const called = callbacks;
        callbacks = new Map();
        for (const callback of called.values())
            callback(0, { mediaTime: pictureAt(time), presentedFrames: ++count } as VideoFrameCallbackMetadata);
        video.dispatchEvent(new Event('seeked'));
    };
    const given = {
        duration,
        paused: true,
        pause: vi.fn(),
        requestVideoFrameCallback: (callback: VideoFrameRequestCallback) => {
            callbacks.set(++count, callback);
            return count;
        },
        cancelVideoFrameCallback: (id: number) => callbacks.delete(id),
    };
    for (const [name, value] of Object.entries(given))
        Object.defineProperty(video, name, { value, configurable: true, writable: true });
    Object.defineProperty(video, 'currentTime', {
        get: () => time,
        set: (value: number) => {
            if (!Number.isFinite(value)) throw new TypeError('The provided value is non-finite');
            time = value;
            visited.push(value);
            isSeeking = true;
            video.dispatchEvent(new Event('seeking'));
            if (!isSlow) queueMicrotask(arrive);
        },
    });
    Object.defineProperty(video, 'seeking', { get: () => isSeeking });
    return {
        video,
        visited,
        arrive,
        setSlow: (value: boolean) => {
            isSlow = value;
        },
    };
}

beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
    vi.stubGlobal('cancelAnimationFrame', clearTimeout);
});
afterEach(() => vi.unstubAllGlobals());

const every = (length: number, from = 0, to = 10) =>
    Array.from({ length: Math.round((to - from) / length) }, (_, i) => from + i * length);
async function setup(starts: number[], at: number) {
    const player = playerOf(starts, 15);
    const { result, unmount } = renderHook(() => usePictureSteps({ current: player.video }));
    await act(async () => {
        player.video.currentTime = at;
    });
    const step = (direction: 1 | -1, isRepeated?: boolean) => result.current(direction, isRepeated);
    const shownAfter = async (direction: 1 | -1) => {
        await act(() => step(direction));
        return starts.findLast((start) => start <= player.video.currentTime + 1e-9);
    };
    return { ...player, step, shownAfter, unmount };
}

it('goes over each picture, also where they become shorter', async () => {
    const slow = every(0.1, 0, 1);
    const starts = [...slow, ...every(1 / 30, 1, 2)];
    const { shownAfter } = await setup(starts, 0.7);
    for (const expected of [8, 9, 10, 11, 12, 13]) expect(await shownAfter(1)).toBe(starts[expected]);
    for (const expected of [12, 11, 10, 9, 8]) expect(await shownAfter(-1)).toBe(starts[expected]);

    const other = await setup(
        starts.map((start) => start),
        1.9,
    );
    for (const expected of [36, 35]) expect(await other.shownAfter(-1)).toBe(starts[expected]);
});

it('goes back from long pictures to short ones without passing any over', async () => {
    const starts = [...every(1 / 30, 0, 1), ...every(0.1, 1, 2)];
    const { shownAfter } = await setup(starts, 1.3);
    for (const expected of [32, 31, 30, 29, 28]) expect(await shownAfter(-1)).toBe(starts[expected]);
});

it('passes over no picture where a shorter one comes, as long as the next one together', async () => {
    const starts = [...every(0.1, 0, 1), 1, 1.033, 1.1, 1.2, 1.3];
    const { shownAfter } = await setup(starts, 0.85);
    for (const expected of [0.9, 1, 1.033, 1.1, 1.2]) expect(await shownAfter(1)).toBeCloseTo(expected);
    for (const expected of [1.1, 1.033, 1]) expect(await shownAfter(-1)).toBeCloseTo(expected);
});

it('goes to the next picture when the one on the screen is about to end', async () => {
    const starts = every(1 / 60);
    const { shownAfter } = await setup(starts, 1.0165);
    for (const expected of [61, 62, 63]) expect(await shownAfter(1)).toBe(starts[expected]);
});

it.each([0.5, 3, 12])('goes over a picture that stays for %s seconds, to the first one after it', async (held) => {
    const starts = [...every(1 / 60, 0, 1), ...every(1 / 60, 1 + held, 15)];
    const { shownAfter } = await setup(starts, 0.95);
    for (const expected of [58, 59, 60, 61]) expect(await shownAfter(1)).toBe(starts[expected]);
    for (const expected of [60, 59]) expect(await shownAfter(-1)).toBe(starts[expected]);
});

it('steps from the place that the player still goes to', async () => {
    const starts = every(0.1);
    const { step, shownAfter: _, ...player } = await setup(starts, 2);
    player.setSlow(true);
    player.video.currentTime = 8;
    const first = step(-1);
    player.setSlow(false);
    player.arrive();
    await act(() => first);
    expect(starts.findLast((start) => start <= player.video.currentTime)).toBe(starts[79]);
});

it.each<[string, (player: ReturnType<typeof playerOf>) => void]>([
    [
        'fails to read the file',
        ({ video }) => {
            video.dispatchEvent(new Event('error'));
        },
    ],
    [
        'plays',
        ({ video }) => {
            Object.assign(video, { paused: false });
            video.dispatchEvent(new Event('play'));
        },
    ],
    [
        'goes elsewhere',
        ({ video }) => {
            video.currentTime = 7;
        },
    ],
    [
        'gets another file',
        ({ video }) => {
            Object.assign(video, { duration: Number.NaN });
            video.dispatchEvent(new Event('emptied'));
        },
    ],
])('does not go on once the player %s, and can step again', async (_name, interrupt) => {
    const starts = every(0.1);
    const { step, shownAfter, ...player } = await setup(starts, 3);
    player.setSlow(true);
    const steps = [step(1), step(1), step(1)];
    interrupt(player);
    const { length } = player.visited;
    await act(() => Promise.all(steps));
    expect(player.visited).toHaveLength(length);

    Object.assign(player.video, { paused: true, duration: 10 });
    player.setSlow(false);
    await act(async () => {
        player.video.currentTime = 5;
    });
    expect(await shownAfter(1)).toBe(starts[51]);
});

it('leaves no step for later when a key is held', async () => {
    const starts = every(0.1);
    const { step, video, arrive, setSlow } = await setup(starts, 3);
    setSlow(true);
    const first = step(1);
    await step(1, true);
    setSlow(false);
    arrive();
    await act(() => first);
    expect(starts.findLast((start) => start <= video.currentTime)).toBe(starts[31]);
});

it('goes nowhere after the player is gone', async () => {
    const { step, visited, arrive, setSlow, unmount } = await setup(every(0.1), 3);
    setSlow(true);
    const first = step(1);
    await step(1);
    unmount();
    const { length } = visited;
    arrive();
    await first;
    expect(visited).toHaveLength(length);
});
