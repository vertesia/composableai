import type { PdfPageGeometry } from '@vertesia/common';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Loader2 } from 'lucide-react';
import {
    type ComponentProps,
    type CSSProperties,
    createContext,
    Suspense,
    useCallback,
    useContext,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { Document, Page } from './lazyReactPdf';
import { PdfTextLayerStyles } from './PdfTextLayerStyles';
import {
    createPageLayout,
    type PdfPageLayout,
    type PdfPageSize,
    type PdfViewRotation,
    readPageSize,
    readPageSizes,
    turnedAspectRatio,
} from './pageLayout';

// Every Document below sets `suspense={false}`, which its pages inherit, so that the `loading` and
// `onLoadError` props apply. With react-pdf's default Suspense, a page that loads for the first time
// suspends up to the boundary around its Document: the thumbnail list was replaced by a spinner each
// time a page scrolled into view, and its scroll position went back to the top.

// Loading spinner component
function LoadingSpinner({ className, size = 'md' }: { className?: string; size?: 'sm' | 'md' | 'lg' }) {
    const sizeClasses = {
        sm: 'w-4 h-4',
        md: 'w-6 h-6',
        lg: 'w-8 h-8',
    };
    return (
        <div className={`flex items-center justify-center ${className || ''}`}>
            <Loader2 className={`${sizeClasses[size]} animate-spin text-muted`} />
        </div>
    );
}

/**
 * A page whose tagged structure (headings, tables) takes its text from this copy of the page only. The ids that link the
 * two come from the file, so a second viewer of the same PDF would have the same ones.
 */
function IsolatedPage(props: ComponentProps<typeof Page>) {
    const page = useRef<HTMLDivElement>(null);
    const prefix = `${useId()}-`;
    // Either part may be drawn first, or again with another zoom.
    // The same function on each render: react-pdf draws the text again for another one, and a selection in it is lost.
    const isolateIds = useCallback(() => {
        for (const [selector, attribute] of [
            ['.markedContent[id]', 'id'],
            ['.structTree [aria-owns]', 'aria-owns'],
        ]) {
            for (const element of page.current?.querySelectorAll(selector) ?? []) {
                const id = element.getAttribute(attribute) ?? '';
                if (!id.startsWith(prefix)) element.setAttribute(attribute, prefix + id);
            }
        }
    }, [prefix]);
    return (
        <Page {...props} inputRef={page} onGetStructTreeSuccess={isolateIds} onRenderTextLayerSuccess={isolateIds} />
    );
}

interface PdfPageRendererProps {
    pdfUrl: string;
    pageNumber: number;
    width?: number;
    className?: string;
    /** Lays the text of the page over its image, for screen readers and to select it. On by default. */
    renderTextLayer?: boolean;
    renderAnnotationLayer?: boolean;
    onLoadSuccess?: (numPages: number) => void;
    onError?: (error: Error) => void;
}

export function PdfPageRenderer({
    pdfUrl,
    pageNumber,
    width,
    className,
    renderTextLayer = true,
    renderAnnotationLayer = false,
    onLoadSuccess,
    onError,
}: PdfPageRendererProps) {
    const { t } = useUITranslation();
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);

    const handleLoadSuccess = ({ numPages }: { numPages: number }) => {
        setLoading(false);
        onLoadSuccess?.(numPages);
    };

    const handleError = (err: Error) => {
        setLoading(false);
        setError(err);
        onError?.(err);
    };

    if (error) {
        return (
            <div className={`flex items-center justify-center text-destructive text-sm ${className || ''}`}>
                {t('pdf.failedToLoad')}
            </div>
        );
    }

    return (
        <div className={className}>
            {loading && <LoadingSpinner className="py-4" size="md" />}
            <Suspense fallback={null}>
                <PdfTextLayerStyles />
                <Document
                    file={pdfUrl}
                    onLoadSuccess={handleLoadSuccess}
                    onLoadError={handleError}
                    loading={null}
                    suspense={false}
                >
                    <IsolatedPage
                        pageNumber={pageNumber}
                        width={width}
                        renderTextLayer={renderTextLayer}
                        renderAnnotationLayer={renderAnnotationLayer}
                        loading={<LoadingSpinner className="py-4" size="sm" />}
                    />
                </Document>
            </Suspense>
        </div>
    );
}

