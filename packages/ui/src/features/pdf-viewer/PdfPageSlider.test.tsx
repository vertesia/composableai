import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useLayoutEffect, useMemo, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyResize, ResizeObserverStub } from '../../__tests__/resizeObserver.js';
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
        useLayoutEffect(() => {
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
    const samePages = (height: number) => createPageLayout(Array.from({ length: 40 }, () => height));
    const userScrollTo = (container: HTMLElement, top: number) => {
        scrollTop = top;
        container.querySelector('.overflow-y-auto')?.dispatchEvent(new Event('scroll'));
    };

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
        vi.stubGlobal('ResizeObserver', ResizeObserverStub);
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

    it('shows the page without a total until the number of pages is known', () => {
        const props = { pdfUrl: 'blob:contract', currentPage: 1, onChange: vi.fn() };
        const view = renderWithProviders(<PdfPageSlider {...props} compact />);
        const page = screen.getByRole<HTMLInputElement>('textbox', { name: 'Page' });
        const goTo = (value: string) => {
            fireEvent.change(page, { target: { value } });
            fireEvent.keyDown(page, { key: 'Enter' });
        };
        expect(page.value).toBe('1');
        expect(screen.queryByText(/^\//)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
        goTo('3');
        expect(props.onChange).not.toHaveBeenCalled();
        expect(page.value).toBe('1');

        view.rerender(<PdfPageSlider {...props} pageCount={4} compact />);
        screen.getByText('/ 4');
        goTo('3');
        expect(props.onChange).toHaveBeenCalledExactlyOnceWith(3);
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
        const { container } = renderWithProviders(<PdfPageSlider {...props} compact />);
        await waitFor(() => expect(scrollTop).toBe(19 * 458));
        userScrollTo(container, scrollTop + 229);

        // Every page is as expected, except the first one, which is twice as high.
        act(() => reported.onLayoutChange?.(createPageLayout([916, ...Array.from({ length: 39 }, () => 458)])));

        await waitFor(() => expect(scrollTop).toBe(20 * 458 + 229));
    });

    it('stays at the same page when the measured pages are so much shorter that the browser moves the view', () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 30, onChange: vi.fn() };
        const { container } = renderWithProviders(<PdfPageSlider {...props} compact />);
        expect(scrollTop).toBe(29 * 458);
        // The list is 40 * 229 high now: the browser moves the view to its end, and tells so later.
        scrollTop = 40 * 229 - 600;
        act(() => reported.onLayoutChange?.(samePages(229)));
        expect(scrollTop).toBe(29 * 229);
        vi.useFakeTimers();
        userScrollTo(container, scrollTop);
        vi.advanceTimersByTime(100);
        expect(props.onChange).not.toHaveBeenCalled();
    });

    it('reports the page of a scroll also when the pages are measured right after it', () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 1, onChange: vi.fn() };
        const { container } = renderWithProviders(<PdfPageSlider {...props} compact />);
        vi.useFakeTimers();
        userScrollTo(container, 19 * 458);
        act(() => reported.onLayoutChange?.(samePages(458)));
        act(() => vi.advanceTimersByTime(50));
        expect(props.onChange).toHaveBeenCalledWith(20);
    });

    it('keeps the page of a scroll the nearest one to the top when the pages are measured later', () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, onChange: vi.fn() };
        const { container, rerender } = renderWithProviders(<PdfPageSlider {...props} currentPage={1} compact />);
        act(() => reported.onLayoutChange?.(samePages(200)));
        vi.useFakeTimers();
        userScrollTo(container, 9 * 200);
        act(() => vi.advanceTimersByTime(50));
        expect(props.onChange).toHaveBeenCalledWith(10);
        rerender(<PdfPageSlider {...props} currentPage={10} compact />);
        act(() => reported.onLayoutChange?.(samePages(600)));
        expect(scrollTop).toBe(9 * 600);
    });

    it('turns the page that the user just scrolled to, before it is reported', () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 1, onChange: vi.fn() };
        const { container } = renderWithProviders(<PdfPageSlider {...props} compact />);
        vi.useFakeTimers();
        userScrollTo(container, 19 * 458 + 50);
        fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));
        expect(scrollTop).toBe(19 * (212 + 34));
        act(() => vi.advanceTimersByTime(50));
        expect(props.onChange).toHaveBeenCalledWith(20);
    });

    it('keeps the page through two layouts in a row', () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 20, onChange: vi.fn() };
        renderWithProviders(<PdfPageSlider {...props} compact />);
        fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));
        expect(scrollTop).toBe(19 * (212 + 34));
        act(() => reported.onLayoutChange?.(samePages(300)));
        expect(scrollTop).toBe(19 * 300);
    });

    it('still follows the user after a resize that leaves the pages as they are', () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 1, onChange: vi.fn() };
        const { container } = renderWithProviders(<PdfPageSlider {...props} compact />);
        for (const _ of [75, 50]) fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
        // At 50%, a width of 299 or 300 gives pages of 150.
        vi.useFakeTimers();
        containerWidth = 335;
        act(() => {
            notifyResize();
            vi.advanceTimersByTime(150);
        });
        // round(150 / A4) = 212, plus 34.
        userScrollTo(container, 4 * 246);
        act(() => vi.advanceTimersByTime(50));
        expect(props.onChange).toHaveBeenCalledWith(5);
    });

    const resizeTo = (width: number) => {
        containerWidth = width;
        act(() => {
            notifyResize();
            vi.advanceTimersByTime(150);
        });
    };

    it('keeps the middle of the view in the middle when the width changes, also after a page was measured', () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 1, onChange: vi.fn() };
        const { container, rerender } = renderWithProviders(<PdfPageSlider {...props} compact />);
        vi.useFakeTimers();
        // The middle of the view, 300 lower, is at three quarters of page 11.
        userScrollTo(container, 10 * 458 + 0.75 * 458 - 300);
        act(() => vi.advanceTimersByTime(50));
        expect(props.onChange).toHaveBeenCalledWith(11);
        rerender(<PdfPageSlider {...props} currentPage={11} compact />);
        act(() => reported.onLayoutChange?.(samePages(458)));
        resizeTo(636);
        // Width 600, page height round(600 / A4) = 849, plus 34.
        expect(scrollTop).toBeCloseTo(10.75 * 883 - 300);
        // Pages measured after that do not move the page away.
        act(() => reported.onLayoutChange?.(samePages(1200)));
        expect(Math.round(samePages(1200).pageAt(scrollTop))).toBe(11);
    });

    it('keeps the page that is read in view when its height shrinks with the width', () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 10, onChange: vi.fn() };
        containerWidth = 836;
        // Width 800, page height round(800 / A4) = 1131, plus 34.
        const { container } = renderWithProviders(<PdfPageSlider {...props} compact />);
        vi.useFakeTimers();
        userScrollTo(container, 9 * 1165 + 500);
        act(() => vi.advanceTimersByTime(50));
        resizeTo(336);
        const top = samePages(458).pageAt(scrollTop);
        expect(top).toBeGreaterThan(9.4);
        expect(top).toBeLessThan(11);
        expect(props.onChange).not.toHaveBeenCalled();
    });

    it('keeps the place in a high page when the nearest page is the next one, below the view', () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 2, onChange: vi.fn() };
        containerWidth = 1036;
        // Width 1000, page height round(1000 / A4) = 1414, plus 34.
        const { container } = renderWithProviders(<PdfPageSlider {...props} compact />);
        vi.useFakeTimers();
        userScrollTo(container, 780);
        act(() => vi.advanceTimersByTime(50));
        resizeTo(636);
        // The middle of the view, 1080 into page 1.
        expect(scrollTop).toBeCloseTo((1080 / 1448) * 883 - 300);
    });

    it('does not fill a wide view with one page', async () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 20, onChange: vi.fn() };
        containerWidth = 2400;
        renderWithProviders(<PdfPageSlider {...props} compact />);
        // Width 1000, page height round(1000 / A4) = 1414, plus 34.
        await waitFor(() => expect(scrollTop).toBe(19 * 1448));
    });

    it('brings the last page to the top when it is zoomed right after a scroll far into it', () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 1, onChange: vi.fn() };
        const { container } = renderWithProviders(<PdfPageSlider {...props} compact />);
        vi.useFakeTimers();
        userScrollTo(container, 39.8 * 458);
        fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
        // 75% of 300 is 225, and the page height round(225 / A4) = 318, plus 34.
        expect(scrollTop).toBe(39 * 352);
    });

    it('keeps the page of a scroll when only the height of the view changes before the pages are measured', () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 10, onChange: vi.fn() };
        const { container } = renderWithProviders(<PdfPageSlider {...props} compact />);
        act(() => reported.onLayoutChange?.(samePages(200)));
        vi.useFakeTimers();
        userScrollTo(container, 9 * 200 + 10);
        act(() => {
            notifyResize();
            vi.advanceTimersByTime(150);
        });
        act(() => reported.onLayoutChange?.(samePages(600)));
        expect(scrollTop).toBeCloseTo(9 * 600 + 30);
    });

    it('reports the last page when it is turned right after a scroll and cannot reach the top', () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, currentPage: 1, onChange: vi.fn() };
        const { container } = renderWithProviders(<PdfPageSlider {...props} compact />);
        Element.prototype.scrollTo = ((options: ScrollToOptions) => {
            scrollTop = Math.min(options.top ?? 0, 40 * 246 - 600);
        }) as Element['scrollTo'];
        vi.useFakeTimers();
        userScrollTo(container, 39 * 458);
        fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));
        act(() => vi.advanceTimersByTime(50));
        expect(props.onChange).toHaveBeenCalledWith(40);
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

    it('goes to the page that the user asks for right after full screen opens', async () => {
        const props = { pdfUrl: 'blob:contract', pageCount: 40, onChange: vi.fn() };
        const view = renderWithProviders(<PdfPageSlider {...props} currentPage={20} compact />);
        await waitFor(() => expect(scrollTop).toBe(19 * (424 + 34)));
        vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
        view.rerender(<PdfPageSlider {...props} currentPage={20} compact={false} />);
        // Full screen first brings back the page that was in view.
        view.rerender(<PdfPageSlider {...props} currentPage={9} compact={false} />);
        act(() => vi.advanceTimersByTime(100));
        expect(scrollTop).toBe(8 * (424 + 52));
    });
});
