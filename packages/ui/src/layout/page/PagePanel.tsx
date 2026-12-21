import { type ReactNode, useEffect, useRef } from 'react';
import { PanelContext } from './PanelContext.js';
import { maxPanelWidthFor, PanelResizeHandle } from './PanelResizeHandle.js';
import { clampPanelWidth } from './panelWidth.js';
import { usePagePanelWidth } from './panelWidthStore.js';

interface PagePanelProps {
    children: ReactNode;
    /** Called by the close button and by Escape. */
    onClose: () => void;
}

/**
 * A panel docked on the right of a page, for a preview or the details of a selected item.
 *
 * Placed by `PageLayout`: under the page header, which keeps the full width (its actions do not move), next to
 * the body, which narrows and stays usable. It scrolls on its own (`PanelBody`).
 *
 * - Resized by dragging its left edge, or with the arrow keys on that edge (`PanelResizeHandle`). The width is
 *   kept: the next panel, on any page and visit, opens at it (`usePagePanelWidth`).
 * - Opening it leaves the focus where it is (the list that opened it keeps the keyboard).
 * - Escape closes it from anywhere on the page, except from a menu, a list box or a dialog, which
 *   close themselves first. If the focus was inside, it goes back to where it was before entering.
 *
 * Made of `PanelHeader` (with `PanelTitle`, actions and the close button) and `PanelBody`.
 */
export function PagePanel({ children, onClose }: PagePanelProps) {
    const panelRef = useRef<HTMLElement>(null);
    // The width the user last gave a panel, fitted to this page: a narrow one keeps room for its own content, without
    // changing the width kept for wider pages.
    const width = clampPanelWidth(usePagePanelWidth(), maxPanelWidthFor(panelRef.current));

    // The last element focused outside the panel: where the focus goes back if the panel closes with it.
    const lastOutside = useRef<HTMLElement | null>(null);
    useEffect(() => {
        const onFocusIn = (event: FocusEvent) => {
            if (event.target instanceof HTMLElement && !panelRef.current?.contains(event.target)) {
                lastOutside.current = event.target;
            }
        };
        document.addEventListener('focusin', onFocusIn);
        const panel = panelRef.current;
        return () => {
            document.removeEventListener('focusin', onFocusIn);
            if (panel?.contains(document.activeElement) && lastOutside.current?.isConnected) {
                lastOutside.current.focus();
            }
        };
    }, []);

    // Escape closes the panel from anywhere, unless a menu, a list box or a dialog has it (they close first).
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    useEffect(() => {
        const onKeyDown = (event: globalThis.KeyboardEvent) => {
            if (event.key !== 'Escape' || event.defaultPrevented) return;
            const target = event.target instanceof HTMLElement ? event.target : null;
            if (target?.closest('[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]')) return;
            onCloseRef.current();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, []);

    return (
        <PanelContext.Provider value={{ onClose }}>
            <aside
                ref={panelRef}
                tabIndex={-1}
                data-slot="page-panel"
                className="relative flex min-h-0 flex-col border-s bg-background outline-none"
                style={{ width }}
            >
                <PanelResizeHandle columnRef={panelRef} width={width} />
                {children}
            </aside>
        </PanelContext.Provider>
    );
}