// Page dimensions from PDF
interface PageDimensions {
    width: number;
    height: number;
    aspectRatio: number;
}

// PDF document proxy type
interface PDFDocumentProxy {
    numPages: number;
    getPage: (pageNum: number) => Promise<{
        rotate: number;
        view: number[];
        userUnit: number;
        getViewport: (options: { scale: number }) => { width: number; height: number };
    }>;
}

// Context for sharing PDF state
interface SharedPdfContextValue {
    pdfUrl: string;
    numPages: number;
    loading: boolean;
    error: Error | null;
    pageDimensions: PageDimensions | null;
}

const SharedPdfContext = createContext<SharedPdfContextValue | null>(null);

interface SharedPdfProviderProps {
    pdfUrl: string;
    urlLoading?: boolean;
    children: (renderPage: (pageNumber: number, width?: number) => React.ReactNode) => React.ReactNode;
    onLoadSuccess?: (numPages: number) => void;
}

/**
 * Provider that loads a PDF once using a single Document component.
 * Children receive a renderPage function to render pages inside the Document.
 */
export function SharedPdfProvider({ pdfUrl, urlLoading = false, children, onLoadSuccess }: SharedPdfProviderProps) {
    const { t } = useUITranslation();
    const [numPages, setNumPages] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);
    const [pageDimensions, setPageDimensions] = useState<PageDimensions | null>(null);

    const handleLoadSuccess = async (pdf: PDFDocumentProxy) => {
        setNumPages(pdf.numPages);
        onLoadSuccess?.(pdf.numPages);

        try {
            const page = await pdf.getPage(1);
            const viewport = page.getViewport({ scale: 1 });
            setPageDimensions({
                width: viewport.width,
                height: viewport.height,
                aspectRatio: viewport.width / viewport.height,
            });
        } catch (err) {
            console.error('Failed to get page dimensions:', err);
        }

        setLoading(false);
    };

    const handleError = (err: Error) => {
        setLoading(false);
        setError(err);
    };

    const isLoading = urlLoading || (pdfUrl ? loading : true);

    const value: SharedPdfContextValue = {
        pdfUrl,
        numPages,
        loading: isLoading,
        error,
        pageDimensions,
    };

    // Render function that children use to render pages
    const renderPage = (pageNumber: number, width?: number) => (
        <IsolatedPage
            key={pageNumber}
            pageNumber={pageNumber}
            width={width}
            renderTextLayer
            renderAnnotationLayer={false}
            loading={<LoadingSpinner className="py-4" size="sm" />}
        />
    );

    if (error) {
        return (
            <div className="flex items-center justify-center text-destructive text-sm py-4">
                {t('pdf.failedToLoad')}
            </div>
        );
    }

    return (
        <SharedPdfContext.Provider value={value}>
            {pdfUrl ? (
                <Suspense fallback={<LoadingSpinner className="py-4" size="md" />}>
                    <PdfTextLayerStyles />
                    <Document
                        file={pdfUrl}
                        onLoadSuccess={handleLoadSuccess}
                        onLoadError={handleError}
                        loading={<LoadingSpinner className="py-4" size="md" />}
                        suspense={false}
                    >
                        {children(renderPage)}
                    </Document>
                </Suspense>
            ) : (
                <LoadingSpinner className="py-4" size="md" />
            )}
        </SharedPdfContext.Provider>
    );
}

export function useSharedPdf() {
    return useContext(SharedPdfContext);
}

// A4 portrait aspect ratio
const A4_ASPECT_RATIO = 210 / 297;

interface SimplePdfPageProps {
    pageNumber: number;
    width?: number;
    className?: string;
}

/**
 * Simple wrapper for a PDF page that adds styling.
 * Must be used inside SharedPdfProvider's children render function.
 */
