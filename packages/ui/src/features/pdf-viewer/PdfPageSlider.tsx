import { Button, Center } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import clsx from 'clsx';
import { ChevronsDown, ChevronsUp, Maximize, Minus, Plus } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { PdfThumbnailList } from './PdfPageRenderer';

// A4 portrait aspect ratio - used as fallback
const A4_ASPECT_RATIO = 210 / 297;

// Zoom levels as percentages (100 = fit to width)
const ZOOM_LEVELS = [50, 75, 100, 125, 150, 200, 300];
const DEFAULT_ZOOM = 100;

// How far the pointer may move in a click, in pixels: further, it selects text (chosen)
const MAX_CLICK_DISTANCE = 4;

interface PdfPageSliderProps {
    /** URL to the PDF file */
    pdfUrl: string;
    /** Whether the PDF URL is still loading */
    pdfUrlLoading?: boolean;
    /** Total number of pages in the PDF (initial estimate, will be updated when PDF loads) */
    pageCount: number;
    /** Currently selected page number (1-indexed) */
    currentPage: number;
    /** Callback when page selection changes */
    onChange: (pageNumber: number) => void;
    /** Callback when actual page count is determined from the PDF */
    onPageCountChange?: (pageCount: number) => void;
    /** Called when the PDF cannot be opened */
    onLoadError?: (error: Error) => void;
    /** Additional CSS class names */
    className?: string;
    /** Compact mode reduces padding and navigation bar heights */
    compact?: boolean;
    /** Extra content to render in the header (e.g., fullscreen button) */
    headerExtra?: ReactNode;
    /** Content drawn over a page (e.g., highlights), positioned in a box the size of the page drawn `width` wide. */
    renderPageOverlay?: (pageNumber: number, width: number) => ReactNode;
    /** The language of the document, as a BCP 47 tag, for screen readers. */
    language?: string;
}

/**
 * Standalone PDF thumbnail slider component.
 * Displays a vertical list of PDF page thumbnails with navigation controls.
 * Does not depend on any context - all data is passed via props.
 */
