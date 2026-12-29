import { useEffect, useRef } from 'react';

/**
 * While an item of a list is previewed (`selectedId`), the arrow keys preview the previous or next item:
 * up and down, and left and right too for a grid of cards (in the order of the list). Keys meant for a field,
 * a media player, a menu or the preview's own content are left to them.
 */
export function usePreviewArrowKeys<T extends { id: string }>(
    items: T[],
    selectedId: string | null | undefined,
    show: (item: T) => void,
) {
    // Through a ref: `show` is a new function on every render, the listener need not follow it.
    const showRef = useRef(show);
    showRef.current = show;
    useEffect(() => {
        if (!selectedId) return;
        const onKeyDown = (event: KeyboardEvent) => {
            const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[
                event.key
            ];
            if (!step) return;
            if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            if (isArrowKeyOwner(event.target)) return;
            const index = items.findIndex((item) => item.id === selectedId);
            const next = index < 0 ? undefined : items[index + step];
            if (!next) return;
            event.preventDefault();
            showRef.current(next);
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [selectedId, items]);
}

/** The items before and after the previewed one, for the preview's "previous" and "next" buttons. */
export function previewNeighbors<T extends { id: string }>(
    items: T[],
    selectedId: string | null | undefined,
): { previous?: T; next?: T } {
    const index = selectedId ? items.findIndex((item) => item.id === selectedId) : -1;
    return index < 0 ? {} : { previous: items[index - 1], next: items[index + 1] };
}

/**
 * An element that uses the arrow keys itself: a field, a media player, the docked preview, a menu, a list box,
 * a slider, tabs… The list leaves the keys to it.
 * A side panel is a dialog too, but the list may be in it, or be what it previews.
 */
function isArrowKeyOwner(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable) return true;
    if (target.closest('input, textarea, select, video, audio')) return true;
    // Inside the docked preview's content, the arrows scroll it (its header buttons leave them to the list).
    if (target.closest('[data-slot="panel-body"]')) return true;
    return !!target.closest(
        '[role="menu"], [role="menubar"], [role="listbox"], [role="combobox"], [role="slider"], [role="separator"], [role="tablist"], [role="radiogroup"], [role="tree"], [role="grid"], [role="dialog"]:not([data-slot="side-panel"])',
    );
}