export function SimplePdfPage({ pageNumber, width, className }: SimplePdfPageProps) {
    const context = useSharedPdf();
    const aspectRatio = context?.pageDimensions?.aspectRatio ?? A4_ASPECT_RATIO;
    const placeholderHeight = width ? Math.round(width / aspectRatio) : 200;

    if (context?.loading) {
        return (
            <div
                className={`flex items-center justify-center bg-muted ${className || ''}`}
                style={{ height: placeholderHeight, width: width || '100%' }}
            >
                <LoadingSpinner size="md" />
            </div>
        );
    }

    return (
        <div className={className}>
            <IsolatedPage
                pageNumber={pageNumber}
                width={width}
                renderTextLayer
                renderAnnotationLayer={false}
                loading={<LoadingSpinner className="py-4" size="sm" />}
            />
        </div>
    );
}

interface PdfThumbnailListProps {
    pdfUrl: string;
    urlLoading?: boolean;
    pageCount: number;
    currentPage: number;
    thumbnailWidth?: number;
    onPageSelect: (pageNumber: number) => void;
    renderThumbnail: (props: {
        pageNumber: number;
        isSelected: boolean;
        pageElement: React.ReactNode;
        /** Height the page is drawn at, in CSS pixels. */
        pageHeight: number;
        /** Where the page is in its own space, before the user turns it. Absent until the page has been read. */
        geometry?: PdfPageGeometry;
        onSelect: () => void;
    }) => React.ReactNode;
    /** Turns the pages clockwise, on top of the rotation each one has in the file. */
    rotation?: PdfViewRotation;
    /**
     * Callback when the place of the pages changes: once the PDF has loaded, then with the width or the rotation. It runs
     * in a layout effect, when the pages already have their new height and nothing is painted yet.
     */
    onLayoutChange?: (layout: PdfPageLayout) => void;
    /** Optional ref to the scroll container. If not provided, will search for scrollable ancestor. */
    scrollContainerRef?: React.RefObject<HTMLElement | null>;
    /** Callback when the aspect ratio of the first page is determined from the PDF. Useful for synchronizing placeholder sizing. */
    onAspectRatioChange?: (aspectRatio: number) => void;
    /** Callback when the item height of the first page is calculated. Pages can differ: see `onLayoutChange`. */
    onItemHeightChange?: (itemHeight: number) => void;
    /** Custom function to calculate item height. Receives placeholder height and should return total item height. */
    calculateItemHeight?: (placeholderHeight: number) => number;
    /** Callback when actual page count is determined from the PDF. Useful when initial count is estimated. */
    onPageCountChange?: (pageCount: number) => void;
    /** Called when the PDF cannot be opened */
    onLoadError?: (error: Error) => void;
}

/**
 * Virtualized PDF thumbnail that only renders the Page when visible.
 * Uses IntersectionObserver for efficient visibility detection.
 */
