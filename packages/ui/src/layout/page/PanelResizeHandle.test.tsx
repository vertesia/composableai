import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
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

        // jsdom has no layout: a click starts from a width of 0, so from the smallest.
        fireEvent.click(handle, { detail: 1 });
        expect(handle.getAttribute('aria-valuenow')).toBe('400');
        fireEvent.click(handle, { detail: 2 });
        expect(handle.getAttribute('aria-valuenow')).toBe('400');
    });
});
