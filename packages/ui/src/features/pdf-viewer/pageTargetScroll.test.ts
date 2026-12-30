import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepPageTargetInView } from './pageTargetScroll.js';

function rect(top: number, height: number): DOMRect {
    return { top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) };
}

/**
 * The structure of the PDF viewer: a page holds its canvas and, next to it, the layer its overlays are drawn in.
 */
function renderViewer({ boxTop }: { boxTop: () => number }) {
    const root = document.createElement('div');
    root.innerHTML = `
        <div data-scroller style="overflow-y: auto">
            <div data-page-index="0">
                <div><button><canvas></canvas></button><div><span data-box></span></div></div>
            </div>
        </div>`;
    document.body.append(root);
    const scroller = root.querySelector<HTMLElement>('[data-scroller]');
    const box = root.querySelector<HTMLElement>('[data-box]');
    if (!scroller || !box) throw new Error('viewer not rendered');
    Object.defineProperty(scroller, 'scrollHeight', { value: 5000 });
    Object.defineProperty(scroller, 'clientHeight', { value: 600, configurable: true });
    scroller.getBoundingClientRect = () => rect(0, 600);
    box.getBoundingClientRect = () => rect(boxTop(), 20);
    box.scrollIntoView = vi.fn();
    return { root, scroller, box };
}

describe('keepPageTargetInView', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
        document.body.innerHTML = '';
    });

    it('scrolls to the box, and reports it in place as soon as its page is drawn', () => {
        let top = 3000;
        const { root, box } = renderViewer({ boxTop: () => top });
        const onPlaced = vi.fn();
        keepPageTargetInView(root, { page: 1, selector: '[data-box]', onPlaced });

        vi.advanceTimersByTime(150);
        expect(box.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'instant' });
        expect(onPlaced).not.toHaveBeenCalled();

        top = 290;
        vi.advanceTimersByTime(150);
        expect(onPlaced).toHaveBeenCalled();
    });

    it('follows the box while the viewer still moves the view, then lets go', () => {
        let top = 290;
        const { root, box } = renderViewer({ boxTop: () => top });
        keepPageTargetInView(root, { page: 1, selector: '[data-box]' });
        vi.advanceTimersByTime(300);
        top = 900;
        vi.advanceTimersByTime(150);
        expect(box.scrollIntoView).toHaveBeenCalledTimes(1);

        top = 290;
        vi.advanceTimersByTime(450);
        top = 900;
        vi.advanceTimersByTime(1000);
        expect(box.scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it('follows the box until the size of every page is known', () => {
        let top = 290;
        const { root, box, scroller } = renderViewer({ boxTop: () => top });
        scroller.dataset.readingPages = 'true';
        keepPageTargetInView(root, { page: 1, selector: '[data-box]' });
        vi.advanceTimersByTime(2000);
        top = 900;
        vi.advanceTimersByTime(150);
        expect(box.scrollIntoView).toHaveBeenCalledTimes(1);

        top = 290;
        delete scroller.dataset.readingPages;
        vi.advanceTimersByTime(450);
        top = 900;
        vi.advanceTimersByTime(1000);
        expect(box.scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it('reports a box in place when the whole document is in view, with nothing to scroll', () => {
        const { root, box, scroller } = renderViewer({ boxTop: () => 700 });
        Object.defineProperty(scroller, 'clientHeight', { value: 5000 });
        const onPlaced = vi.fn();
        keepPageTargetInView(root, { page: 1, selector: '[data-box]', onPlaced });
        vi.advanceTimersByTime(150);
        expect(onPlaced).toHaveBeenCalled();
        expect(box.scrollIntoView).not.toHaveBeenCalled();
    });

    it('stops when the user takes over, and when it is cancelled', () => {
        const { root, box } = renderViewer({ boxTop: () => 3000 });
        keepPageTargetInView(root, { page: 1, selector: '[data-box]' });
        root.dispatchEvent(new Event('wheel'));
        const cancel = keepPageTargetInView(root, { page: 1, selector: '[data-box]' });
        cancel();
        vi.advanceTimersByTime(1000);
        expect(box.scrollIntoView).not.toHaveBeenCalled();
    });

    it('brings the page near the view when the viewer has not drawn it yet', () => {
        const { root, scroller } = renderViewer({ boxTop: () => 0 });
        const page = root.querySelector<HTMLElement>('[data-page-index]');
        if (!page) throw new Error('page not rendered');
        Object.defineProperty(page, 'offsetHeight', { value: 800 });
        keepPageTargetInView(root, { page: 4, selector: '[data-missing]' });
        vi.advanceTimersByTime(150);
        expect(scroller.scrollTop).toBe(2400);
    });

    it('moves on from the nearest page drawn, as pages can have different heights', () => {
        const { root, scroller } = renderViewer({ boxTop: () => 0 });
        const first = root.querySelector<HTMLElement>('[data-page-index]');
        // Pages 6 and 7, of which the view shows the end of the first one.
        for (const [index, top, height] of [
            [5, -100, 300],
            [6, 200, 1000],
        ]) {
            const page = document.createElement('div');
            page.dataset.pageIndex = String(index);
            page.getBoundingClientRect = () => rect(top, height);
            Object.defineProperty(page, 'offsetHeight', { value: height });
            scroller.append(page);
        }
        first?.remove();
        scroller.scrollTop = 4000;
        keepPageTargetInView(root, { page: 9, selector: '[data-missing]' });
        vi.advanceTimersByTime(150);
        expect(scroller.scrollTop).toBe(4000 + 200 + 2 * 1000);
    });
});
