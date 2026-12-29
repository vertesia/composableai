import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../__tests__/test-utils.js';
import { PanelResizeHandle } from './PanelResizeHandle.js';
import { DEFAULT_PANEL_WIDTH } from './panelWidth.js';
import {
    PANEL_WIDTH_STORAGE_KEY,
    resetPanelWidthForTests,
    setPanelWidth,
    usePagePanelWidth,
} from './panelWidthStore.js';

function Column() {
    const width = usePagePanelWidth();
    const ref = useRef<HTMLElement>(null);
    return (
        <aside ref={ref} aria-label="Details" data-width={width}>
            <PanelResizeHandle columnRef={ref} width={width} />
        </aside>
    );
}

describe('PanelResizeHandle', () => {
    afterEach(() => {
        vi.useRealTimers();
        cleanup();
        window.localStorage.clear();
        resetPanelWidthForTests();
    });

    it('puts the default width back on a double click, and keeps it', () => {
        setPanelWidth(800);
        renderWithProviders(<Column />);
        const handle = screen.getByRole('separator');
        expect(handle.getAttribute('aria-valuenow')).toBe('800');

        fireEvent.doubleClick(handle);
        expect(handle.getAttribute('aria-valuenow')).toBe(String(DEFAULT_PANEL_WIDTH));
        expect(window.localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBe(String(DEFAULT_PANEL_WIDTH));
    });

    it('widens by a click, for whoever cannot drag', () => {
        setPanelWidth(500);
        renderWithProviders(<Column />);
        const handle = screen.getByRole('separator');

        // jsdom has no layout: the width on screen, and that of the page.
        const column = screen.getByRole('complementary');
        vi.spyOn(column, 'getBoundingClientRect').mockImplementation(
            () => new DOMRect(0, 0, Number(column.dataset.width), 100),
        );
        vi.spyOn(column.parentElement as HTMLElement, 'clientWidth', 'get').mockReturnValue(1600);
        vi.useFakeTimers();

        fireEvent.click(handle, { detail: 1 });
        act(() => void vi.runAllTimers());
        expect(handle.getAttribute('aria-valuenow')).toBe('660');

        // The first click of a double click must not move the handle away from the second one.
        fireEvent.click(handle, { detail: 1 });
        fireEvent.click(handle, { detail: 2 });
        act(() => void vi.runAllTimers());
        expect(handle.getAttribute('aria-valuenow')).toBe('660');

        // A drag that starts right after a click is not undone by that click.
        handle.setPointerCapture = () => undefined;
        fireEvent.click(handle, { detail: 1 });
        fireEvent.pointerDown(handle);
        act(() => void vi.runAllTimers());
        expect(handle.getAttribute('aria-valuenow')).toBe('660');

        // The click that ends a drag does nothing, but the next one does.
        fireEvent.pointerDown(handle, { clientX: 100 });
        fireEvent.pointerMove(handle, { clientX: 90 });
        fireEvent.pointerUp(handle, { clientX: 90 });
        fireEvent.click(handle, { detail: 1 });
        act(() => void vi.runAllTimers());
        expect(handle.getAttribute('aria-valuenow')).toBe('670');
        fireEvent.click(handle, { detail: 0 });
        act(() => void vi.runAllTimers());
        expect(handle.getAttribute('aria-valuenow')).toBe('830');
    });
});
