import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ContentObject } from '@vertesia/common';
import { Modal, ToastProvider } from '@vertesia/ui/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';

const { files } = vi.hoisted(() => ({
    files: {
        isAuthenticatedDownloadUrl: () => false,
        getDownloadUrl: vi.fn(async (source: string, _name?: string, disposition = 'inline') => ({
            url: `https://signed.example/${source}?${disposition}`,
        })),
    },
}));
vi.mock('@vertesia/ui/session', () => {
    const client = { files };
    return { useUserSession: () => ({ client }) };
});

import { AudioPanel } from './AudioPanel';
import { VideoPanel } from './VideoPanel';

const play = vi.fn(async () => {});
beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});
const draw = async (content: React.ReactNode) => {
    renderWithProviders(<ToastProvider>{content}</ToastProvider>);
    await screen.findByRole('group', { name: 'Media player' });
};
const downloadButton = () => screen.queryByRole('button', { name: 'Download' });

it('plays with the space bar, also from a slider, and once while the key is held', async () => {
    await draw(<VideoPanel source="visit.mp4" />);
    const volume = screen.getByRole('slider', { name: 'Volume' });
    fireEvent.keyDown(volume, { key: ' ' });
    expect(play).toHaveBeenCalledOnce();
    fireEvent.keyDown(volume, { key: ' ', repeat: true });
    expect(play).toHaveBeenCalledOnce();
    // The button has it from the browser.
    fireEvent.keyDown(screen.getByRole('button', { name: 'Play' }), { key: ' ' });
    expect(play).toHaveBeenCalledOnce();
});

it('hides the controls over a video that plays, and shows them again with an error', async () => {
    // jsdom has no errors of media: the player looks for them when it starts.
    Object.defineProperty(HTMLMediaElement.prototype, 'error', { value: null, configurable: true });
    await draw(<VideoPanel source="visit.mp4" />);
    const player = screen.getByRole('group', { name: 'Media player' });
    const video = player.querySelector('video') as HTMLVideoElement;
    const isHidden = () => screen.getByRole('button', { name: 'Play' }).closest('.opacity-0') !== null;
    expect(isHidden()).toBe(false);
    Object.defineProperty(video, 'paused', { value: false });
    const leave = () => act(async () => void fireEvent.mouseLeave(player));
    await leave();
    expect(isHidden()).toBe(true);
    // A button that was clicked, and then used with the keyboard: it gets no focus again.
    const mute = screen.getByRole('button', { name: 'Mute' });
    fireEvent.keyDown(mute, { key: ' ' });
    await leave();
    expect(isHidden()).toBe(false);
    fireEvent.blur(mute);
    expect(isHidden()).toBe(true);
    Object.defineProperty(video, 'error', { value: { code: 2, message: 'Lost' }, configurable: true });
    await act(async () => void fireEvent.error(video));
    expect(screen.getByRole('alert').textContent).toBe('Failed to load video');
    expect(isHidden()).toBe(false);
    Reflect.deleteProperty(HTMLMediaElement.prototype, 'error');
});

it('closes its menu with Escape, and not the dialog that it is in', async () => {
    const onClose = vi.fn();
    await draw(
        <Modal isOpen onClose={onClose}>
            <VideoPanel source="visit.mp4" />
        </Modal>,
    );
    const user = userEvent.setup();
    const speed = screen.getByRole('button', { name: /^Speed/ });
    await user.click(speed);
    expect(speed.getAttribute('aria-expanded')).toBe('true');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(speed.getAttribute('aria-expanded')).toBe('false'));
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
});

it('saves a file of the storage instead of opening it', async () => {
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLElement) {
        saved.push([(this as HTMLAnchorElement).href, (this as HTMLAnchorElement).download]);
    });
    const saved: string[][] = [];
    await draw(<AudioPanel source="runs/talk.mp3" />);
    await act(async () => downloadButton()?.click());
    expect(clicked).toHaveBeenCalledOnce();
    expect(saved).toEqual([['https://signed.example/runs/talk.mp3?attachment', 'talk.mp3']]);
});

it.each([
    ['an object', <VideoPanel key="o" object={videoObject()} />],
    ['an address', <AudioPanel key="u" url="https://owner.example/talk.mp3" />],
])('leaves the download to who shows %s', async (_name, panel) => {
    await draw(panel);
    expect(downloadButton()).toBeNull();
});

function videoObject() {
    return {
        id: 'v1',
        content: { source: 'visit.mp4', type: 'video/mp4', etag: 'e1' },
        metadata: { type: 'video' },
    } as unknown as ContentObject;
}
