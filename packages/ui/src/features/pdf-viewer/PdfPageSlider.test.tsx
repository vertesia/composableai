import { act, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';

const A4 = 210 / 297;

// Reports its item height from its props after each render, as the real list does once the PDF has loaded (by
// then the slider has measured its width).
vi.mock('./PdfPageRenderer', () => ({
    PdfThumbnailList: ({
        thumbnailWidth,
        calculateItemHeight,
        onItemHeightChange,
    }: {
        thumbnailWidth?: number;
        calculateItemHeight: (placeholderHeight: number) => number;
        onItemHeightChange: (height: number) => void;
    }) => {
        const itemHeight = thumbnailWidth ? calculateItemHeight(Math.round(thumbnailWidth / A4)) : 0;
        useEffect(() => {
            if (itemHeight) onItemHeightChange(itemHeight);
        }, [itemHeight, onItemHeightChange]);
        return null;
    },
}));

import { PdfPageSlider } from './PdfPageSlider';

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
        // Compact: width 336 - 36 = 300, page height round(300 / A4) = 424, plus 28 of padding and label.
        await waitFor(() => expect(scrollTop).toBe(19 * (424 + 28)));

        // Fullscreen: the container grows and the padding changes in the same step.
        containerWidth = 1036;
        await act(async () => {
            view.rerender(<PdfPageSlider {...props} compact={false} />);
        });

        // Width 1000, page height round(1000 / A4) = 1414, plus 48 of padding and label.
        await waitFor(() => expect(scrollTop).toBe(19 * (1414 + 48)));
        expect(props.onChange).not.toHaveBeenCalled();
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
            scrollTop = (page - 1) * (424 + 28) + 100;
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

    it('goes to the page that the user asks for right after full screen opens', async () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, onChange: vi.fn() };
        const view = renderWithProviders(<PdfPageSlider {...props} currentPage={20} compact />);
        await waitFor(() => expect(scrollTop).toBe(19 * (424 + 28)));
        vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
        view.rerender(<PdfPageSlider {...props} currentPage={20} compact={false} />);
        // Before the next frame, which would bring back the page that was in view.
        view.rerender(<PdfPageSlider {...props} currentPage={9} compact={false} />);
        act(() => vi.advanceTimersByTime(100));
        expect(scrollTop).toBe(8 * (424 + 48));
    });
});
