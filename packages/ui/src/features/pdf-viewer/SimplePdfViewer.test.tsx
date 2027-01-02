import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ContentObject } from '@vertesia/common';
import { type ReactNode, useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';

const { mounts, slider } = vi.hoisted(() => ({
    mounts: { count: 0 },
    slider: {} as { read?: (pageCount: number) => void },
}));

vi.mock('./PdfPageSlider', () => ({
    PdfPageSlider: ({
        pdfUrl,
        pageCount,
        onPageCountChange,
        headerExtra,
        headerEnd,
    }: {
        pdfUrl: string;
        pageCount?: number;
        onPageCountChange?: (pageCount: number) => void;
        headerExtra?: ReactNode;
        headerEnd?: ReactNode;
    }) => {
        useEffect(() => {
            mounts.count++;
        }, []);
        slider.read = onPageCountChange;
        return (
            <div data-testid="slider" data-url={pdfUrl} data-pages={pageCount}>
                {headerExtra}
                {headerEnd}
            </div>
        );
    },
}));

vi.mock('@vertesia/ui/session', () => {
    const client = {
        files: {
            fetchDownloadUrl: vi.fn(),
            isAuthenticatedDownloadUrl: () => false,
            getDownloadUrl: vi.fn().mockRejectedValue(new Error('Not found')),
        },
    };
    return { useUserSession: () => ({ client }) };
});

import { SimplePdfViewer } from './SimplePdfViewer';

describe('SimplePdfViewer', () => {
    it('opens fullscreen without opening the PDF again', () => {
        renderWithProviders(<SimplePdfViewer url="https://signed.example/contract.pdf" />);
        expect(mounts.count).toBe(1);

        fireEvent.click(screen.getByRole('button'));

        // In the header of the pages, not in a row of its own
        const pages = within(screen.getByTestId('slider'));
        expect(pages.getByRole('button', { name: 'Close fullscreen' })).toBeTruthy();
        expect(screen.getAllByRole('button')).toHaveLength(1);
        expect(screen.getByTestId('slider').getAttribute('data-url')).toBe('https://signed.example/contract.pdf');
        expect(mounts.count).toBe(1);
    });

    it('makes up no number of pages while the PDF loads', () => {
        const url = 'https://signed.example/contract.pdf';
        const pagesShown = () => screen.getByTestId('slider').getAttribute('data-pages');
        const view = renderWithProviders(<SimplePdfViewer url={url} />);
        expect(pagesShown()).toBeNull();
        act(() => slider.read?.(7));
        expect(pagesShown()).toBe('7');
        view.unmount();

        const object = { metadata: { page_count: 12 } } as unknown as ContentObject;
        renderWithProviders(<SimplePdfViewer url={url} object={object} />);
        expect(pagesShown()).toBe('12');
    });

    it('reports a PDF it cannot download', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const onLoadError = vi.fn();
        renderWithProviders(<SimplePdfViewer source="docs/contract.pdf" onLoadError={onLoadError} />);

        await waitFor(() => expect(onLoadError).toHaveBeenCalledWith(new Error('Not found')));
        expect(onLoadError).toHaveBeenCalledOnce();
    });
});
