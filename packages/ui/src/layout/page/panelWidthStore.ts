import { useSyncExternalStore } from 'react';
import { DEFAULT_PANEL_WIDTH, MIN_PANEL_WIDTH } from './panelWidth.js';

/** Where the width the user gave the side panel is kept, for every page and visit. */
export const PANEL_WIDTH_STORAGE_KEY = 'vertesia.ui.pagePanel.width';

/**
 * The width a stored value names: a whole number of pixels, at least the panel's minimum; the default for anything
 * else (nothing stored, a value from another version).
 */
export function parsePanelWidth(value: string | null): number {
    const width = Number(value);
    return Number.isInteger(width) && width >= MIN_PANEL_WIDTH ? width : DEFAULT_PANEL_WIDTH;
}

function readStored(): number {
    try {
        return parsePanelWidth(window.localStorage.getItem(PANEL_WIDTH_STORAGE_KEY));
    } catch {
        // Storage blocked (private window, a policy): the default, for this visit.
        return DEFAULT_PANEL_WIDTH;
    }
}

let current: number | undefined;
const listeners = new Set<() => void>();

function getWidth(): number {
    current ??= readStored();
    return current;
}

/** Sets the side panel's width everywhere it is read, and keeps it for the next visits. */
export function setPanelWidth(width: number) {
    if (width === getWidth()) return;
    current = width;
    try {
        window.localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, String(width));
    } catch {
        // Not kept beyond this visit; the pages still share it.
    }
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/**
 * The width of the side panel (`PagePanel`), as the user last left it: kept between visits, and shared by whatever
 * takes the same place, such as a detail page's details column. Not clamped to the page: each user of it fits it to
 * the room it has.
 */
export function usePagePanelWidth(): number {
    return useSyncExternalStore(subscribe, getWidth, () => DEFAULT_PANEL_WIDTH);
}

/** Forgets the width read so far (tests). */
export function resetPanelWidthForTests() {
    current = undefined;
}
