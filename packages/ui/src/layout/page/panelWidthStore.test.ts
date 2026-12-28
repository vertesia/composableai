import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PANEL_WIDTH } from './panelWidth.js';
import {
    PANEL_WIDTH_STORAGE_KEY,
    parsePanelWidth,
    resetPanelWidthForTests,
    setPanelWidth,
    usePagePanelWidth,
} from './panelWidthStore.js';

describe('parsePanelWidth', () => {
    it('reads a stored width, and falls back to the default for anything else', () => {
        expect(parsePanelWidth('720')).toBe(720);
        expect(parsePanelWidth(null)).toBe(DEFAULT_PANEL_WIDTH);
        expect(parsePanelWidth('wide')).toBe(DEFAULT_PANEL_WIDTH);
        expect(parsePanelWidth('12.5')).toBe(DEFAULT_PANEL_WIDTH);
        // Narrower than the panel may be.
        expect(parsePanelWidth('100')).toBe(DEFAULT_PANEL_WIDTH);
    });
});

describe('usePagePanelWidth', () => {
    afterEach(() => {
        window.localStorage.clear();
        resetPanelWidthForTests();
        vi.restoreAllMocks();
    });

    it('opens at the width kept from an earlier visit', () => {
        window.localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, '640');
        const { result } = renderHook(() => usePagePanelWidth());
        expect(result.current).toBe(640);
    });

    it('shares a new width with every reader and keeps it', () => {
        const first = renderHook(() => usePagePanelWidth());
        const second = renderHook(() => usePagePanelWidth());
        expect(first.result.current).toBe(DEFAULT_PANEL_WIDTH);

        act(() => setPanelWidth(700));
        expect(first.result.current).toBe(700);
        expect(second.result.current).toBe(700);
        expect(window.localStorage.getItem(PANEL_WIDTH_STORAGE_KEY)).toBe('700');
    });

    it('still works when the storage is blocked', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        const { result } = renderHook(() => usePagePanelWidth());
        expect(result.current).toBe(DEFAULT_PANEL_WIDTH);
        act(() => setPanelWidth(620));
        expect(result.current).toBe(620);
    });
});
