import type { AnswerCitation } from '@vertesia/common';
import { Spinner } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keepPageTargetInView } from '../../pdf-viewer/pageTargetScroll.js';
import { SimplePdfViewer } from '../../pdf-viewer/SimplePdfViewer.js';
import { CitationRegions, useCitationPdf } from './ModernAgentOutput/CitationChip.js';
import type { DocumentCitations } from './types/document.js';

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
    const { url: pdfUrl, language } = useCitationPdf(focused);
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

    useEffect(() => {
        const root = container.current;
        if (!pdfUrl || !goTo || !root) return;
        return keepPageTargetInView(root, {
            page: goTo.page,
            selector: goTo.pageOnly ? undefined : '[data-citation-region][data-focused="true"]',
            onPlaced: () => setPlacedUrl(pdfUrl),
        });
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
                <SimplePdfViewer
                    url={pdfUrl}
                    language={language}
                    className="h-full"
                    renderPageOverlay={renderPageOverlay}
                    goTo={goTo}
                />
            </div>
            {!placed && (
                <div className="absolute inset-0 flex items-center justify-center">
                    <Spinner size="lg" />
                </div>
            )}
        </div>
    );
}
