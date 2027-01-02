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
    act(() => seek(0));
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
    act(() => seek(3.45678));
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
    act(() => seek(5));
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
    const { user, annotations, video } = await setup();
    const line = screen.getByRole('group', { name: 'Comments on the line of time' });
    expect(
        within(line)
            .getAllByRole('button')
            .map((marker) => [marker.getAttribute('aria-label'), Number.parseFloat(marker.style.left).toFixed(1)]),
    ).toEqual([
        ['Comment · 0:02.5: Who is this?', '20.8'],
        ['Comment · \u20660:06.1\u00a0–\u2060\u00a00:09\u2069: Too fast', '51.0'],
    ]);
    await user.click(within(line).getAllByRole('button')[1]);
    expect(video.pause).toHaveBeenCalled();
    expect(video.currentTime).toBe(6.123);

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
    act(() => seek(10.1236));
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
