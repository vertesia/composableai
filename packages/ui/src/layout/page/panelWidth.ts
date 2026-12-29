/** The panel's width when it opens. */
export const DEFAULT_PANEL_WIDTH = 560;
/** The narrowest the panel may be. */
export const MIN_PANEL_WIDTH = 400;
/** The page keeps at least this much room for its own content next to the panel. */
const MIN_PAGE_WIDTH = 400;
/** How much an arrow key widens or narrows the panel. */
const KEYBOARD_STEP = 16;
/** How much a click on the resize handle widens the panel. */
const CLICK_STEP = 160;

/** The widest the panel may be in a page layout this wide: the layout, minus the room the page keeps. */
export function maxPanelWidth(layoutWidth: number): number {
    return Math.max(MIN_PANEL_WIDTH, layoutWidth - MIN_PAGE_WIDTH);
}

/** The width kept between the panel's minimum and the given maximum. */
export function clampPanelWidth(width: number, maxWidth: number): number {
    return Math.min(Math.max(width, MIN_PANEL_WIDTH), maxWidth);
}

/**
 * The width after an arrow key on the resize handle, or `undefined` for any other key. The panel sits at
 * the end of the page, so the arrow towards the page's start widens it: left in LTR, right in RTL.
 */
export function panelWidthAfterKey(width: number, key: string, rightToLeft: boolean, maxWidth: number) {
    const [widen, narrow] = rightToLeft ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight'];
    if (key === widen) return clampPanelWidth(width + KEYBOARD_STEP, maxWidth);
    if (key === narrow) return clampPanelWidth(width - KEYBOARD_STEP, maxWidth);
    return undefined;
}

/** The width after a click on the resize handle: a step wider, or the smallest once it is at its widest. */
export function panelWidthAfterClick(width: number, maxWidth: number): number {
    return width >= maxWidth ? MIN_PANEL_WIDTH : clampPanelWidth(width + CLICK_STEP, maxWidth);
}

/** The width while dragging the handle from `startX` to `x`: towards the page's start widens the panel. */
export function panelWidthAfterDrag(
    startWidth: number,
    startX: number,
    x: number,
    rightToLeft: boolean,
    maxWidth: number,
): number {
    const towardsStart = rightToLeft ? x - startX : startX - x;
    return clampPanelWidth(startWidth + towardsStart, maxWidth);
}
