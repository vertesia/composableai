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
    Object.defineProperty(scroller, 'clientHeight', { value: 600 });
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
});
