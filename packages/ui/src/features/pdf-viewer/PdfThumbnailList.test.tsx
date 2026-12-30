import { act, fireEvent, screen, within } from '@testing-library/react';
import { type ReactNode, useEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';

/** Pages of 200 by 100 points as the file displays them. The first one has a rotation of 90 in the file. */
const PAGES = 40;
let answerOtherPages: () => void;
/** Width and height of a page, for a test that needs others. */
let sizeOfPage: (page: number) => [number, number] = () => [200, 100];
const drawn = new Map<number, number | undefined>();

vi.mock('./lazyReactPdf', () => ({
    Document: ({ children, onLoadSuccess }: { children: ReactNode; onLoadSuccess: (pdf: unknown) => void }) => {
        // biome-ignore lint/correctness/useExhaustiveDependencies: a document loads once
        useEffect(() => {
            const others = new Promise<void>((resolve) => {
                answerOtherPages = resolve;
            });
            onLoadSuccess({
                numPages: PAGES,
                getPage: async (page: number) => {
                    if (page > 1) await others;
                    const [width, height] = sizeOfPage(page);
                    return { rotate: page === 1 ? 90 : 0, getViewport: () => ({ width, height }) };
                },
            });
        }, []);
        return children;
    },
    Page: ({ pageNumber, rotate }: { pageNumber: number; rotate?: number }) => {
        drawn.set(pageNumber, rotate);
        return <canvas />;
    },
}));

import { PdfPageSlider } from './PdfPageSlider';

beforeEach(() => {
    drawn.clear();
    // 336 minus 36 of padding: pages are 300 wide.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 336);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => 600);
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            disconnect() {}
        },
    );
    vi.stubGlobal(
        'IntersectionObserver',
        class {
            constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
            observe() {
                this.callback([{ isIntersecting: true }]);
            }
            disconnect() {}
        },
    );
    Element.prototype.scrollTo = function (this: Element, options?: ScrollToOptions | number) {
        this.scrollTop = typeof options === 'object' ? (options.top ?? 0) : 0;
    } as Element['scrollTo'];
});
afterEach(() => {
    sizeOfPage = () => [200, 100];
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function renderSlider(currentPage = 1) {
    const overlays = new Map<number, number>();
    const view = renderWithProviders(
        <PdfPageSlider
            pdfUrl="blob:contract"
            pageCount={PAGES}
            currentPage={currentPage}
            onChange={() => {}}
            compact
            renderPageOverlay={(page, width) => {
                overlays.set(page, width);
                return <span data-testid={`overlay-${page}`} />;
            }}
        />,
    );
    await act(async () => {});
    return { ...view, overlays };
}
const rotatePages = () => fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));

it('never turns a page by the rotation that only the first one has', async () => {
    await renderSlider();
    expect(drawn.has(2)).toBe(true);
    expect(drawn.get(2)).toBeUndefined();
    // Turned by the user: a page waits until its own rotation is known.
    drawn.clear();
    rotatePages();
    expect([...drawn]).toEqual([[1, 180]]);
    await act(async () => answerOtherPages());
    expect(drawn.get(2)).toBe(90);
});

/** Height of each page drawn, by number, and of what stands for the pages above and below them. */
function drawnHeights(container: HTMLElement) {
    const pages = [...container.querySelectorAll<HTMLElement>('[data-page-index]')];
    const height = (element: Element | null | undefined) =>
        element instanceof HTMLElement ? Number.parseFloat(element.style.height) : 0;
    return {
        above: height(pages[0].previousElementSibling),
        pages: pages.map((page): [number, number] => [Number(page.dataset.pageIndex) + 1, height(page)]),
        below: height(pages.at(-1)?.nextElementSibling),
    };
}

it('gives each page its own height, and the pages that are not drawn too', async () => {
    // Even pages are landscape, 150 high at a width of 300, and odd ones portrait, 600 high. Each has 34 around it.
    sizeOfPage = (page) => (page % 2 ? [100, 200] : [200, 100]);
    const { container } = await renderSlider(21);
    await act(async () => answerOtherPages());
    const list = container.querySelector('.overflow-y-auto') as HTMLElement;
    const check = (odd: number, even: number) => {
        // 20 pages above page 21, which is at the top.
        expect(list.scrollTop).toBe(10 * (odd + even));
        act(() => void list.dispatchEvent(new Event('scroll')));
        const { above, pages, below } = drawnHeights(container);
        expect(pages[0][0]).toBeGreaterThan(1);
        expect(pages.at(-1)?.[0]).toBeLessThan(PAGES);
        for (const [page, height] of pages) expect(height).toBe(page % 2 ? odd : even);
        const sum = (from: number, to: number) =>
            Array.from({ length: to - from }, (_, i) => ((from + i) % 2 ? odd : even)).reduce((a, b) => a + b, 0);
        expect(above).toBe(sum(1, pages[0][0]));
        expect(below).toBe(sum((pages.at(-1)?.[0] ?? 0) + 1, PAGES + 1));
    };
    check(634, 184);
    rotatePages();
    check(184, 634);
});