function VirtualizedThumbnail({
    pageNumber,
    width,
    isSelected,
    onSelect,
    renderThumbnail,
    aspectRatio = A4_ASPECT_RATIO,
    rotate,
    geometry,
    canDraw,
    rootMargin = '200px 0px',
}: {
    pageNumber: number;
    width?: number;
    isSelected: boolean;
    onSelect: () => void;
    renderThumbnail: PdfThumbnailListProps['renderThumbnail'];
    aspectRatio?: number;
    rotate?: number;
    geometry?: PdfPageGeometry;
    /** False until it is known how to draw the page. */
    canDraw: boolean;
    rootMargin?: string;
}) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [hasBeenVisible, setHasBeenVisible] = useState(false);

    // Set up intersection observer
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const observer = new IntersectionObserver(
            (entries) => {
                const entry = entries[0];
                if (entry?.isIntersecting) {
                    setHasBeenVisible(true);
                }
            },
            { rootMargin, threshold: 0 },
        );

        observer.observe(container);
        return () => observer.disconnect();
    }, [rootMargin]);

    const placeholderHeight = width ? Math.round(width / aspectRatio) : 200;

    // Only render the actual Page component if visible or has been visible
    // Once rendered, keep it rendered to preserve the canvas
    const shouldRenderPage = hasBeenVisible && canDraw;

    const page = shouldRenderPage && (
        <IsolatedPage
            pageNumber={pageNumber}
            width={width}
            rotate={rotate}
            renderTextLayer
            renderAnnotationLayer={false}
            loading={
                <div className="flex items-center justify-center bg-muted" style={{ height: placeholderHeight }}>
                    <LoadingSpinner size="sm" />
                </div>
            }
        />
    );
    const userUnit = geometry?.user_unit ?? 1;
    const pageElement = page ? (
        userUnit === 1 ? (
            page
        ) : (
            // react-pdf leaves the unit of the page out of the size of its text, which then is not over the image.
            <div
                className="[&_.textLayer]:[--total-scale-factor:calc(var(--scale-factor)*var(--user-unit)*var(--pdf-page-unit))]"
                style={{ '--pdf-page-unit': userUnit } as CSSProperties}
            >
                {page}
            </div>
        )
    ) : (
        <div
            className="flex items-center justify-center bg-muted"
            style={{ height: placeholderHeight, width: width || '100%' }}
        >
            <span className="text-muted text-xs">{pageNumber}</span>
        </div>
    );

    return (
        <div ref={containerRef}>
            {renderThumbnail({
                pageNumber,
                isSelected,
                pageElement,
                pageHeight: placeholderHeight,
                geometry,
                onSelect,
            })}
        </div>
    );
}

/**
 * Renders a list of PDF page thumbnails using a single Document.
 * Uses windowed virtualization for better performance with large PDFs.
 * Only renders components for pages within a window around the current scroll position.
 */
// Helper to find the scrollable ancestor element
function findScrollableAncestor(element: HTMLElement | null): HTMLElement | null {
    if (!element) return null;

    let current = element.parentElement;
    while (current) {
        const style = window.getComputedStyle(current);
        const overflowY = style.overflowY;
        if (overflowY === 'auto' || overflowY === 'scroll') {
            return current;
        }
        current = current.parentElement;
    }
    return null;
}

