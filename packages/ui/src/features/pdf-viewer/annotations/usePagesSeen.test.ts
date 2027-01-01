import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPageLayout } from '../pageLayout.js';
import { pagesInView, usePagesSeen } from './usePagesSeen.js';

describe('pagesInView', () => {
    it('has the pages of which half is shown, and the one that fills half of the view', () => {
        const layout = createPageLayout([100, 100, 1000, 100]);
        expect(pagesInView(layout, 0, 200)).toEqual([1, 2]);
        expect(pagesInView(layout, 40, 110)).toEqual([1, 2]);
        expect(pagesInView(layout, 60, 100)).toEqual([2]);
        expect(pagesInView(layout, 500, 200)).toEqual([3]);
        // The last one never comes to the top.
        expect(pagesInView(layout, 1100, 200)).toEqual([3, 4]);
        expect(pagesInView(layout, 1100, 5000)).toEqual([4]);
        expect(pagesInView(createPageLayout([]), 0, 200)).toEqual([]);
        expect(pagesInView(layout, 0, 0)).toEqual([]);
    });
});

describe('usePagesSeen', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    function setup() {
        const container = document.createElement('div');
        container.innerHTML = [0, 1, 2]
            .map((index) => `<div data-page-index="${index}"><div data-drawn=""></div></div>`)
            .join('');
        let top = 0;
        vi.spyOn(container, 'scrollTop', 'get').mockImplementation(() => top);
        vi.spyOn(container, 'clientHeight', 'get').mockReturnValue(100);
        const onSeen = vi.fn();
        const view = renderHook(
            ({ seen, isOpen }: { seen: number[]; isOpen: boolean }) =>
                usePagesSeen(
                    { current: container },
                    { current: createPageLayout([100, 100, 100]) },
                    seen,
                    isOpen ? onSeen : undefined,
                ),
            { initialProps: { seen: [] as number[], isOpen: true } },
        );
        const scrollTo = (value: number) => {
            top = value;
        };
        return { container, onSeen, scrollTo, ...view };
    }

    it('tells a page that stays in view, and not one that goes by', () => {
        const { onSeen, scrollTo, rerender } = setup();
        vi.advanceTimersByTime(1000);
        scrollTo(100);
        vi.advanceTimersByTime(1000);
        scrollTo(200);
        expect(onSeen).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1500);
        expect(onSeen.mock.calls).toEqual([[[3]]]);
        rerender({ seen: [3], isOpen: true });
        vi.advanceTimersByTime(5000);
        expect(onSeen).toHaveBeenCalledOnce();
    });

    it('tells none that is not drawn, behind another tab or a dialog, or while nobody asks', () => {
        const { container, onSeen, rerender } = setup();
        const drawn = container.querySelector('[data-drawn]');
        drawn?.removeAttribute('data-drawn');
        vi.advanceTimersByTime(5000);
        drawn?.setAttribute('data-drawn', '');
        const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        vi.advanceTimersByTime(5000);
        visibility.mockReturnValue('visible');
        container.setAttribute('aria-hidden', 'true');
        vi.advanceTimersByTime(5000);
        container.removeAttribute('aria-hidden');
        rerender({ seen: [], isOpen: false });
        vi.advanceTimersByTime(5000);
        expect(onSeen).not.toHaveBeenCalled();
        rerender({ seen: [], isOpen: true });
        vi.advanceTimersByTime(1500);
        expect(onSeen).toHaveBeenCalledExactlyOnceWith([1]);
    });
});
