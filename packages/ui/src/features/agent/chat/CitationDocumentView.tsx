import type { AnswerCitation } from '@vertesia/common';
import { Spinner } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SimplePdfViewer } from '../../pdf-viewer/SimplePdfViewer.js';
import { CitationRegions, useCitationPdfUrl } from './ModernAgentOutput/CitationChip.js';
import type { DocumentCitations } from './types/document.js';

/** How long to wait for the viewer to draw the focused citation's page before giving up the scroll (chosen). */
const SCROLL_WAIT_MS = 10_000;
/** Delay between checks, and before the first one, so the viewer's own jump to the page comes first (chosen). */
const SCROLL_RETRY_MS = 150;
/** Checks in a row the highlight must stay centered before the view stops following it: 450 ms (chosen). */
const STABLE_CHECKS = 3;
/** How far from its place in the view (the middle, or the top for a page) a target may be and still count as placed,
 * in CSS pixels (chosen). */
const CENTER_TOLERANCE = 48;

interface CitationDocumentViewProps {
    /** The citations of one answer on this document, and the one that was clicked. Each click is a new object. */
    view: DocumentCitations;
}

/**
 * A cited document in the document panel: the PDF viewer with its zoom and page controls, every citation of the answer
 * drawn over its page, and the clicked citation scrolled into the middle on each click. A citation located to its page
 * only (no regions) scrolls its page to the top of the view.
 */
export function CitationDocumentView({ view }: CitationDocumentViewProps) {
    const { citations, focused } = view;
    const { t } = useUITranslation();
    const pdfUrl = useCitationPdfUrl(focused);
    const container = useRef<HTMLDivElement>(null);
    // The PDF whose view is in place: until then the viewer is drawn hidden, so it does not show page 1, then jump.
    const [placedUrl, setPlacedUrl] = useState<string>();

    const byPage = useMemo(() => {
        const pages = new Map<number, AnswerCitation[]>();
        for (const c of citations) {
            if (!c.page) continue;
            pages.set(c.page, [...(pages.get(c.page) ?? []), c]);
        }
        return pages;
    }, [citations]);

    const goTo = useMemo(
        () => (view.focused.page ? { page: view.focused.page, pageOnly: !view.focused.regions.length } : undefined),
        [view],
    );

    const renderPageOverlay = useCallback(
        (page: number, width: number) => {
            const onPage = byPage.get(page);
            return onPage ? <CitationRegions citations={onPage} width={width} focused={focused} /> : null;
        },
        [byPage, focused],
    );

    // The viewer jumps to the page, and its own layout passes (the PDF loading, a resize) can move the view again: keep
    // the focused highlight in the middle until it has stayed there, or until the user scrolls or clicks in the panel.
    useEffect(() => {
        const root = container.current;
        if (!pdfUrl || !goTo || !root) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let stopped = false;
        let stable = 0;
        const place = () => setPlacedUrl(pdfUrl);
        const stop = () => {
            stopped = true;
            place();
        };
        const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
        for (const e of events) root.addEventListener(e, stop, { passive: true });
        const started = Date.now();
        const check = () => {
            if (stopped) return;
            if (Date.now() - started > SCROLL_WAIT_MS) {
                place();
                return;
            }
            const target = root.querySelector<HTMLElement>(
                goTo.pageOnly ? `[data-page-index="${goTo.page - 1}"]` : '[data-citation-region][data-focused="true"]',
            );
            const scroller = target && scrollParentOf(target);
            if (!target) {
                // The viewer draws only the pages near the view: bring the cited page there by its position first.
                const anyPage = root.querySelector<HTMLElement>('[data-page-index]');
                const pages = anyPage && scrollParentOf(anyPage);
                if (anyPage && pages) pages.scrollTop = (goTo.page - 1) * anyPage.offsetHeight;
            } else if (scroller) {
                if (isPlaced(target, scroller, goTo.pageOnly)) {
                    // Shown once the cited page itself is drawn, not its placeholder.
                    const drawn = !!(goTo.pageOnly ? target : target.parentElement)?.querySelector('canvas');
                    if (drawn) place();
                    stable += 1;
                    if (drawn && stable >= STABLE_CHECKS) return;
                } else {
                    stable = 0;
                    target.scrollIntoView({ block: goTo.pageOnly ? 'start' : 'center', behavior: 'instant' });
                }
            }
            timer = setTimeout(check, SCROLL_RETRY_MS);
        };
        timer = setTimeout(check, SCROLL_RETRY_MS);
        return () => {
            clearTimeout(timer);
            for (const e of events) root.removeEventListener(e, stop);
        };
    }, [pdfUrl, goTo]);

    if (pdfUrl === null || !focused.page) {
        return <div className="p-4 text-sm text-muted">{t('agent.citation.unavailable')}</div>;
    }
    if (pdfUrl === undefined) {
        return (
            <div className="flex h-full items-center justify-center">
                <Spinner size="lg" />
            </div>
        );
    }
    const placed = placedUrl === pdfUrl;
    return (
        <div ref={container} className="relative h-full">
            <div className={placed ? 'h-full' : 'pointer-events-none h-full opacity-0'}>
                <SimplePdfViewer url={pdfUrl} className="h-full" renderPageOverlay={renderPageOverlay} goTo={goTo} />
            </div>
            {!placed && (
                <div className="absolute inset-0 flex items-center justify-center">
                    <Spinner size="lg" />
                </div>
            )}
        </div>
    );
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