export function PdfThumbnailList({
    pdfUrl,
    urlLoading = false,
    pageCount,
    currentPage,
    thumbnailWidth,
    onPageSelect,
    renderThumbnail,
    scrollContainerRef,
    onAspectRatioChange,
    onItemHeightChange,
    calculateItemHeight,
    onPageCountChange,
    onLoadError,
    rotation = 0,
    onLayoutChange,
}: PdfThumbnailListProps) {
    const { t } = useUITranslation();
    // The failure of one URL: a new URL for the same viewer, such as a signed URL resolved again, is tried.
    const [failure, setFailure] = useState<{ url: string; error: Error } | null>(null);
    const error = failure?.url === pdfUrl ? failure.error : null;
    const [visibleRange, setVisibleRange] = useState({ start: 0, end: Math.min(15, pageCount) });
    // None until the PDF has loaded. Then the pages read so far: the others take the size of the first one.
    const [sizes, setSizes] = useState<PdfPageSize[] | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const loadedPdf = useRef<PDFDocumentProxy>(undefined);

    const handleError = useCallback(
        (err: Error) => {
            setFailure({ url: pdfUrl, error: err });
            onLoadError?.(err);
        },
        [onLoadError, pdfUrl],
    );

    // Get actual page dimensions and count from PDF on load
    const handleLoadSuccess = useCallback(
        async (pdf: PDFDocumentProxy) => {
            loadedPdf.current = pdf;
            // Report actual page count from PDF
            onPageCountChange?.(pdf.numPages);

            let first: PdfPageSize;
            try {
                first = await readPageSize(pdf, 1);
            } catch (err) {
                console.error('Failed to get page dimensions:', err);
                // Fall back to A4 if we can't get dimensions
                first = { aspectRatio: A4_ASPECT_RATIO, rotation: 0 };
            }
            if (loadedPdf.current !== pdf) return;
            setSizes([first]);
            onAspectRatioChange?.(first.aspectRatio);

            await readPageSizes(pdf, first, (read) => {
                if (loadedPdf.current === pdf) setSizes(read);
            });
        },
        [onAspectRatioChange, onPageCountChange],
    );

    const sizeOf = useCallback(
        (pageNumber: number): PdfPageSize =>
            sizes?.[pageNumber - 1] ?? sizes?.[0] ?? { aspectRatio: A4_ASPECT_RATIO, rotation: 0 },
        [sizes],
    );

    const layout = useMemo(() => {
        // Most pages have the same height, and a calculator may read the styles of the document: once for each height.
        const itemHeights = new Map<number, number>();
        const heights = Array.from({ length: pageCount }, (_, index) => {
            const ratio = turnedAspectRatio(sizeOf(index + 1), rotation);
            const placeholderHeight = thumbnailWidth ? Math.round(thumbnailWidth / ratio) : 200;
            const known = itemHeights.get(placeholderHeight);
            if (known !== undefined) return known;
            // Use the custom calculator if provided, otherwise the default formula:
            // padding (p-2 = 8px top + 8px bottom) + page number text (~24px) + gap
            const height = calculateItemHeight?.(placeholderHeight) ?? placeholderHeight + 16 + 24 + 8;
            itemHeights.set(placeholderHeight, height);
            return height;
        });
        return createPageLayout(heights);
    }, [pageCount, sizeOf, rotation, thumbnailWidth, calculateItemHeight]);

    // Notify the parent of the layout, for scroll calculations
    const hasSizes = sizes !== null;
    const firstItemHeight = layout.pageHeight(1);
    useEffect(() => {
        if (hasSizes && firstItemHeight > 0) onItemHeightChange?.(firstItemHeight);
    }, [hasSizes, firstItemHeight, onItemHeightChange]);
    // Before the effect below reads which pages are in view: the parent may scroll to keep the same ones there.
    useLayoutEffect(() => {
        if (hasSizes) onLayoutChange?.(layout);
    }, [hasSizes, layout, onLayoutChange]);

    // Window size: how many pages to render above and below visible area
    const WINDOW_BUFFER = 5;

    // Track scroll position to update visible range
    useEffect(() => {
        // Find the scroll container - either from prop or by searching ancestors
        const container = scrollContainerRef?.current || findScrollableAncestor(containerRef.current);
        if (!container) return;

        const updateVisibleRange = () => {
            const scrollTop = container.scrollTop;
            const viewportHeight = container.clientHeight;

            // Calculate which pages are visible
            const firstVisible = Math.floor(layout.pageAt(scrollTop)) - 1;
            const lastVisible = Math.floor(layout.pageAt(scrollTop + viewportHeight));

            // Add buffer around visible range
            const start = Math.max(0, firstVisible - WINDOW_BUFFER);
            const end = Math.min(pageCount, lastVisible + WINDOW_BUFFER);

            setVisibleRange((prev) => {
                if (prev.start !== start || prev.end !== end) {
                    return { start, end };
                }
                return prev;
            });
        };

        // Initial calculation
        updateVisibleRange();

        // Listen to scroll events
        container.addEventListener('scroll', updateVisibleRange, { passive: true });
        return () => container.removeEventListener('scroll', updateVisibleRange);
    }, [layout, pageCount, scrollContainerRef]);

    if (error) {
        return (
            <div className="flex items-center justify-center text-destructive text-sm py-4">
                {t('pdf.failedToLoad')}
            </div>
        );
    }

    if (urlLoading || !pdfUrl) {
        return <LoadingSpinner className="py-4" size="md" />;
    }

    // Calculate spacer heights for virtual scrolling
    const topSpacerHeight = layout.topOf(visibleRange.start + 1);
    const bottomSpacerHeight = layout.height - layout.topOf(visibleRange.end + 1);

    return (
        <div ref={containerRef} data-reading-pages={(sizes?.length ?? 0) < pageCount || undefined}>
            <Suspense fallback={<LoadingSpinner className="py-4" size="md" />}>
                <PdfTextLayerStyles />
                <Document
                    file={pdfUrl}
                    onLoadSuccess={handleLoadSuccess}
                    onLoadError={handleError}
                    loading={<LoadingSpinner className="py-4" size="md" />}
                    suspense={false}
                >
                    {hasSizes ? (
                        <>
                            {/* Top spacer for pages above visible window */}
                            {topSpacerHeight > 0 && <div style={{ height: topSpacerHeight }} />}

                            {/* Only render pages within the visible window */}
                            {Array.from({ length: visibleRange.end - visibleRange.start }, (_, index) => {
                                const pageNumber = visibleRange.start + index + 1;
                                const size = sizeOf(pageNumber);
                                return (
                                    <div
                                        key={pageNumber}
                                        data-page-index={pageNumber - 1}
                                        style={{ height: layout.pageHeight(pageNumber), overflow: 'hidden' }}
                                    >
                                        <VirtualizedThumbnail
                                            pageNumber={pageNumber}
                                            width={thumbnailWidth}
                                            isSelected={pageNumber === currentPage}
                                            onSelect={() => onPageSelect(pageNumber)}
                                            renderThumbnail={renderThumbnail}
                                            aspectRatio={turnedAspectRatio(size, rotation)}
                                            // Its own rotation applies without one, also while its size is not read yet.
                                            rotate={rotation === 0 ? undefined : (size.rotation + rotation) % 360}
                                            geometry={sizes?.[pageNumber - 1]?.geometry}
                                            canDraw={rotation === 0 || sizes?.[pageNumber - 1] !== undefined}
                                        />
                                    </div>
                                );
                            })}

                            {/* Bottom spacer for pages below visible window */}
                            {bottomSpacerHeight > 0 && <div style={{ height: bottomSpacerHeight }} />}
                        </>
                    ) : (
                        <LoadingSpinner className="py-4" size="md" />
                    )}
                </Document>
            </Suspense>
        </div>
    );
}

