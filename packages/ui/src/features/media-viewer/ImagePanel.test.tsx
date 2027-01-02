import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ContentObject } from '@vertesia/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PdfAnnotations } from '../pdf-viewer/annotations/types.js';
import type { PdfPageSliderProps } from '../pdf-viewer/PdfPageSlider.js';
import { ImagePanel } from './ImagePanel.js';

const { download, downloadFile, rendition } = vi.hoisted(() => ({
    download: vi.fn(),
    downloadFile: vi.fn(),
    rendition: vi.fn(),
}));
const client = { files: { getDownloadUrl: download, downloadFile }, objects: { getRendition: rendition } };
vi.mock('@vertesia/ui/session', () => ({ useUserSession: () => ({ client }) }));
vi.mock('@vertesia/ui/i18n', () => ({ useUITranslation: () => ({ t: (key: string) => key }) }));

const viewer = vi.hoisted(() => ({ props: undefined as unknown }));
vi.mock('../pdf-viewer/FullscreenPageSlider.js', () => ({
    FullscreenPageSlider: (props: unknown) => {
        viewer.props = props;
        return <div data-testid="viewer" />;
    },
}));

beforeEach(() => {
    download.mockResolvedValue({ url: 'https://example.com/image.png' });
});
afterEach(() => {
    cleanup();
    vi.resetAllMocks();
});

