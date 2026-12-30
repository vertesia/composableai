/** How long to wait for the viewer to draw the target's page before giving up the scroll (chosen). */
const SCROLL_WAIT_MS = 10_000;
/** Delay between checks, and before the first one, so the viewer's own jump to the page comes first (chosen). */
const SCROLL_RETRY_MS = 150;
/** Checks in a row the target must stay in place before the view stops following it: 450 ms (chosen). */
const STABLE_CHECKS = 3;
/** How far from its place in the view (the middle, or the top for a page) a target may be and still count as placed,
 * in CSS pixels (chosen). */
const CENTER_TOLERANCE = 48;

export interface PageTarget {
    /** 1-based page the target is on. */
    page: number;
    /** Selects the target inside the viewer. Without one the target is the page itself, brought to the top. */
    selector?: string;
    /** Called when the target is in place, when the wait ends, and when the user takes over. */
    onPlaced?: () => void;
}

/**
 * Bring a target drawn over a page of `SimplePdfViewer` to the middle of the view, and keep it there while the viewer
 * settles: its own jump to the page and its layout passes (the PDF loading, a resize) can move the view again. It stops
 * once the target has stayed in place, or when the user scrolls or clicks in the viewer.
 *
 * @returns a function that stops it.
 */
export function keepPageTargetInView(root: HTMLElement, { page, selector, onPlaced }: PageTarget): () => void {
    const pageOnly = selector === undefined;
    const pageSelector = `[data-page-index="${page - 1}"]`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let stable = 0;
    const stop = () => {
        stopped = true;
        onPlaced?.();
    };
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    for (const e of events) root.addEventListener(e, stop, { passive: true });
    const started = Date.now();
    const check = () => {
        if (stopped) return;
        if (Date.now() - started > SCROLL_WAIT_MS) {
            onPlaced?.();
            return;
        }
        const target = root.querySelector<HTMLElement>(selector ?? pageSelector);
        const scroller = target && scrollParentOf(target);
        if (!target) {
            // The viewer draws only the pages near the view: move towards the target's page from the nearest one drawn.
            // Pages can differ in height, so it may take several checks to get there.
            const nearest = nearestDrawnPage(root, page - 1);
            const pages = nearest && scrollParentOf(nearest.element);
            if (nearest && pages) {
                const top = nearest.element.getBoundingClientRect().top - pages.getBoundingClientRect().top;
                pages.scrollTop += top + (page - 1 - nearest.index) * nearest.element.offsetHeight;
            }
        } else {
            // Without anything to scroll, every page is in view.
            if (!scroller || isPlaced(target, scroller, pageOnly)) {
                // Shown once the page itself is drawn, not its placeholder.
                const drawn = !!(pageOnly ? target : target.closest('[data-page-index]'))?.querySelector('canvas');
                if (drawn) onPlaced?.();
                // While the list still reads the sizes of the pages, those above the target can grow and push it away.
                stable = root.querySelector('[data-reading-pages]') ? 0 : stable + 1;
                if (drawn && stable >= STABLE_CHECKS) return;
            } else {
                stable = 0;
                target.scrollIntoView({ block: pageOnly ? 'start' : 'center', behavior: 'instant' });
            }
        }
        timer = setTimeout(check, SCROLL_RETRY_MS);
    };
    timer = setTimeout(check, SCROLL_RETRY_MS);
    return () => {
        stopped = true;
        clearTimeout(timer);
        for (const e of events) root.removeEventListener(e, stop);
    };
}

function nearestDrawnPage(root: HTMLElement, index: number) {
    let nearest: { element: HTMLElement; index: number } | undefined;
    for (const element of root.querySelectorAll<HTMLElement>('[data-page-index]')) {
        const drawn = Number(element.dataset.pageIndex);
        if (!nearest || Math.abs(drawn - index) < Math.abs(nearest.index - index)) nearest = { element, index: drawn };
    }
    return nearest;
}

/** The nearest ancestor that scrolls vertically. */
function scrollParentOf(element: HTMLElement): HTMLElement | null {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const { overflowY } = getComputedStyle(parent);
        if ((overflowY === 'auto' || overflowY === 'scroll') && parent.scrollHeight > parent.clientHeight)
            return parent;
    }
    return null;
}

/**
 * Whether `element` is where it should be in what `scroller` shows: its middle in the middle, or its top at the top.
 * At the end of the document, where the view cannot scroll that far, being in view is enough.
 */
function isPlaced(element: HTMLElement, scroller: HTMLElement, atTop: boolean) {
    const box = element.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
    if (atEnd && box.top >= view.top - CENTER_TOLERANCE && box.top < view.bottom) return true;
    if (atTop) return Math.abs(box.top - view.top) <= CENTER_TOLERANCE;
    return Math.abs(box.top + box.height / 2 - (view.top + view.height / 2)) <= CENTER_TOLERANCE;
}