interface PdfDocumentRendererProps {
    pdfUrl: string;
    pageNumber: number;
    width?: number;
    height?: number;
    className?: string;
    /** Lays the text of the page over its image, for screen readers and to select it. On by default. */
    renderTextLayer?: boolean;
    renderAnnotationLayer?: boolean;
    onPageChange?: (pageNumber: number, totalPages: number) => void;
}

export function PdfDocumentRenderer({
    pdfUrl,
    pageNumber,
    width,
    height,
    className,
    renderTextLayer = true,
    renderAnnotationLayer = false,
    onPageChange,
}: PdfDocumentRendererProps) {
    const { t } = useUITranslation();
    const [numPages, setNumPages] = useState<number>(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);

    useEffect(() => {
        if (numPages > 0) {
            onPageChange?.(pageNumber, numPages);
        }
    }, [pageNumber, numPages, onPageChange]);

    const handleLoadSuccess = ({ numPages: pages }: { numPages: number }) => {
        setNumPages(pages);
        setLoading(false);
    };

    const handleError = (err: Error) => {
        setLoading(false);
        setError(err);
    };

    if (error) {
        return (
            <div className={`flex items-center justify-center text-destructive ${className || ''}`}>
                <span>{t('pdf.failedToLoadReason', { reason: error.message })}</span>
            </div>
        );
    }

    return (
        <div className={className}>
            {loading && <LoadingSpinner className="py-8" size="lg" />}
            <Suspense fallback={null}>
                <PdfTextLayerStyles />
                <Document
                    file={pdfUrl}
                    onLoadSuccess={handleLoadSuccess}
                    onLoadError={handleError}
                    loading={null}
                    suspense={false}
                >
                    <IsolatedPage
                        pageNumber={Math.min(pageNumber, numPages || 1)}
                        width={width}
                        height={height}
                        renderTextLayer={renderTextLayer}
                        renderAnnotationLayer={renderAnnotationLayer}
                        loading={<LoadingSpinner className="py-8" size="md" />}
                    />
                </Document>
            </Suspense>
        </div>
    );
}
