import type { ContentObject } from '@vertesia/common';
import { Spinner } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { type ReactNode, useEffect, useState } from 'react';
import { getDocumentLanguage } from '../document-viewer/documentLanguage.js';
import type { PdfAnnotations } from './annotations/types.js';
import { FullscreenPageSlider } from './FullscreenPageSlider';
import { usePdfUrl } from './usePdfUrl.js';

interface SimplePdfViewerProps {
    /** The content object containing the PDF (optional if url or source is provided) */
    object?: ContentObject;
    /** Direct signed URL to the PDF (ready to use, no resolution needed) */
    url?: string;
    /** Storage source path that needs to be resolved to a download URL */
    source?: string;
    /** The language of the document, as a BCP 47 tag, for screen readers. By default, the one stored with `object`. */
    language?: string;
    /** Additional CSS class names */
    className?: string;
    /** Content drawn over a page (e.g., highlights), in a box the size of the page drawn `width` wide. */
    renderPageOverlay?: (pageNumber: number, width: number) => ReactNode;
    /** The annotations of the document, with the tools to change them. */
    annotations?: PdfAnnotations;
    /** A flex row of the host that gets the controls of the viewer, except in full screen. `null` until it is there. */
    headerContainer?: HTMLElement | null;
    /** Shows this page; every new object moves to its page again, even the page already shown. */
    goTo?: { page: number };
    /** Called when the PDF cannot be opened, for example when its signed URL has expired. */
    onLoadError?: (error: Error) => void;
}

/**
 * A standalone PDF viewer component that displays PDF thumbnails with navigation.
 * Fetches the PDF URL from the content object and displays it using PdfThumbnailSlider.
 * Does not depend on any magic-pdf context.
 */
export function SimplePdfViewer({
    object,
    url,
    source,
    language = getDocumentLanguage(object),
    className,
    renderPageOverlay,
    annotations,
    headerContainer,
    goTo,
    onLoadError,
}: SimplePdfViewerProps) {
    const { t } = useUITranslation();
    const [currentPage, setCurrentPage] = useState(1);
    const { pdfUrl, isLoading: pdfUrlLoading } = usePdfUrl(
        { url, source: source || object?.content?.source },
        onLoadError,
    );
    const [pageCount, setPageCount] = useState(0);

    useEffect(() => {
        if (goTo) setCurrentPage(goTo.page);
    }, [goTo]);

    // Get initial page count from metadata, but actual count will be updated when PDF loads
    useEffect(() => {
        // Try to get page count from metadata as initial estimate
        const metadata = object?.metadata as { pages?: number; page_count?: number } | undefined;
        const count = metadata?.pages || metadata?.page_count || 0;

        if (count > 0) {
            setPageCount(count);
        }
        // If no metadata, keep pageCount at 0 - it will be set when PDF loads
    }, [object?.metadata]);

    // Callback to update page count when PDF loads
    const handlePageCountChange = (count: number) => {
        setPageCount(count);
    };

    if (pdfUrlLoading) {
        return (
            <div className="flex items-center justify-center h-full">
                <Spinner size="lg" />
            </div>
        );
    }

    if (!pdfUrl) {
        return <div className="flex items-center justify-center h-full text-muted">{t('pdf.noPdfAvailable')}</div>;
    }

    return (
        <FullscreenPageSlider
            label={t('pdf.viewer')}
            pdfUrl={pdfUrl}
            pdfUrlLoading={pdfUrlLoading}
            pageCount={pageCount || undefined}
            currentPage={currentPage}
            onChange={setCurrentPage}
            onPageCountChange={handlePageCountChange}
            onLoadError={onLoadError}
            className={className}
            renderPageOverlay={renderPageOverlay}
            annotations={annotations}
            language={language}
            headerContainer={headerContainer}
        />
    );
}
