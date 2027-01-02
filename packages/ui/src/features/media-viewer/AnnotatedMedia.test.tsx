import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ContentObject } from '@vertesia/common';
import { ToastProvider } from '@vertesia/ui/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import type { PdfAnnotation, PdfAnnotations } from '../pdf-viewer/annotations/types.js';

const { files } = vi.hoisted(() => ({
    files: {
        isAuthenticatedDownloadUrl: () => false,
        getDownloadUrl: vi.fn(async (source: string) => ({ url: `https://signed.example/${source}` })),
    },
}));
// jsdom has no layout, so it can't scroll
Element.prototype.scrollIntoView = () => undefined;

vi.mock('@vertesia/ui/session', async (importOriginal) => {
    const client = { files };
    return { ...(await importOriginal<object>()), useUserSession: () => ({ client }) };
});
vi.mock('../user/index.js', () => ({ UserInfo: ({ userRef }: { userRef: string }) => <span>{userRef}</span> }));

import { AudioPanel } from './AudioPanel';
import { VideoPanel } from './VideoPanel';

const video1 = {
    id: 'v1',
    content: { source: 'visit.mp4', type: 'video/mp4', etag: 'e1' },
    metadata: { type: 'video' },
} as unknown as ContentObject;
const common = { page: 1, shape: { type: 'moment' as const }, author: 'user:1', canEdit: true, canDelete: true };
const items: PdfAnnotation[] = [
    { ...common, id: 'part', time: { start: 6.123, end: 9 }, text: 'Too fast' },
    { ...common, id: 'moment', time: { start: 2.5 }, text: 'Who is this?' },
    { ...common, id: 'earlier', time: { start: 1 }, text: 'Cut since', isOnEarlierFile: true },
];

beforeEach(() => {
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        },
    );
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

async function setup(given: Partial<PdfAnnotations> = {}) {
    const annotations = {
        items,
        canAdd: true,
        onCreate: vi.fn(async () => 'new'),
        onChange: vi.fn(async () => {}),
        onDelete: vi.fn(async () => {}),
        ...given,
    };
    const header = document.body.appendChild(document.createElement('div'));
    const draw = (shown?: PdfAnnotations, object = video1) => (
        <ToastProvider>
            <VideoPanel object={object} annotations={shown} headerContainer={header} />
        </ToastProvider>
    );
    const { container, rerender } = renderWithProviders(draw());
    await vi.waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    const video = container.querySelector('video') as HTMLVideoElement;
    const setDuration = (value: number) => {
        Object.defineProperty(video, 'duration', { value, configurable: true });
        fireEvent.durationChange(video);
    };
    setDuration(12);
    rerender(draw(annotations));
    // It goes on when the annotations come.
    expect(container.querySelector('video')).toBe(video);
    const seek = (time: number) => {
        video.currentTime = time;
        fireEvent.timeUpdate(video);
    };
    await act(async () => seek(0));
    const show = (object: ContentObject) => rerender(draw(annotations, object));
    return { user: userEvent.setup(), annotations, video, seek, show, setDuration };
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
/** Without the pointer: all is at the same place in jsdom, so the handle of the list would take it. */
async function write(user: ReturnType<typeof userEvent.setup>, name: string, text: string) {
    act(() => field(name).focus());
    await user.clear(field(name));
    await user.keyboard(text);
}

it('comments on the moment that is shown, or on a part', async () => {
    const { user, annotations, video, seek } = await setup();
    await act(async () => seek(3.45678));
    await user.click(button('Comment at 0:03'));
    expect(video.pause).toHaveBeenCalled();
    expect(field('Start').value).toBe('0:03.457');
    expect(field('End').value).toBe('');
    await user.keyboard('Here');
    // Another text is not started while this one is not saved.
    expect(button('Comment at 0:03')).toHaveProperty('disabled', true);

    await write(user, 'End', '0:03');
    expect(screen.getByText('The end must be after the start')).toBeTruthy();
    expect(button('Save')).toHaveProperty('disabled', true);
    await write(user, 'End', 'soon');
    expect(screen.getByText(/^Write a time such as/)).toBeTruthy();
    await write(user, 'Start', '0:13');
    expect(screen.getByText('The recording lasts only 0:12')).toBeTruthy();
    await write(user, 'Start', '0:03.457');
    await act(async () => seek(5));
    await user.click(button('Use the current time: End'));
    expect(field('End').value).toBe('0:05');
    await user.click(button('Save'));
    expect(annotations.onCreate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
            page: 1,
            shape: { type: 'moment' },
            time: { start: 3.457, end: 5 },
            text: 'Here',
        }),
    );
});

