import type { ContentObject } from '@vertesia/common';
import { Button, Spinner, useFullscreenLayer } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { Maximize2, X } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getDocumentLanguage } from '../document-viewer/documentLanguage.js';
import { BrowserFileScope } from '../document-viewer/useBrowserFileUrl.js';
import type { PdfAnnotations } from './annotations/types.js';
import { PdfPageSlider } from './PdfPageSlider';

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
    const { client } = useUserSession();
    const [currentPage, setCurrentPage] = useState(1);
    const [pdfUrl, setPdfUrl] = useState<string>(url || '');
    const [pdfUrlLoading, setPdfUrlLoading] = useState(!url);
    const [pageCount, setPageCount] = useState(0);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const viewerRef = useRef<HTMLDivElement>(null);
    const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
    const layerProps = useFullscreenLayer(viewerRef, {
        label: t('pdf.viewer'),
        isOpen: isFullscreen,
        onClose: () => setIsFullscreen(false),
        returnFocusRef: fullscreenButtonRef,
    });
    // Read when a download fails, so a new callback does not download the PDF again.
    const latestOnLoadError = useRef(onLoadError);
    useLayoutEffect(() => {
        latestOnLoadError.current = onLoadError;
    });

    useEffect(() => {
        if (goTo) setCurrentPage(goTo.page);
    }, [goTo]);

    // Fetch the PDF URL - priority: url > source > object.content.source
    useEffect(() => {
        // If url prop is provided, use it directly (already signed)
        if (url && !client.files.isAuthenticatedDownloadUrl?.(url)) {
            setPdfUrl(url);
            setPdfUrlLoading(false);
            return;
        }

        // Determine the source to resolve
        const sourceToResolve = source || object?.content?.source;
        if (!sourceToResolve && !url) {
            setPdfUrlLoading(false);
            return;
        }

        setPdfUrlLoading(true);
        const download = url ? Promise.resolve({ url }) : client.files.getDownloadUrl(sourceToResolve ?? '');
        let active = true;
        // The downloaded file is released when another one replaces it, or when the viewer closes.
        const files = new BrowserFileScope(client.files);
        download
            .then((result) => files.resolve(result))
            .then((resolved) => {
                if (active) setPdfUrl(resolved);
            })
            .catch((err: unknown) => {
                console.error('Failed to get PDF URL:', err);
                if (active) latestOnLoadError.current?.(err instanceof Error ? err : new Error(String(err)));
            })
            .finally(() => {
                if (active) setPdfUrlLoading(false);
            });
        return () => {
            active = false;
            files.dispose();
        };
    }, [url, source, object?.content?.source, client]);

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

    // The same slider in both layouts: opening fullscreen keeps the loaded PDF instead of fetching it again.
    return (
        <div
            ref={viewerRef}
            {...layerProps}
            className={
                isFullscreen
                    ? 'fixed inset-0 bg-background z-50 flex flex-col overflow-hidden outline-none'
                    : 'relative h-full flex flex-col'
            }
        >
            {isFullscreen && (
                <div className="flex h-9 items-center justify-end shrink-0 bg-sidebar px-2 border-b border-sidebar-border">
                    <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => setIsFullscreen(false)}
                        title={t('pdf.closeFullscreen')}
                    >
                        <X className="size-4" />
                    </Button>
                </div>
            )}
            <PdfPageSlider
                pdfUrl={pdfUrl}
                pdfUrlLoading={pdfUrlLoading}
                pageCount={pageCount || 100}
                currentPage={currentPage}
                onChange={setCurrentPage}
                onPageCountChange={handlePageCountChange}
                onLoadError={onLoadError}
                // min-h-0 lets the slider shrink below its content in the fullscreen column
                className={isFullscreen ? 'flex-1 min-h-0' : className}
                compact={!isFullscreen}
                renderPageOverlay={renderPageOverlay}
                annotations={annotations}
                language={language}
                headerContainer={isFullscreen ? undefined : headerContainer}
                headerExtra={
                    isFullscreen ? undefined : (
                        <Button
                            ref={fullscreenButtonRef}
                            title={t('pdf.fullscreen')}
                            tooltipPlacement="bottom"
                            variant="unstyled"
                            className="p-1 rounded cursor-pointer transition-colors text-muted hover:text-foreground hover:bg-muted"
                            onClick={() => setIsFullscreen(true)}
                        >
                            <Maximize2 className="size-4" />
                        </Button>
                    )
                }
            />
        </div>
    );
}