it('selects the page that the user scrolls to among pages of different heights', async () => {
    sizeOfPage = (page) => (page % 2 ? [100, 200] : [200, 100]);
    function Viewer() {
        const [page, setPage] = useState(1);
        return (
            <>
                <output>{page}</output>
                <PdfPageSlider pdfUrl="blob:contract" pageCount={PAGES} currentPage={page} onChange={setPage} compact />
            </>
        );
    }
    const { container } = renderWithProviders(<Viewer />);
    await act(async () => {});
    await act(async () => answerOtherPages());
    const list = container.querySelector('.overflow-y-auto') as HTMLElement;
    vi.useFakeTimers();
    const scrollTo = (top: number) => {
        list.scrollTop = top;
        act(() => {
            list.dispatchEvent(new Event('scroll'));
            vi.advanceTimersByTime(50);
        });
        expect(list.scrollTop).toBe(top);
        return Number(container.querySelector('output')?.textContent);
    };
    // Odd pages take 634 and even ones 184. Turned, it is the other way round.
    expect(scrollTo(10 * 818 + 30)).toBe(21);
    expect(scrollTo(10 * 818 + 634 - 30)).toBe(22);
    rotatePages();
    expect(list.scrollTop).toBe(10 * 818 + 184);
    expect(scrollTo(15 * 818 + 20)).toBe(31);

    // Another page chosen right after a scroll, which is not reported any more.
    list.scrollTop = 0;
    act(() => void list.dispatchEvent(new Event('scroll')));
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    act(() => vi.advanceTimersByTime(100));
    expect(container.querySelector('output')?.textContent).toBe('12');
    expect(list.scrollTop).toBe(5 * 818 + 184);
    vi.useRealTimers();
});

it('keeps a clicked page in its place when the pages above it are measured', async () => {
    sizeOfPage = (page) => (page === 1 ? [200, 100] : [100, 200]);
    const { container } = await renderSlider();
    const list = container.querySelector('.overflow-y-auto') as HTMLElement;
    const page = container.querySelector<HTMLElement>('[data-page-index="2"] canvas') as HTMLElement;
    fireEvent.click(page);
    expect(list.scrollTop).toBe(0);
    await act(async () => answerOtherPages());
    // Page 2 grew from 184 to 634, above page 3.
    expect(list.scrollTop).toBe(634 - 184);
});

it('keeps a clicked page in view after a jump that the end of the document stopped', async () => {
    let width = 336;
    let resize = () => {};
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    vi.stubGlobal(
        'ResizeObserver',
        class {
            constructor(callback: () => void) {
                resize = callback;
            }
            observe() {}
            disconnect() {}
        },
    );
    // The view stops 600 above the end: 40 pages of 184, then of 334.
    let end = PAGES * 184;
    Element.prototype.scrollTo = function (this: Element, options: ScrollToOptions) {
        this.scrollTop = Math.min(options.top ?? 0, end - 600);
    } as Element['scrollTo'];
    const { container } = await renderSlider(PAGES);
    await act(async () => answerOtherPages());
    const list = container.querySelector('.overflow-y-auto') as HTMLElement;
    expect(list.scrollTop).toBe(end - 600);
    fireEvent.click(container.querySelector(`[data-page-index="${PAGES - 3}"] canvas`) as HTMLElement);

    vi.useFakeTimers();
    width = 636;
    end = PAGES * 334;
    act(() => {
        resize();
        vi.advanceTimersByTime(150);
    });
    vi.useRealTimers();
    // The end of the clicked page, 38 of 40.
    expect((PAGES - 2) * 334).toBeGreaterThan(list.scrollTop);
});