it('keeps what is being written when a copy of the video for the browser is ready', async () => {
    const { user, video, show } = await setup();
    await user.click(button('Comment at 0:00'));
    await user.keyboard('Here');
    const copy = { name: 'web', content: { source: 'web.mp4', type: 'video/mp4' } };
    show({ ...video1, metadata: { type: 'video', renditions: [copy] } } as unknown as ContentObject);
    await vi.waitFor(() => expect(video.src).toBe('https://signed.example/web.mp4'));
    expect(video.isConnected).toBe(true);
    expect(screen.getByDisplayValue('Here')).toBeTruthy();
});

it('goes to a comment from the line of time, and changes only what the user changes', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    const { user, annotations, video } = await setup();
    const line = screen.getByRole('group', { name: 'Comments on the line of time' });
    expect(
        within(line)
            .getAllByRole('button')
            .map((marker) => [marker.getAttribute('aria-label'), marker.style.left, marker.style.width]),
    ).toEqual([
        // A moment is in the middle of its button.
        ['Comment · 0:02.5: Who is this?', '238px', '24px'],
        ['Comment · \u20660:06.1\u00a0–\u2060\u00a00:09\u2069: Too fast', '612.3px', '287.7px'],
    ]);
    await user.click(within(line).getAllByRole('button')[1]);
    expect(video.pause).toHaveBeenCalled();
    expect(video.currentTime).toBeCloseTo(6.123, 3);

    await user.click(button(/^Edit the annotation: Comment · .0:06.1/));
    await user.clear(field('End'));
    await user.click(button('Save'));
    expect(annotations.onChange).toHaveBeenCalledExactlyOnceWith(
        items[0],
        expect.objectContaining({ time: { start: 6.123 }, text: 'Too fast' }),
    );
});

it('does not go to the time of a comment on an earlier file', async () => {
    const { user, video } = await setup();
    await user.click(button('3 annotations'));
    await user.click(screen.getByText('Cut since'));
    expect(video.currentTime).toBe(0);
});

