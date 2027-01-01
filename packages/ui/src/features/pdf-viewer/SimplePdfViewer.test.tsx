import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { type ReactNode, useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';

const { mounts } = vi.hoisted(() => ({ mounts: { count: 0 } }));

vi.mock('./PdfPageSlider', () => ({
    PdfPageSlider: ({
        pdfUrl,
        headerExtra,
        headerEnd,
    }: {
        pdfUrl: string;
        headerExtra?: ReactNode;
        headerEnd?: ReactNode;
    }) => {
        useEffect(() => {
            mounts.count++;
        }, []);
        return (
            <div data-testid="slider" data-url={pdfUrl}>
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
        const slider = within(screen.getByTestId('slider'));
        expect(slider.getByRole('button', { name: 'Close fullscreen' })).toBeTruthy();
        expect(screen.getAllByRole('button')).toHaveLength(1);
        expect(screen.getByTestId('slider').getAttribute('data-url')).toBe('https://signed.example/contract.pdf');
        expect(mounts.count).toBe(1);
    });

    it('reports a PDF it cannot download', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const onLoadError = vi.fn();
        renderWithProviders(<SimplePdfViewer source="docs/contract.pdf" onLoadError={onLoadError} />);

        await waitFor(() => expect(onLoadError).toHaveBeenCalledWith(new Error('Not found')));
        expect(onLoadError).toHaveBeenCalledOnce();
    });
});