it('brings the selected page to the top with the button of its page number', async () => {
    sizeOfPage = (page) => (page % 2 ? [100, 200] : [200, 100]);
    const { container } = await renderSlider(21);
    await act(async () => answerOtherPages());
    const list = container.querySelector('.overflow-y-auto') as HTMLElement;
    expect(list.scrollTop).toBe(10 * 818);
    vi.useFakeTimers();
    // Page 21 starts 50 below the top of the view, and is still the selected one.
    list.scrollTop = 10 * 818 - 50;
    act(() => {
        list.dispatchEvent(new Event('scroll'));
        vi.advanceTimersByTime(50);
    });
    const page = container.querySelector<HTMLElement>('[data-page-index="20"]') as HTMLElement;
    const button = within(page).getByRole('button', { name: /21/ });
    expect(button.getAttribute('aria-current')).toBe('page');
    // The browser turns Enter and Space on a button into this click.
    fireEvent.click(button);
    act(() => vi.advanceTimersByTime(100));
    vi.useRealTimers();
    expect(list.scrollTop).toBe(10 * 818);
    expect(document.activeElement).toBe(page.querySelector('[role="group"]'));
    expect(button.getAttribute('aria-current')).toBe('page');
});

it('keeps the focus on a page when the pages change height', async () => {
    const { container } = await renderSlider(20);
    const page = container.querySelector<HTMLElement>('[data-page-index="19"] [role="group"]');
    page?.focus();
    expect(document.activeElement).toBe(page);
    // Turned, the pages are 600 high and not 150: at the same scroll position, the view would be near page 6.
    await act(async () => answerOtherPages());
    rotatePages();
    expect(document.activeElement).toBe(page);
});

it('reads the styles of the document once for all the pages of the same height', async () => {
    const read = vi.spyOn(window, 'getComputedStyle');
    await renderSlider();
    const ofRoot = read.mock.calls.filter(([element]) => element === document.documentElement);
    expect(ofRoot.length).toBeLessThan(PAGES / 2);
});

/** Where a point of the overlay's box, given as a part of its width and height, is drawn on the page. */
function place(box: HTMLElement, [x, y]: [number, number]): [number, number] {
    const { transform } = box.style;
    const [width, height] = [Number.parseFloat(box.style.width), Number.parseFloat(box.style.height)];
    let point: [number, number] = [x * width, y * height];
    // The last function of a transform applies first.
    for (const [, name, args] of [...transform.matchAll(/(\w+)\(([^)]*)\)/g)].reverse()) {
        const [a, b = '0'] = args.split(',').map((arg) => arg.trim());
        if (name === 'rotate') {
            const angle = (Number.parseFloat(a) * Math.PI) / 180;
            const [px, py] = point;
            point = [px * Math.cos(angle) - py * Math.sin(angle), px * Math.sin(angle) + py * Math.cos(angle)];
        } else {
            const part = (value: string, size: number) => (Number.parseFloat(value) / 100) * size;
            if (name === 'translateX') point = [point[0] + part(a, width), point[1]];
            else if (name === 'translateY') point = [point[0], point[1] + part(a, height)];
            else point = [point[0] + part(a, width), point[1] + part(b, height)];
        }
    }
    // Without a negative zero.
    return [Math.round(point[0]) + 0, Math.round(point[1]) + 0];
}

it('turns the box of an overlay with its page', async () => {
    const { overlays } = await renderSlider();
    await act(async () => answerOtherPages());
    const box = () => screen.getByTestId('overlay-2').parentElement as HTMLElement;
    // 300 wide, so 150 high.
    expect(overlays.get(2)).toBe(300);
    expect(box().style.transform).toBe('');

    // Turned a quarter, the page is 300 wide and 600 high: the box has the sides of the page before that.
    rotatePages();
    expect(overlays.get(2)).toBe(600);
    expect([box().style.width, box().style.height]).toEqual(['600px', '300px']);
    // The top left corner goes to the top right, and the top right one to the bottom right.
    expect([place(box(), [0, 0]), place(box(), [1, 0])]).toEqual([
        [300, 0],
        [300, 600],
    ]);

    rotatePages();
    expect(overlays.get(2)).toBe(300);
    expect([place(box(), [0, 0]), place(box(), [1, 0])]).toEqual([
        [300, 150],
        [0, 150],
    ]);

    rotatePages();
    expect(overlays.get(2)).toBe(600);
    expect([place(box(), [0, 0]), place(box(), [1, 0])]).toEqual([
        [0, 600],
        [0, 0],
    ]);
});