it('draws on the picture that is shown, and shows it while that one is, also during playback', async () => {
    let tell: VideoFrameRequestCallback | undefined;
    Object.assign(HTMLVideoElement.prototype, {
        requestVideoFrameCallback: (callback: VideoFrameRequestCallback) => {
            tell = callback;
            return 1;
        },
        cancelVideoFrameCallback: () => {},
    });
    for (const [name, value] of Object.entries({
        videoWidth: 200,
        videoHeight: 100,
        clientWidth: 400,
        clientHeight: 300,
    }))
        vi.spyOn(HTMLVideoElement.prototype, name as 'videoWidth', 'get').mockReturnValue(value);
    const { user, annotations, video, show } = await setup();
    const stopped = (isStopped: boolean) => {
        Object.defineProperty(video, 'paused', { value: isStopped, configurable: true });
        for (const name of isStopped ? ['seeking', 'seeked'] : ['play']) fireEvent(video, new Event(name));
    };
    // The picture started a little before the time of the player. Its time is rounded up, so as not to be the one before.
    video.currentTime = 3.05;
    act(() => tell?.(0, { mediaTime: 3.0333333 } as VideoFrameCallbackMetadata));
    await user.click(button('Rectangle'));
    expect(video.currentTime).toBeCloseTo(3.034, 3);
    // Nothing is drawn before the player is there.
    const isWaiting = () => document.querySelector('[data-waits-for-picture]') !== null;
    expect(isWaiting()).toBe(true);
    const surface = screen.getByRole('application', { name: 'Draw on the image' });
    const crosshair = () => surface.parentElement?.querySelector('circle') ?? null;
    fireEvent.keyDown(surface, { key: 'ArrowRight' });
    expect(crosshair()).toBeNull();
    act(() => stopped(true));
    expect(isWaiting()).toBe(false);
    fireEvent.keyDown(surface, { key: 'ArrowRight' });
    expect(crosshair()).not.toBeNull();

    // Between the black bars above and below the picture.
    const layer = surface.parentElement as HTMLElement;
    expect(layer.style).toMatchObject({ left: '0px', top: '50px', width: '400px', height: '200px' });
    layer.getBoundingClientRect = () => new DOMRect(0, 50, 400, 200);
    fireEvent.click(surface, { clientX: 100, clientY: 100 });
    fireEvent.click(surface, { clientX: 200, clientY: 150 });
    await vi.waitFor(() => expect(annotations.onCreate).toHaveBeenCalledOnce());
    const [drawing] = vi.mocked(annotations.onCreate).mock.calls[0] as unknown as [PdfAnnotation];
    expect(drawing).toMatchObject({ page: 1, time: { start: 3.034 }, shape: { type: 'square' } });
    expect((drawing.shape as { rect: number[] }).rect.map(Math.round)).toEqual([211, 211, 421, 316]);

    // Another picture ends the tool.
    video.currentTime = 7;
    fireEvent.seeking(video);
    expect(screen.queryByRole('application')).toBeNull();

    annotations.items = [{ ...common, ...drawing, id: 'drawn' }];
    show({ ...video1 });
    const drawn = () => layer.querySelectorAll('svg rect').length > 0;
    // Two seconds, so that it is seen.
    for (const [time, isStopped, isSeen] of [
        [3, true, false],
        [3.0342, true, true],
        [5, true, true],
        [5.04, true, false],
    ] as const) {
        video.currentTime = time;
        act(() => stopped(isStopped));
        expect(drawn()).toBe(isSeen);
    }

    // It comes and goes while the video plays, with the pictures.
    video.currentTime = 2;
    act(() => stopped(true));
    act(() => stopped(false));
    for (const [mediaTime, isSeen] of [
        [2.9, false],
        [3.04, true],
        [4.9, true],
        [5.1, false],
    ] as const) {
        video.currentTime = mediaTime;
        act(() => tell?.(0, { mediaTime } as VideoFrameCallbackMetadata));
        expect(drawn()).toBe(isSeen);
    }

    // Paused while its last picture is shown, it stays: its handle may be what paused the player.
    act(() => tell?.(0, { mediaTime: 5 } as VideoFrameCallbackMetadata));
    video.currentTime = 5.04;
    Object.defineProperty(video, 'paused', { value: true, configurable: true });
    fireEvent.pause(video);
    expect(drawn()).toBe(true);

    // On the same picture, a tool keeps its time.
    video.currentTime = 3.0342;
    act(() => stopped(true));
    act(() => tell?.(0, { mediaTime: 3.02 } as VideoFrameCallbackMetadata));
    await user.click(button('Rectangle'));
    expect(video.currentTime).toBeCloseTo(3.0342, 4);
    await user.keyboard('{Escape}');

    // One that is later than the end is on the last picture: what is added there has the time of that picture.
    annotations.items = [{ ...common, ...drawing, id: 'late', time: { start: 30 } }];
    show({ ...video1 });
    video.currentTime = 12;
    act(() => stopped(true));
    expect(drawn()).toBe(true);
    act(() => tell?.(0, { mediaTime: 11.96 } as VideoFrameCallbackMetadata));
    await user.click(button('Rectangle'));
    expect(video.currentTime).toBeCloseTo(11.96, 3);
    // Another file: what was there is not on it.
    fireEvent.emptied(video);
    expect(screen.queryByRole('application')).toBeNull();
    expect(drawn()).toBe(false);
});