describe('image preview lifecycle', () => {
    it('loads a parameterized MIME original when no rendition is available', async () => {
        rendition.mockResolvedValue({ status: 'missing' });
        const object = {
            id: 'image',
            content: { source: 'gs://bucket/image.png', type: 'IMAGE/PNG; charset=binary' },
        } as ContentObject;
        render(<ImagePanel object={object} />);
        await screen.findByRole('img', { name: 'intakePolicy.option.image' });
        expect(download).toHaveBeenCalledWith('gs://bucket/image.png');
    });

    it('shows a recoverable error when no preview can be resolved', async () => {
        rendition
            .mockResolvedValueOnce({ status: 'missing' })
            .mockResolvedValueOnce({ status: 'found', renditions: ['https://example.com/preview.jpg'] });
        const object = {
            id: 'image',
            content: { source: 'gs://bucket/image.tiff', type: 'image/tiff' },
        } as ContentObject;
        render(<ImagePanel object={object} />);
        await screen.findByRole('alert');
        fireEvent.click(screen.getByRole('button', { name: 'agent.retry' }));
        expect((await screen.findByRole('img', { name: 'intakePolicy.option.image' })).getAttribute('src')).toBe(
            'https://example.com/preview.jpg',
        );
    });

    it('never puts a download ticket in an image element, and shows the file it fetches', async () => {
        const ticket = 'https://store.example/files/source-download/ticket';
        const fetchDownloadUrl = vi.fn(async () => new Response('image bytes'));
        Object.assign(client.files, {
            isAuthenticatedDownloadUrl: (url: string) => url === ticket,
            fetchDownloadUrl,
        });
        URL.createObjectURL = vi.fn(() => 'blob:image');
        try {
            // Every src an image element is given, including one replaced before the test can read the DOM.
            const sources: string[] = [];
            const observer = new MutationObserver((records) => {
                for (const record of records) {
                    for (const node of record.addedNodes) {
                        if (node instanceof HTMLImageElement) sources.push(node.src);
                    }
                }
            });
            observer.observe(document.body, { childList: true, subtree: true });
            render(<ImagePanel url={ticket} />);
            const image = { name: 'intakePolicy.option.image' };
            expect((await screen.findByRole('img', image)).getAttribute('src')).toBe('blob:image');
            observer.disconnect();
            expect(sources).not.toContain(ticket);
            expect(fetchDownloadUrl).toHaveBeenCalledWith(ticket);
        } finally {
            Reflect.deleteProperty(client.files, 'isAuthenticatedDownloadUrl');
            Reflect.deleteProperty(client.files, 'fetchDownloadUrl');
        }
    });

    it('shows an image with its annotations in the viewer, with its original for a zoom', async () => {
        rendition.mockResolvedValue({ status: 'found', renditions: ['https://example.com/preview.jpg'] });
        const object = {
            id: 'image',
            name: 'Roof',
            content: { source: 'gs://bucket/image.png', type: 'image/png' },
        } as ContentObject;
        const annotations = {} as PdfAnnotations;
        render(<ImagePanel object={object} annotations={annotations} />);
        await screen.findByTestId('viewer');
        const { pdfUrl, picture, ...props } = viewer.props as PdfPageSliderProps;
        expect(pdfUrl).toBe('https://example.com/preview.jpg');
        expect(props.annotations).toBe(annotations);
        expect(picture?.alt).toBe('Roof');
        expect(download).not.toHaveBeenCalled();
        await expect(picture?.getOriginal?.()).resolves.toBe('https://example.com/image.png');
    });

    it.each(['image/tiff', 'image/gif'])('has no original for what cannot be shown or moves: %s', async (type) => {
        rendition.mockResolvedValue({ status: 'found', renditions: ['https://example.com/preview.jpg'] });
        const object = { id: 'image', content: { source: 'gs://bucket/image', type } };
        render(<ImagePanel object={object as ContentObject} annotations={{} as PdfAnnotations} />);
        await screen.findByTestId('viewer');
        expect((viewer.props as PdfPageSliderProps).picture?.getOriginal).toBeUndefined();
    });

    it('updates direct URLs when the image changes', () => {
        const { rerender } = render(<ImagePanel url="data:image/png;base64,YQ==" />);
        rerender(<ImagePanel url="data:image/webp;base64,Yg==" />);
        expect(screen.getByRole('img').getAttribute('src')).toBe('data:image/webp;base64,Yg==');
    });

    it('discards a signing response for a replaced source', async () => {
        let resolveFirst: ((value: { url: string }) => void) | undefined;
        download.mockImplementationOnce(
            () =>
                new Promise<{ url: string }>((resolve) => {
                    resolveFirst = resolve;
                }),
        );
        const { rerender } = render(<ImagePanel source="gs://bucket/first.png" />);
        await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
        rerender(<ImagePanel source="gs://bucket/second.png" />);
        await waitFor(() => expect(screen.getByRole('img').getAttribute('src')).toBe('https://example.com/image.png'));
        await act(async () => {
            resolveFirst?.({ url: 'https://example.com/old.png' });
        });
        expect(screen.getByRole('img').getAttribute('src')).toBe('https://example.com/image.png');
    });

    it('handles failed signing and signs a fresh URL on retry', async () => {
        download.mockRejectedValueOnce(new Error('Unavailable'));
        render(<ImagePanel source="gs://bucket/image.png" />);
        await screen.findByRole('alert');
        fireEvent.click(screen.getByRole('button', { name: 'agent.retry' }));
        await screen.findByRole('img', { name: 'intakePolicy.option.image' });
        expect(download).toHaveBeenCalledTimes(2);
    });

    it('handles decoding errors and reloads on retry', async () => {
        render(<ImagePanel url="https://example.com/image.png" />);
        fireEvent.error(screen.getByRole('img'));
        expect(screen.getByRole('alert')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'agent.retry' }));
        expect((await screen.findByRole('img', { name: 'intakePolicy.option.image' })).getAttribute('src')).toBe(
            'https://example.com/image.png',
        );
    });

    it('recovers a replacement image after the previous image failed', () => {
        const { rerender } = render(<ImagePanel url="https://example.com/first.png" />);
        fireEvent.error(screen.getByRole('img'));
        rerender(<ImagePanel url="https://example.com/second.png" />);
        expect(screen.getByRole('img').getAttribute('src')).toBe('https://example.com/second.png');
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('SVG objects', () => {
    const svgObject = {
        id: 'svg',
        name: 'Poster',
        content: { source: 'gs://bucket/poster.svg', type: 'image/svg+xml' },
    } as ContentObject;
    const body = (text: string) => new Response(text).body;

    beforeEach(() => {
        URL.createObjectURL = vi.fn(() => 'blob:frame');
        URL.revokeObjectURL = vi.fn();
    });

    it('shows the document itself in a sandboxed frame instead of its rendition', async () => {
        downloadFile.mockResolvedValue(
            body('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><text>Hi</text></svg>'),
        );
        render(<ImagePanel object={svgObject} />);
        const frame = await screen.findByTitle('Poster');
        expect(frame.getAttribute('sandbox')).toBe('');
        expect(frame.getAttribute('src')).toBe('blob:frame');
        expect(frame.style.aspectRatio).toBe('900 / 1200');
        expect(downloadFile).toHaveBeenCalledTimes(1);
        expect(rendition).not.toHaveBeenCalled();
    });

    it.each([
        ['text that is not an SVG', () => downloadFile.mockResolvedValue(body('<html/>'))],
        [
            'an SVG without a size',
            () => downloadFile.mockResolvedValue(body('<svg xmlns="http://www.w3.org/2000/svg"/>')),
        ],
        ['a failed download', () => downloadFile.mockRejectedValue(new Error('gone'))],
    ])('falls back to the rendition for %s', async (_name, arrange) => {
        arrange();
        rendition.mockResolvedValue({ status: 'found', renditions: ['https://example.com/preview.jpg'] });
        render(<ImagePanel object={svgObject} />);
        expect((await screen.findByRole('img', { name: 'Poster' })).getAttribute('src')).toBe(
            'https://example.com/preview.jpg',
        );
        expect(downloadFile).toHaveBeenCalledTimes(1);
    });
});
