import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useEffect, useMemo, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';

const A4 = 210 / 297;
const reported: { onLayoutChange?: (layout: PdfPageLayout) => void } = {};

// Reports its layout from its props after each render, as the real list does once the PDF has loaded (by then the slider
// has measured its width).
vi.mock('./PdfPageRenderer', () => ({
    PdfThumbnailList: ({
        thumbnailWidth,
        pageCount,
        rotation,
        calculateItemHeight,
        onLayoutChange,
    }: {
        thumbnailWidth?: number;
        pageCount: number;
        rotation: number;
        calculateItemHeight: (placeholderHeight: number) => number;
        onLayoutChange: (layout: PdfPageLayout) => void;
    }) => {
        const layout = useMemo(() => {
            if (!thumbnailWidth) return undefined;
            const ratio = rotation % 180 === 0 ? A4 : 1 / A4;
            const height = calculateItemHeight(Math.round(thumbnailWidth / ratio));
            return createPageLayout(Array.from({ length: pageCount }, () => height));
        }, [thumbnailWidth, pageCount, rotation, calculateItemHeight]);
        useEffect(() => {
            if (layout) onLayoutChange(layout);
            reported.onLayoutChange = onLayoutChange;
        }, [layout, onLayoutChange]);
        return null;
    },
}));

import { PdfPageSlider } from './PdfPageSlider';
import { createPageLayout, type PdfPageLayout } from './pageLayout';

describe('PdfPageSlider', () => {
    const originalScrollTo = Element.prototype.scrollTo;
    let containerWidth = 336;
    let scrollTop = 0;
    const scrolls: number[] = [];

    beforeEach(() => {
        containerWidth = 336;
        scrollTop = 0;
        scrolls.length = 0;
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => containerWidth);
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => 600);
        vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockImplementation(() => scrollTop);
        Element.prototype.scrollTo = ((options?: ScrollToOptions | number) => {
            scrollTop = typeof options === 'object' ? (options.top ?? 0) : 0;
            scrolls.push(scrollTop);
        }) as Element['scrollTo'];
        vi.stubGlobal(
            'ResizeObserver',
            class {
                observe() {}
                disconnect() {}
            },
        );
    });

    afterEach(() => {
        vi.useRealTimers();
        Element.prototype.scrollTo = originalScrollTo;
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('keeps the current page in view when compact mode changes', async () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 20, onChange: vi.fn() };
        const view = renderWithProviders(<PdfPageSlider {...props} compact />);
        // Compact: width 336 - 36 = 300, page height round(300 / A4) = 424, plus 34 of padding, border, label and gap.
        await waitFor(() => expect(scrollTop).toBe(19 * (424 + 34)));

        // Fullscreen: the container grows and the padding changes in the same step.
        containerWidth = 1036;
        await act(async () => {
            view.rerender(<PdfPageSlider {...props} compact={false} />);
        });

        // Width 1000, page height round(1000 / A4) = 1414, plus 52 of padding, border, label and gap.
        await waitFor(() => expect(scrollTop).toBe(19 * (1414 + 52)));
        expect(props.onChange).not.toHaveBeenCalled();
    });

    it('keeps the current page in view when the pages are turned', async () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 20, onChange: vi.fn() };
        renderWithProviders(<PdfPageSlider {...props} compact />);
        await waitFor(() => expect(scrollTop).toBe(19 * (424 + 34)));
        scrollTop += 100;

        fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));

        // The same width, 300, and a page height of round(300 * A4) = 212.
        await waitFor(() => expect(scrollTop).toBe(19 * (212 + 34)));
        expect(props.onChange).not.toHaveBeenCalled();
    });

    it('stays at the same place of the same page once every page is measured', async () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 20, onChange: vi.fn() };
        renderWithProviders(<PdfPageSlider {...props} compact />);
        await waitFor(() => expect(scrollTop).toBe(19 * 458));
        scrollTop += 229;

        // Every page is as expected, except the first one, which is twice as high.
        act(() => reported.onLayoutChange?.(createPageLayout([916, ...Array.from({ length: 39 }, () => 458)])));

        await waitFor(() => expect(scrollTop).toBe(20 * 458 + 229));
    });

    it('renders the page of a scroll before the next scroll can report another one', () => {
        function Viewer() {
            const [page, setPage] = useState(1);
            return (
                <>
                    <output>{page}</output>
                    <PdfPageSlider
                        pdfUrl="blob:contract"
                        pageCount={40}
                        currentPage={page}
                        onChange={setPage}
                        compact
                    />
                </>
            );
        }
        const { container } = renderWithProviders(<Viewer />);
        const pages = container.querySelector('.overflow-y-auto') as HTMLElement;
        vi.useFakeTimers();
        for (const page of [3, 5]) {
            scrollTop = (page - 1) * (424 + 34) + 100;
            pages.dispatchEvent(new Event('scroll'));
            act(() => {
                vi.advanceTimersByTime(50);
                // `act` renders the ordinary updates when it ends: here, only what the slider asked for right away.
                expect(container.querySelector('output')?.textContent).toBe(String(page));
            });
        }
        // The view stays where the user left it.
        expect(scrolls).toEqual([]);
    });
});
