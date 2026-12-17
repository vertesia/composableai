import { useUITranslation } from '@vertesia/ui/i18n';
import { type KeyboardEvent, type ReactNode, type PointerEvent as ReactPointerEvent, useEffect, useRef } from 'react';
import { PanelContext } from './PanelContext.js';
import {
    clampPanelWidth,
    MIN_PANEL_WIDTH,
    maxPanelWidth,
    panelWidthAfterDrag,
    panelWidthAfterKey,
} from './panelWidth.js';
import { setPanelWidth, usePagePanelWidth } from './panelWidthStore.js';

/** The widest the panel may be in its page layout (the window before it is mounted). */
function maxWidthFor(panel: HTMLElement | null): number {
    return maxPanelWidth(panel?.parentElement?.clientWidth ?? window.innerWidth);
}

interface PagePanelProps {
    children: ReactNode;
    /** Called by the close button and by Escape. */
    onClose: () => void;
}

/**
 * A panel docked on the right of a page, for a preview or the details of a selected item.
 *
 * Placed by `PageLayout`: it takes the full height of the page, next to the page header and body,
 * which narrow and stay usable. It scrolls on its own (`PanelBody`).
 *
 * - Resized by dragging its left edge, or with the arrow keys on that edge. The width is kept: the next panel,
 *   on any page and visit, opens at it (`usePagePanelWidth`).
 * - Opening it leaves the focus where it is (the list that opened it keeps the keyboard).
 * - Escape closes it from anywhere on the page, except from a menu, a list box or a dialog, which
 *   close themselves first. If the focus was inside, it goes back to where it was before entering.
 *
 * Made of `PanelHeader` (with `PanelTitle`, actions and the close button) and `PanelBody`.
 */
export function PagePanel({ children, onClose }: PagePanelProps) {
    const { t } = useUITranslation();
    const panelRef = useRef<HTMLElement>(null);
    // The width the user last gave a panel, fitted to this page: a narrow one keeps room for its own content, without
    // changing the width kept for wider pages.
    const width = clampPanelWidth(usePagePanelWidth(), maxWidthFor(panelRef.current));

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

    const onResizeStart = (event: ReactPointerEvent<HTMLDivElement>) => {
        event.preventDefault();
        const handle = event.currentTarget;
        handle.setPointerCapture(event.pointerId);
        const startX = event.clientX;
        const startWidth = width;
        const rightToLeft = isRightToLeft(handle);
        const onMove = (move: PointerEvent) =>
            setPanelWidth(
                panelWidthAfterDrag(startWidth, startX, move.clientX, rightToLeft, maxWidthFor(panelRef.current)),
            );
        const onEnd = () => {
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onEnd);
            handle.removeEventListener('pointercancel', onEnd);
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onEnd);
        handle.addEventListener('pointercancel', onEnd);
    };

    const onResizeKey = (event: KeyboardEvent<HTMLDivElement>) => {
        const rightToLeft = isRightToLeft(event.currentTarget);
        const next = panelWidthAfterKey(width, event.key, rightToLeft, maxWidthFor(panelRef.current));
        if (next === undefined) return;
        event.preventDefault();
        setPanelWidth(next);
    };

    const maxWidth = maxWidthFor(panelRef.current);

    return (
        <PanelContext.Provider value={{ onClose }}>
            <aside
                ref={panelRef}
                tabIndex={-1}
                data-slot="page-panel"
                className="relative flex min-h-0 flex-col border-s bg-background outline-none"
                style={{ width }}
            >
                {/* A focusable separator is the ARIA pattern for a resize handle (window splitter). */}
                {/* biome-ignore lint/a11y/useSemanticElements: <hr> cannot be focused or dragged. */}
                <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={t('layout.resizePanel')}
                    aria-valuenow={width}
                    aria-valuemin={MIN_PANEL_WIDTH}
                    aria-valuemax={maxWidth}
                    tabIndex={0}
                    className="absolute inset-y-0 -inset-s-1 z-30 w-2 cursor-ew-resize touch-none transition-colors hover:bg-info focus-visible:bg-info focus-visible:outline-none"
                    onPointerDown={onResizeStart}
                    onKeyDown={onResizeKey}
                />
                {children}
            </aside>
        </PanelContext.Provider>
    );
}

/** Whether the element is laid out right to left (an RTL language). */
function isRightToLeft(element: Element): boolean {
    return getComputedStyle(element).direction === 'rtl';
}