it('adds a comment to a sound as a draft, which has no other tools', async () => {
    const onCreate = vi.fn(async () => 'new');
    const annotations = { items: [], canAdd: true, onCreate, onPublish: vi.fn() } as unknown as PdfAnnotations;
    const user = userEvent.setup();
    renderWithProviders(
        <ToastProvider>
            <AudioPanel
                object={
                    {
                        ...video1,
                        content: { source: 'talk.mp3', type: 'audio/mpeg' },
                        metadata: { type: 'audio' },
                    } as ContentObject
                }
                annotations={annotations}
            />
        </ToastProvider>,
    );
    await screen.findByRole('button', { name: 'Add as drafts' });
    const sound = document.querySelector('audio') as HTMLAudioElement;
    Object.defineProperty(sound, 'duration', { value: 12, configurable: true });
    await act(async () => void fireEvent.durationChange(sound));
    await act(async () => void fireEvent.timeUpdate(sound));
    await user.click(button('Add as drafts'));
    await user.click(button('Comment at 0:00'));
    await user.keyboard('Who speaks?');
    await user.click(button('Save'));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ text: 'Who speaks?', isDraft: true }));
});

it('tells that the file cannot be played', async () => {
    // jsdom has no errors of media: the player looks for them when it starts.
    Object.defineProperty(HTMLMediaElement.prototype, 'error', { value: null, configurable: true });
    const { video } = await setup();
    expect(screen.queryByRole('alert')).toBeNull();
    Object.defineProperty(video, 'error', { value: { code: 4, message: 'Not supported' }, configurable: true });
    await act(async () => void fireEvent.error(video));
    expect(screen.getByRole('alert').textContent).toBe('Failed to load video');
    Reflect.deleteProperty(HTMLMediaElement.prototype, 'error');
});

it('shows what is drawn on the first picture once that one is there, and not on a poster', async () => {
    const shape = { type: 'square' as const, rect: [10, 10, 50, 50] as [number, number, number, number] };
    const { video } = await setup({ items: [{ ...common, shape, id: 'first', time: { start: 0 } }] });
    for (const [name, value] of Object.entries({ videoWidth: 640, videoHeight: 320, readyState: 2 }))
        Object.defineProperty(video, name, { value, configurable: true });
    for (const name of ['clientWidth', 'clientHeight'])
        Object.defineProperty(video, name, { value: 400, configurable: true });
    const isDrawn = () => video.parentElement?.querySelector('svg rect') != null;
    video.poster = 'https://signed.example/poster.jpg';
    fireEvent.loadedMetadata(video);
    fireEvent.loadedData(video);
    expect(isDrawn()).toBe(false);
    video.removeAttribute('poster');
    fireEvent.loadedData(video);
    expect(isDrawn()).toBe(true);
});

it('checks a start once it is known how long the recording is, and takes the one at its end', async () => {
    const { user, seek, setDuration } = await setup();
    act(() => setDuration(Number.NaN));
    await user.click(button('Comment at 0:00'));
    await user.keyboard('Here');
    await write(user, 'Start', '0:30');
    expect(button('Save')).toHaveProperty('disabled', false);
    act(() => setDuration(10.1236));
    expect(screen.getByText('The recording lasts only 0:10.124')).toBeTruthy();
    expect(button('Save')).toHaveProperty('disabled', true);
    await act(async () => seek(10.1236));
    await user.click(button('Use the current time: Start'));
    expect(field('Start').value).toBe('0:10.124');
    expect(button('Save')).toHaveProperty('disabled', false);
});

it('does not hold the times of a comment on an earlier file against the one that is played', async () => {
    const { user, annotations } = await setup();
    await user.click(button('3 annotations'));
    await user.click(button(/^Edit the annotation: Comment · 0:01/));
    expect(screen.queryByRole('button', { name: 'Use the current time: Start' })).toBeNull();
    await write(user, 'Start', '0:39');
    await user.click(button('Save'));
    expect(annotations.onChange).toHaveBeenCalledExactlyOnceWith(
        items[2],
        expect.objectContaining({ time: { start: 39 } }),
    );
});

it('offers no comment to who cannot add one', async () => {
    await setup({ canAdd: false });
    expect(screen.queryByRole('button', { name: /^Comment at/ })).toBeNull();
});
