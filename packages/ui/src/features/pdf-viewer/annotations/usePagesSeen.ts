import { type RefObject, useEffect, useRef } from 'react';
import type { PdfPageLayout } from '../pageLayout.js';

/** How often the view is looked at, in milliseconds, and how many times in a row a page must be there (chosen: 1 s). */
const CHECK_INTERVAL = 500;
const MIN_CHECKS = 3;

/** The pages that the view shows: at least half of the page, or half of the view for a page that is higher than it. */
export function pagesInView(layout: PdfPageLayout, top: number, height: number): number[] {
    if (layout.height === 0 || height === 0) return [];
    const bottom = Math.min(top + height, layout.height);
    const pages: number[] = [];
    const last = Math.floor(layout.pageAt(Math.max(0, bottom - 1)));
    for (let page = Math.floor(layout.pageAt(top)); page <= last; page++) {
        const pageTop = layout.topOf(page);
        const pageHeight = layout.pageHeight(page);
        const shown = Math.min(bottom, pageTop + pageHeight) - Math.max(top, pageTop);
        if (shown >= Math.min(pageHeight, height) / 2) pages.push(page);
    }
    return pages;
}

/**
 * Tells which pages were on the screen for a moment. Without `onSeen`, nothing is looked at. Not from the events of the
 * scroll: a page also comes into view with a zoom, or once it is drawn.
 */
export function usePagesSeen(
    containerRef: RefObject<HTMLElement | null>,
    layoutRef: RefObject<PdfPageLayout | null>,
    pagesSeen: number[] | undefined,
    onSeen: ((pages: number[]) => void) | undefined,
) {
    const latest = useRef({ pagesSeen, onSeen });
    useEffect(() => {
        latest.current = { pagesSeen, onSeen };
    });
    const isActive = onSeen !== undefined;
    useEffect(() => {
        if (!isActive) return;
        let checks = new Map<number, number>();
        const check = () => {
            const container = containerRef.current;
            const layout = layoutRef.current;
            // A dialog over the pages hides the rest from assistive technologies, and leaves it where it is.
            const isCovered = container?.closest('[aria-hidden="true"], [inert]') != null;
            const isShown =
                document.visibilityState === 'visible' && container?.checkVisibility?.() !== false && !isCovered;
            const before = checks;
            checks = new Map();
            if (!container || !layout || !isShown) return;
            const { pagesSeen, onSeen } = latest.current;
            const seen = new Set(pagesSeen);
            for (const page of pagesInView(layout, container.scrollTop, container.clientHeight)) {
                // A blank page that is still being drawn shows nothing.
                const isDrawn = container.querySelector(`[data-page-index="${page - 1}"] [data-drawn]`) !== null;
                if (isDrawn && !seen.has(page)) checks.set(page, (before.get(page) ?? 0) + 1);
            }
            const opened = [...checks].filter(([, count]) => count >= MIN_CHECKS).map(([page]) => page);
            if (opened.length > 0) onSeen?.(opened);
        };
        const timer = setInterval(check, CHECK_INTERVAL);
        return () => clearInterval(timer);
    }, [isActive, containerRef, layoutRef]);
}