export function PdfPageSlider({
    pdfUrl,
    pdfUrlLoading = false,
    pageCount,
    currentPage,
    onChange,
    onPageCountChange,
    onLoadError,
    className,
    compact = false,
    headerExtra,
    renderPageOverlay,
    language,
}: PdfPageSliderProps) {
    const { t } = useUITranslation();
    const ref = useRef<HTMLDivElement>(null);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const [baseWidth, setBaseWidth] = useState<number | undefined>(undefined);
    const [zoom, setZoom] = useState<number>(DEFAULT_ZOOM);
    const [aspectRatio, setAspectRatio] = useState<number>(A4_ASPECT_RATIO);
    // Track the actual item height from PdfThumbnailList for accurate scroll calculations
    const [itemHeight, setItemHeight] = useState<number | null>(null);
    // The laid-out item height, read by the resize handler: none until the PDF has loaded and the pages are placed.
    const itemHeightRef = useRef(itemHeight);
    itemHeightRef.current = itemHeight;

    // Track the previous item height to preserve scroll position during resize
    const prevItemHeightRef = useRef<number | null>(null);

    // Calculate thumbnail width based on zoom level
    const thumbnailWidth = baseWidth ? Math.round((baseWidth * zoom) / 100) : undefined;

    const zoomIn = useCallback(() => {
        let currentIndex = ZOOM_LEVELS.findIndex((level) => level >= zoom);
        if (currentIndex === -1) {
            currentIndex = ZOOM_LEVELS.length - 1;
        }
        const nextIndex = Math.min(currentIndex + 1, ZOOM_LEVELS.length - 1);
        setZoom(ZOOM_LEVELS[nextIndex]);
    }, [zoom]);

    const zoomOut = useCallback(() => {
        let currentIndex = ZOOM_LEVELS.findIndex((level) => level >= zoom);
        if (currentIndex === -1) {
            currentIndex = ZOOM_LEVELS.length - 1;
        }
        const prevIndex = Math.max(currentIndex - 1, 0);
        setZoom(ZOOM_LEVELS[prevIndex]);
    }, [zoom]);

    const fitToView = useCallback(() => {
        setZoom(DEFAULT_ZOOM);
    }, []);

    // Calculate item height based on placeholder height - this must match the renderThumbnail layout
    // padding (p-1=8 or p-2=16) + text height (~16-20 for compact, ~24 for normal) + gap (gap-1=4 or gap-2=8)
    const calculateItemHeight = useCallback(
        (placeholderHeight: number) => {
            const extraHeight = compact ? 8 + 16 + 4 : 16 + 24 + 8;
            // The layout is in `rem`: it grows with the text size of the browser.
            const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
            return placeholderHeight + Math.ceil((extraHeight * rem) / 16);
        },
        [compact],
    );

    // Legacy function for resize preservation - kept for backwards compatibility
    const getItemHeight = useCallback(
        (width: number | undefined, ratio: number) => {
            const placeholderHeight = width ? Math.round(width / ratio) : 200;
            return calculateItemHeight(placeholderHeight);
        },
        [calculateItemHeight],
    );

    // Track whether we're programmatically scrolling to avoid feedback loops
    const isProgrammaticScrollRef = useRef(false);

    // Track the page to show once itemHeight has updated after a zoom or resize (1-indexed, may be fractional), and
    // how far below the top of the view that point goes (0: at the top)
    const pendingZoomScrollRef = useRef<{ targetPage: number; offset?: number } | null>(null);

    // Single ResizeObserver at parent level to measure thumbnail width
    // Debounced to avoid excessive re-renders during resize
    useEffect(() => {
        const container = scrollContainerRef.current;
        if (!container) return;

        let debounceTimer: ReturnType<typeof setTimeout> | null = null;

        const getAvailableWidth = () => {
            // Container width minus padding (px-2 = 8px each side) minus thumbnail padding (p-2 = 8px each side) minus border (2px each side)
            return container.clientWidth - 16 - 16 - 4;
        };

        const updateWidth = () => {
            const newWidth = getAvailableWidth();
            if (newWidth <= 0) return;

            // Keep the point in the middle of the view in the middle: scroll only once the pages have their new height,
            // as zoom does. Scrolling right away would land on the old layout, before React commits the new heights.
            const oldItemHeight = prevItemHeightRef.current;
            const newItemHeight = getItemHeight(newWidth, aspectRatio);
            // Before the pages are laid out there is no position to keep, and the first scroll goes to the current page.
            if (itemHeightRef.current && oldItemHeight && oldItemHeight > 0 && newItemHeight !== oldItemHeight) {
                const offset = container.clientHeight / 2;
                pendingZoomScrollRef.current = {
                    targetPage: (container.scrollTop + offset) / oldItemHeight + 1,
                    offset,
                };
                isProgrammaticScrollRef.current = true;
            }
            setBaseWidth(newWidth);
            prevItemHeightRef.current = newItemHeight;
        };

        // Initial width update
        const initialWidth = getAvailableWidth();
        if (initialWidth > 0) {
            setBaseWidth(initialWidth);
            prevItemHeightRef.current = getItemHeight(initialWidth, aspectRatio);
        }

        const handleResize = () => {
            // Debounce width updates to avoid re-rendering PDFs during resize
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(updateWidth, 150);
        };

        const resizeObserver = new ResizeObserver(handleResize);
        resizeObserver.observe(container);

        return () => {
            if (debounceTimer) clearTimeout(debounceTimer);
            resizeObserver.disconnect();
        };
    }, [aspectRatio, getItemHeight]);

    // When zoom changes, mark that we need to scroll after itemHeight updates
    const prevZoomRef = useRef(zoom);
    useEffect(() => {
        if (prevZoomRef.current !== zoom) {
            prevZoomRef.current = zoom;
            // Mark that we need to scroll to current page after itemHeight updates
            pendingZoomScrollRef.current = { targetPage: currentPage };
            isProgrammaticScrollRef.current = true;
        }
    }, [zoom, currentPage]);

    // Entering or leaving compact mode (fullscreen) changes the item height twice: once for the new padding, then once
    // for the new width. Keep the current page at the top through every step, until the user scrolls or navigates.
    const pinnedPageRef = useRef<number | null>(null);
    const prevCompactRef = useRef(compact);
    useEffect(() => {
        if (prevCompactRef.current !== compact) {
            prevCompactRef.current = compact;
            pinnedPageRef.current = currentPage;
            isProgrammaticScrollRef.current = true;
        }
    }, [compact, currentPage]);

    // The scroll that waits for the pages to have their new height. A page that the user asks for meanwhile cancels it.
    const scrollFrameRef = useRef(0);
    const scrollInNextFrame = useCallback((container: HTMLElement, top: number) => {
        cancelAnimationFrame(scrollFrameRef.current);
        scrollFrameRef.current = requestAnimationFrame(() => {
            container.scrollTo({ top, behavior: 'instant' });
            // Reset after scroll completes
            requestAnimationFrame(() => {
                isProgrammaticScrollRef.current = false;
            });
        });
    }, []);

    // When itemHeight changes (after zoom, resize or a compact change), perform the pending scroll
    useEffect(() => {
        const container = scrollContainerRef.current;
        const pinnedPage = pinnedPageRef.current;
        if (pinnedPage !== null && container && itemHeight) {
            pendingZoomScrollRef.current = null;
            isProgrammaticScrollRef.current = true;
            scrollInNextFrame(container, (pinnedPage - 1) * itemHeight);
            return;
        }

        const pendingScroll = pendingZoomScrollRef.current;
        if (pendingScroll && container && itemHeight) {
            pendingZoomScrollRef.current = null;

            // Calculate scroll position using the NEW itemHeight
            const targetScrollTop = Math.max(
                0,
                (pendingScroll.targetPage - 1) * itemHeight - (pendingScroll.offset ?? 0),
            );

            scrollInNextFrame(container, targetScrollTop);
        }
    }, [itemHeight, scrollInNextFrame]);

    const pressedAt = useRef({ x: 0, y: 0 });

    // Track if we've done the initial scroll on mount
    const hasInitialScrolledRef = useRef(false);

    // Initial scroll to current page when component mounts and itemHeight becomes available
    useEffect(() => {
        const container = scrollContainerRef.current;
        if (!container || !itemHeight || hasInitialScrolledRef.current) return;

        // Only do initial scroll if not on page 1
        if (currentPage > 1) {
            hasInitialScrolledRef.current = true;
            isProgrammaticScrollRef.current = true;

            const targetScrollTop = (currentPage - 1) * itemHeight;
            container.scrollTo({ top: targetScrollTop, behavior: 'instant' });

            requestAnimationFrame(() => {
                isProgrammaticScrollRef.current = false;
            });
        } else {
            hasInitialScrolledRef.current = true;
        }
    }, [itemHeight, currentPage]);

    // Jump to current page when it changes (user navigation)
    // Use a ref to track the previous page to avoid scrolling on resize
    const prevPageRef = useRef(currentPage);
    useEffect(() => {
        const container = scrollContainerRef.current;
        if (!container || !itemHeight) return;

        // Only scroll if the page actually changed (user navigation)
        if (prevPageRef.current !== currentPage) {
            prevPageRef.current = currentPage;
            pinnedPageRef.current = null;

            // Mark as programmatic scroll to avoid triggering onChange
            isProgrammaticScrollRef.current = true;
            cancelAnimationFrame(scrollFrameRef.current);

            // Calculate scroll position directly using itemHeight
            // This is more reliable than DOM queries since virtualization uses spacers
            const targetScrollTop = (currentPage - 1) * itemHeight;
            container.scrollTo({ top: targetScrollTop, behavior: 'instant' });

            // Reset after a short delay to allow scroll event to fire
            requestAnimationFrame(() => {
                isProgrammaticScrollRef.current = false;
            });
        }
    }, [currentPage, itemHeight]);

    // Update current page based on scroll position
    useEffect(() => {
        const container = scrollContainerRef.current;
        if (!container || !itemHeight) return;

        let scrollDebounceTimer: ReturnType<typeof setTimeout> | null = null;

        const handleScroll = () => {
            // Skip if this is a programmatic scroll
            if (isProgrammaticScrollRef.current) return;
            pinnedPageRef.current = null;

            // Debounce scroll updates
            if (scrollDebounceTimer) clearTimeout(scrollDebounceTimer);
            scrollDebounceTimer = setTimeout(() => {
                // Calculate current page from scroll position using itemHeight
                // This is more reliable than DOM queries since virtualization uses spacers
                const scrollTop = container.scrollTop;
                const calculatedPage = Math.round(scrollTop / itemHeight) + 1;

                // Clamp to valid range and update if different
                const clampedPage = Math.max(1, Math.min(calculatedPage, pageCount));
                if (clampedPage !== currentPage) {
                    prevPageRef.current = clampedPage;
                    // Rendered right away: were the next page reported first, the effect above would take the late
                    // render of this one for a choice of the user, and move the view back to it.
                    flushSync(() => onChange(clampedPage));
                }
            }, 50);
        };

        container.addEventListener('scroll', handleScroll, { passive: true });

        return () => {
            if (scrollDebounceTimer) clearTimeout(scrollDebounceTimer);
            container.removeEventListener('scroll', handleScroll);
        };
    }, [itemHeight, pageCount, currentPage, onChange]);

    const goPrev = () => {
        if (currentPage > 1) {
            onChange(currentPage - 1);
        }
    };
    const goNext = () => {
        if (currentPage < pageCount) {
            onChange(currentPage + 1);
        }
    };

    return (
        <div ref={ref} className={clsx('flex flex-col items-stretch', compact ? 'gap-y-1' : 'gap-y-2', className)}>
            <div className={clsx('relative flex items-center justify-center px-2', compact ? 'h-7' : 'h-9')}>
                <Button variant="ghost" size="xs" onClick={goPrev} title={t('pdf.previousPage')}>
                    <ChevronsUp className="size-4" />
                </Button>
                <div className="absolute inset-s-2 flex items-center gap-x-1">
                    <ZoomControls
                        zoom={zoom}
                        onZoomIn={zoomIn}
                        onZoomOut={zoomOut}
                        onFitToView={fitToView}
                        canZoomIn={zoom < ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
                        canZoomOut={zoom > ZOOM_LEVELS[0]}
                    />
                    {headerExtra && (
                        <>
                            <div className="w-px h-4 bg-border mx-1" />
                            {headerExtra}
                        </>
                    )}
                </div>
                <div className="absolute inset-e-2">
                    <PageNavigator currentPage={currentPage} totalPages={pageCount} onChange={onChange} />
                </div>
            </div>
            <div
                ref={scrollContainerRef}
                className={clsx('flex flex-col items-center flex-1 overflow-y-auto px-2', compact ? 'gap-1' : 'gap-2')}
            >
                <PdfThumbnailList
                    pdfUrl={pdfUrl}
                    urlLoading={pdfUrlLoading}
                    pageCount={pageCount}
                    currentPage={currentPage}
                    thumbnailWidth={thumbnailWidth}
                    onPageSelect={onChange}
                    onPageCountChange={onPageCountChange}
                    onLoadError={onLoadError}
                    scrollContainerRef={scrollContainerRef}
                    onAspectRatioChange={setAspectRatio}
                    onItemHeightChange={setItemHeight}
                    calculateItemHeight={calculateItemHeight}
                    renderThumbnail={({ pageNumber, isSelected, pageElement, onSelect }) => (
                        // biome-ignore lint/a11y/useSemanticElements: a page is a group of content, not of form fields
                        <div
                            key={pageNumber}
                            role="group"
                            tabIndex={-1}
                            aria-label={t('pdf.pageNumber', { pageNumber })}
                            className={clsx(
                                'hover:bg-muted rounded-md w-full outline-none',
                                'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                                compact ? 'p-1' : 'p-2',
                            )}
                        >
                            {/* Above the page: the keyboard reaches it where the page starts, whatever the height of the page */}
                            <Center
                                className={clsx(
                                    'text-muted font-semibold',
                                    compact ? 'text-xs pb-0.5' : 'text-sm pb-1',
                                )}
                            >
                                <Button
                                    variant="unstyled"
                                    size="none"
                                    aria-current={isSelected ? 'page' : undefined}
                                    aria-label={t('pdf.pageNumber', { pageNumber })}
                                    className="min-w-6 text-inherit [font-size:inherit] [font-weight:inherit]"
                                    onClick={(event) => {
                                        onSelect();
                                        // The page comes to the top, also when it is the current one.
                                        if (itemHeight) {
                                            scrollContainerRef.current?.scrollTo({
                                                top: (pageNumber - 1) * itemHeight,
                                            });
                                        }
                                        event.currentTarget.closest<HTMLElement>('[role="group"]')?.focus();
                                    }}
                                >
                                    {pageNumber}
                                </Button>
                            </Center>
                            {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the mouse, the button with the page number does the same */}
                            {/* biome-ignore lint/a11y/useKeyWithClickEvents: see above */}
                            <div
                                className={clsx(
                                    'relative inline-block border-[2px] overflow-hidden',
                                    'cursor-pointer',
                                    isSelected ? 'border-primary' : 'border-border',
                                )}
                                onPointerDown={(event) => {
                                    pressedAt.current = { x: event.clientX, y: event.clientY };
                                }}
                                onClick={(event) => {
                                    // The end of a selection of text is a click too.
                                    const { x, y } = pressedAt.current;
                                    const distance = Math.hypot(event.clientX - x, event.clientY - y);
                                    if (distance > MAX_CLICK_DISTANCE) return;
                                    // The page is in view: it stays there, for a second click that selects a word.
                                    if (itemHeight) {
                                        prevPageRef.current = pageNumber;
                                        pinnedPageRef.current = null;
                                    }
                                    onSelect();
                                }}
                            >
                                <div lang={language}>{pageElement}</div>
                                {thumbnailWidth !== undefined && (
                                    <div className="pointer-events-none absolute inset-0">
                                        {renderPageOverlay?.(pageNumber, thumbnailWidth)}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                />
            </div>
            <div className={clsx('flex items-center justify-center', compact ? 'h-7' : 'h-9')}>
                <Button variant="ghost" size="xs" onClick={goNext} title={t('pdf.nextPage')}>
                    <ChevronsDown className="size-4" />
                </Button>
            </div>
        </div>
    );
}

interface PageNavigatorProps {
    currentPage: number;
    totalPages: number;
    onChange: (page: number) => void;
}
function PageNavigator({ currentPage, totalPages, onChange }: PageNavigatorProps) {
    const { t } = useUITranslation();
    const inputId = useId();
    const [inputValue, setInputValue] = useState(String(currentPage));

    // Sync input value when currentPage changes externally
    useEffect(() => {
        setInputValue(String(currentPage));
    }, [currentPage]);

    const isEdited = inputValue !== String(currentPage);

    const handleSubmit = () => {
        const page = parseInt(inputValue, 10);
        if (!Number.isNaN(page) && page >= 1 && page <= totalPages) {
            onChange(page);
        } else {
            // Reset to current page if invalid
            setInputValue(String(currentPage));
        }
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        // The focus stays here: without it, a viewer in full screen would not get the next key.
        if (e.key === 'Enter') {
            handleSubmit();
        } else if (e.key === 'Escape' && isEdited) {
            setInputValue(String(currentPage));
        }
    };

    const handleBlur = () => {
        handleSubmit();
    };

    return (
        <div className="flex items-center gap-1 text-xs text-muted">
            <label htmlFor={inputId}>{t('pdf.page')}</label>
            <input
                id={inputId}
                // Escape cancels the edit; without one, it is for what is around.
                data-handles-escape={isEdited || undefined}
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyDown}
                onBlur={handleBlur}
                className="w-8 h-5 text-center text-xs px-1 py-0 bg-background border border-input rounded focus:outline-none focus:border-info focus:ring-1 focus:ring-inset focus:ring-info"
            />
            <span>/ {totalPages}</span>
        </div>
    );
}

interface ZoomControlsProps {
    zoom: number;
    onZoomIn: () => void;
    onZoomOut: () => void;
    onFitToView: () => void;
    canZoomIn: boolean;
    canZoomOut: boolean;
}
function ZoomControls({ zoom, onZoomIn, onZoomOut, onFitToView, canZoomIn, canZoomOut }: ZoomControlsProps) {
    const { t } = useUITranslation();
    return (
        <div className="flex items-center gap-x-0.5">
            <Button variant="ghost" size="xs" onClick={onZoomOut} isDisabled={!canZoomOut} title={t('pdf.zoomOut')}>
                <Minus />
            </Button>
            <span className="text-xs text-muted min-w-[32px] text-center">{zoom}%</span>
            <Button variant="ghost" size="xs" onClick={onZoomIn} isDisabled={!canZoomIn} title={t('pdf.zoomIn')}>
                <Plus />
            </Button>
            <Button
                variant="ghost"
                size="xs"
                onClick={onFitToView}
                title={t('pdf.fitToWidth')}
                className={zoom === DEFAULT_ZOOM ? 'text-muted/40' : undefined}
            >
                <Maximize />
            </Button>
        </div>
    );
}
