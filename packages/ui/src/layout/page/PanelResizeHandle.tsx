import { useSingleClick } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import {
    type KeyboardEvent,
    type MouseEvent,
    type PointerEvent as ReactPointerEvent,
    type RefObject,
    useRef,
} from 'react';
import {
    DEFAULT_PANEL_WIDTH,
    MIN_PANEL_WIDTH,
    maxPanelWidth,
    panelWidthAfterClick,
    panelWidthAfterDrag,
    panelWidthAfterKey,
} from './panelWidth.js';
import { setPanelWidth } from './panelWidthStore.js';

/** The widest a side column may be in its container (the window before it is mounted). */
export function maxPanelWidthFor(column: HTMLElement | null): number {
    return maxPanelWidth(column?.parentElement?.clientWidth ?? window.innerWidth);
}

interface PanelResizeHandleProps {
    /** The column it resizes: a side column at the end of its container, placed `relative`. */
    columnRef: RefObject<HTMLElement | null>;
    /** The column's width (its value for assistive technologies; a resize starts from the width on screen). */
    width: number;
}

/**
 * The handle on the start edge of a side column (`PagePanel`, a detail page's details) that resizes it: dragged, with
 * the arrow keys once focused (RTL aware), or by clicks, for whoever cannot drag: each click widens the column, then
 * starts over from the smallest width. It sets the side panel's width (`usePagePanelWidth`), so every column
 * reading it follows, and the width is kept for the next visits. The column keeps at least 400px for the page.
 * A double click puts the default width back.
 */
export function PanelResizeHandle({ columnRef, width }: PanelResizeHandleProps) {
    const { t } = useUITranslation();
    const hasDragged = useRef(false);
    const singleClick = useSingleClick();

    const onResizeStart = (event: ReactPointerEvent<HTMLDivElement>) => {
        event.preventDefault();
        singleClick.cancel();
        const handle = event.currentTarget;
        handle.setPointerCapture(event.pointerId);
        const startX = event.clientX;
        hasDragged.current = false;
        const startWidth = shownWidth(columnRef.current, width);
        const rightToLeft = isRightToLeft(handle);
        const onMove = (move: PointerEvent) => {
            // A hand that trembles during a click does not drag.
            if (!hasDragged.current && Math.abs(move.clientX - startX) < 4) return;
            hasDragged.current = true;
            setPanelWidth(
                panelWidthAfterDrag(startWidth, startX, move.clientX, rightToLeft, maxPanelWidthFor(columnRef.current)),
            );
        };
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
        const next = panelWidthAfterKey(
            shownWidth(columnRef.current, width),
            event.key,
            rightToLeft,
            maxPanelWidthFor(columnRef.current),
        );
        if (next === undefined) return;
        event.preventDefault();
        setPanelWidth(next);
    };

    const onResizeClick = (event: MouseEvent<HTMLDivElement>) => {
        // The click that ends a drag.
        if (hasDragged.current) {
            hasDragged.current = false;
            return;
        }
        singleClick.onClick(event, () => {
            const shown = shownWidth(columnRef.current, width);
            setPanelWidth(panelWidthAfterClick(shown, maxPanelWidthFor(columnRef.current)));
        });
    };

    // A focusable separator is the ARIA pattern for a resize handle (window splitter).
    return (
        // biome-ignore lint/a11y/useSemanticElements: <hr> cannot be focused or dragged.
        <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t('layout.resizePanel')}
            title={t('layout.resizeHint')}
            aria-valuenow={width}
            aria-valuemin={MIN_PANEL_WIDTH}
            aria-valuemax={maxPanelWidthFor(columnRef.current)}
            tabIndex={0}
            data-slot="panel-resize-handle"
            className="absolute inset-y-0 -inset-s-1 z-30 w-2 cursor-ew-resize touch-none transition-colors hover:bg-info focus-visible:bg-info focus-visible:outline-none"
            onPointerDown={onResizeStart}
            onKeyDown={onResizeKey}
            onClick={onResizeClick}
            onDoubleClick={() => setPanelWidth(DEFAULT_PANEL_WIDTH)}
        />
    );
}

/**
 * The width the column has on screen, which a narrow page may hold below the one asked for: a drag or a key starts
 * from what the user sees, so the edge does not jump on the first move.
 */
function shownWidth(column: HTMLElement | null, width: number): number {
    return column ? Math.round(column.getBoundingClientRect().width) : width;
}

/** Whether the element is laid out right to left (an RTL language). */
function isRightToLeft(element: Element): boolean {
    return getComputedStyle(element).direction === 'rtl';
}
