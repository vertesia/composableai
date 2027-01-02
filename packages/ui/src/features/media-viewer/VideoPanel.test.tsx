import { act, waitFor } from '@testing-library/react';
import type { ContentObject, TranscriptSegment } from '@vertesia/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';

const { files } = vi.hoisted(() => ({
    files: {
        isAuthenticatedDownloadUrl: () => false,
        getDownloadUrl: vi.fn(async (source: string) => ({ url: `https://signed.example/${source}` })),
        fetchDownloadUrl: vi.fn(async (_url: string) => new Response('WEBVTT\n')),
    },
}));
vi.mock('@vertesia/ui/session', () => {
    const client = { files };
    return { useUserSession: () => ({ client }) };
});

import { transcriptToVtt } from './useCaptionTracks';
import { VideoPanel } from './VideoPanel';

const speaker = (number: number) => `Speaker ${number}`;

describe('transcriptToVtt', () => {
    it('writes one caption per segment, and names the speaker at each change', () => {
        const segments: TranscriptSegment[] = [
            { start: 0, end: 1.5, text: 'Hello <all>\n\nand welcome', speaker: 0 },
            { start: 1.5, end: 3, text: 'to the webinar.', speaker: 0 },
            { start: 3661.25, text: 'Thanks & hello.', speaker: 1 },
        ];
        expect(transcriptToVtt(segments, speaker)).toBe(
            [
                'WEBVTT',
                '00:00:00.000 --> 00:00:01.500\nSpeaker 1: Hello &lt;all&gt;\nand welcome',
                '00:00:01.500 --> 00:00:03.000\nto the webinar.',
                '01:01:01.250 --> 01:01:06.250\nSpeaker 2: Thanks &amp; hello.\n',
            ].join('\n\n'),
        );
    });

    it('does not name a speaker who is alone, and has no file without a caption', () => {
        expect(transcriptToVtt([{ start: 0, end: 1, text: 'Hello', speaker: 0 }], speaker)).toBe(
            'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello\n',
        );
        expect(transcriptToVtt([{ start: 0, end: 1, text: ' ' }], speaker)).toBeUndefined();
    });
});

describe('VideoPanel captions', () => {
    const blobs: Blob[] = [];
    beforeEach(() => {
        files.getDownloadUrl.mockClear();
        blobs.length = 0;
        vi.stubGlobal(
            'URL',
            Object.assign(class extends URL {}, {
                createObjectURL: (blob: Blob) => `blob:${blobs.push(blob)}`,
                revokeObjectURL: vi.fn(),
            }),
        );
    });
    afterEach(() => vi.unstubAllGlobals());

    const makeObject = (transcriptEtag?: string, textEtag?: string) =>
        ({
            id: 'video-1',
            text_etag: textEtag,
            content: { source: 'webinar.mp4', type: 'video/mp4', etag: 'v2' },
            metadata: { type: 'video', languages: ['fr'] },
            transcript: { segments: [{ start: 0, end: 1, text: 'Bonjour' }], etag: transcriptEtag },
        }) as unknown as ContentObject;
    const tracks = (container: HTMLElement) =>
        [...container.querySelectorAll('track')].map(({ kind, srclang, label }) => [kind, srclang, label]);

    it('come from the transcript, in its language', async () => {
        const { container } = renderWithProviders(<VideoPanel object={makeObject('v2')} />);
        await waitFor(() => expect(tracks(container)).toEqual([['captions', 'fr', 'French']]));
        expect(blobs[0].type).toBe('text/vtt');
    });

    it('come from the transcript of an object that another project shares by URL', async () => {
        const { container } = renderWithProviders(
            <VideoPanel url="https://owner.example/webinar.mp4" object={makeObject(undefined, 'v2')} />,
        );
        await waitFor(() => expect(tracks(container)).toEqual([['captions', 'fr', 'French']]));
        expect(files.getDownloadUrl).not.toHaveBeenCalled();
    });

    it.each([
        ['with its version', makeObject('v1')],
        ['without one, once the text was cleared', makeObject()],
    ])('do not come from the transcript of an earlier version of the file, %s', async (_, object) => {
        const { container } = renderWithProviders(<VideoPanel object={object} />);
        await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
        expect(tracks(container)).toEqual([]);
    });

    it('arrive in the player that is open, and are released with it', async () => {
        const object = makeObject('v2');
        const { container, rerender, unmount } = renderWithProviders(
            <VideoPanel object={{ ...object, transcript: undefined }} />,
        );
        await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
        const player = container.querySelector('video');
        rerender(<VideoPanel object={object} />);
        await waitFor(() => expect(tracks(container)).toHaveLength(1));
        expect(container.querySelector('video')).toBe(player);
        unmount();
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
    });

    it('are the ones given, in place of the transcript', async () => {
        const { container } = renderWithProviders(
            <VideoPanel
                object={makeObject('v2')}
                captions={[
                    { source: 'webinar.en.vtt', language: 'en' },
                    { url: 'https://cdn.example/fr.vtt', language: 'fr', label: 'Français' },
                ]}
            />,
        );
        await waitFor(() =>
            expect(tracks(container)).toEqual([
                ['captions', 'en', 'English'],
                ['captions', 'fr', 'Français'],
            ]),
        );
        // Loaded at the same time, so in no given order.
        expect(files.fetchDownloadUrl.mock.calls.flat().sort()).toEqual([
            'https://cdn.example/fr.vtt',
            'https://signed.example/webinar.en.vtt',
        ]);
    });
});

it('does not play the file that was replaced, when its address comes last', async () => {
    let signOld = (_: { url: string }) => {};
    const signed = new Promise<{ url: string }>((resolve) => {
        signOld = resolve;
    });
    files.getDownloadUrl.mockReturnValueOnce(signed);
    const { container, rerender } = renderWithProviders(<VideoPanel source="old.mp4" />);
    rerender(<VideoPanel source="new.mp4" />);
    await vi.waitFor(() => expect(container.querySelector('video')).not.toBeNull());
    const shown = container.querySelector('video')?.src;
    await act(async () => signOld({ url: 'https://signed.example/old.mp4' }));
    expect(container.querySelector('video')?.src).toBe(shown);
});
