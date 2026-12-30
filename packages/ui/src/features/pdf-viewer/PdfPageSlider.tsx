import { Button, Center } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import clsx from 'clsx';
import { ChevronsDown, ChevronsUp, Maximize, Minus, Plus, RotateCw } from 'lucide-react';
import {
    type CSSProperties,
    type KeyboardEvent,
    type ReactNode,
    useCallback,
    useEffect,
    useId,
    useRef,
    useState,
} from 'react';
import { flushSync } from 'react-dom';
import { PdfThumbnailList } from './PdfPageRenderer';
import type { PdfPageLayout, PdfViewRotation } from './pageLayout';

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
    /**
     * Content drawn over a page (e.g., highlights), positioned in a box the size of the page drawn `width` wide. The box
     * turns with the page. It lets the pointer through to the text: an element that takes input needs
     * `pointer-events-auto`.
     */
    renderPageOverlay?: (pageNumber: number, width: number) => ReactNode;
    /** The language of the document, as a BCP 47 tag, for screen readers. */
    language?: string;
}

// Width of the border around a page, in pixels (border-[2px])
const PAGE_BORDER = 2;

/** Turns a box drawn for the page as the file displays it, from the top left corner, onto the page as the user turned it. */
const OVERLAY_TRANSFORMS: Record<PdfViewRotation, string | undefined> = {
    0: undefined,
    90: 'rotate(90deg) translateY(-100%)',
    180: 'rotate(180deg) translate(-100%, -100%)',
    270: 'rotate(270deg) translateX(-100%)',
};

/**
 * Standalone PDF thumbnail slider component.
 * Displays a vertical list of PDF pages with navigation controls. The text of the pages can be selected.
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
    const [rotation, setRotation] = useState<PdfViewRotation>(0);
    // Where PdfThumbnailList places the pages: none until the PDF has loaded.
    const [layout, setLayout] = useState<PdfPageLayout | null>(null);
    // Read by the resize handler, and to find where the view was when the layout changes.
    const layoutRef = useRef<PdfPageLayout | null>(null);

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

    const rotate = useCallback(() => {
        setRotation((current) => ((current + 90) % 360) as PdfViewRotation);
    }, []);

    // Calculate item height based on placeholder height - this must match the renderThumbnail layout
    // padding (p-1=8 or p-2=16) + page number height (18 for compact, 24 for normal) + gap (4 or 8), and the border of the page
    const calculateItemHeight = useCallback(
        (placeholderHeight: number) => {
            const extraHeight = compact ? 8 + 18 + 4 : 16 + 24 + 8;
            // The layout is in `rem`: it grows with the text size of the browser. The border is not.
            const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
            return placeholderHeight + PAGE_BORDER * 2 + Math.ceil((extraHeight * rem) / 16);
        },
        [compact],
    );

    // Track whether we're programmatically scrolling to avoid feedback loops
    const isProgrammaticScrollRef = useRef(false);
    const scrollFrameRef = useRef<number>(undefined);
    const scrollNow = useCallback((container: HTMLElement, top: number) => {
        if (scrollFrameRef.current !== undefined) cancelAnimationFrame(scrollFrameRef.current);
        isProgrammaticScrollRef.current = true;
        container.scrollTo({ top, behavior: 'instant' });
        // Reset after a short delay to allow the scroll event to fire
        scrollFrameRef.current = requestAnimationFrame(() => {
            isProgrammaticScrollRef.current = false;
        });
    }, []);
    // For a new layout: the next frame, once the DOM has it. A later scroll replaces it.
    const scrollNextFrame = useCallback(
        (container: HTMLElement, top: number) => {
            if (scrollFrameRef.current !== undefined) cancelAnimationFrame(scrollFrameRef.current);
            isProgrammaticScrollRef.current = true;
            scrollFrameRef.current = requestAnimationFrame(() => scrollNow(container, top));
        },
        [scrollNow],
    );

    // Track the page to show once the layout has updated after a zoom, a rotation or a resize (1-indexed, may be
    // fractional), and how far below the top of the view that point goes (0: at the top)
    const pendingZoomScrollRef = useRef<{ targetPage: number; offset?: number } | null>(null);

    // Single ResizeObserver at parent level to measure thumbnail width
    // Debounced to avoid excessive re-renders during resize
    // biome-ignore lint/correctness/useExhaustiveDependencies: compact mode changes the width, which is then measured at once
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
            // Before the pages are laid out there is no position to keep, and the first scroll goes to the current page.
            if (layoutRef.current && newWidth !== measuredWidth) {
                const offset = container.clientHeight / 2;
                pendingZoomScrollRef.current = {
                    targetPage: layoutRef.current.pageAt(container.scrollTop + offset),
                    offset,
                };
                isProgrammaticScrollRef.current = true;
            }
            measuredWidth = newWidth;
            setBaseWidth(newWidth);
        };

        // Initial width update
        let measuredWidth = getAvailableWidth();
        if (measuredWidth > 0) setBaseWidth(measuredWidth);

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
    }, [compact]);

    // When the zoom or the rotation changes, mark that we need to scroll after the layout updates
    const prevViewRef = useRef({ zoom, rotation });
    useEffect(() => {
        if (prevViewRef.current.zoom !== zoom || prevViewRef.current.rotation !== rotation) {
            prevViewRef.current = { zoom, rotation };
            // Mark that we need to scroll to current page after the layout updates
            pendingZoomScrollRef.current = { targetPage: currentPage };
            isProgrammaticScrollRef.current = true;
        }
    }, [zoom, rotation, currentPage]);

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

    // When the layout changes (after zoom, rotation, resize or a compact change, or once every page is measured), perform
    // the pending scroll, or keep the view where it was
    useEffect(() => {
        const container = scrollContainerRef.current;
        const previous = layoutRef.current;
        layoutRef.current = layout;
        if (!container || !layout || !previous || layout === previous) return;

        const pinnedPage = pinnedPageRef.current;
        const pendingScroll = pendingZoomScrollRef.current;
        pendingZoomScrollRef.current = null;
        if (pinnedPage !== null) {
            scrollNextFrame(container, layout.topOf(pinnedPage));
        } else if (pendingScroll) {
            const top = layout.topOf(pendingScroll.targetPage) - (pendingScroll.offset ?? 0);
            scrollNextFrame(container, Math.max(0, top));
        } else if (container.scrollTop > 0) {
            scrollNextFrame(container, layout.topOf(previous.pageAt(container.scrollTop)));
        }
    }, [layout, scrollNextFrame]);

    const pressedAt = useRef({ x: 0, y: 0 });

    // Track if we've done the initial scroll on mount
    const hasInitialScrolledRef = useRef(false);

    // Initial scroll to current page when component mounts and the layout becomes available
    useEffect(() => {
        const container = scrollContainerRef.current;
        if (!container || !layout || hasInitialScrolledRef.current) return;

        hasInitialScrolledRef.current = true;
        // Only do initial scroll if not on page 1
        if (currentPage > 1) scrollNow(container, layout.topOf(currentPage));
    }, [layout, currentPage, scrollNow]);

    // Jump to current page when it changes (user navigation)
    // Use a ref to track the previous page to avoid scrolling on resize
    const prevPageRef = useRef(currentPage);
    useEffect(() => {
        const container = scrollContainerRef.current;
        if (!container || !layout) return;

        // Only scroll if the page actually changed (user navigation)
        if (prevPageRef.current !== currentPage) {
            prevPageRef.current = currentPage;
            pinnedPageRef.current = null;

            // Calculated from the layout: more reliable than DOM queries since virtualization uses spacers
            scrollNow(container, layout.topOf(currentPage));
        }
    }, [currentPage, layout, scrollNow]);

    // Update current page based on scroll position
    useEffect(() => {
        const container = scrollContainerRef.current;
        if (!container || !layout) return;

        let scrollDebounceTimer: ReturnType<typeof setTimeout> | null = null;

        const handleScroll = () => {
            // Skip if this is a programmatic scroll
            if (isProgrammaticScrollRef.current) return;
            pinnedPageRef.current = null;

            // Debounce scroll updates
            if (scrollDebounceTimer) clearTimeout(scrollDebounceTimer);
            scrollDebounceTimer = setTimeout(() => {
                // The page whose top is the nearest, from the layout: virtualization uses spacers, so the DOM lacks pages
                const calculatedPage = Math.round(layout.pageAt(container.scrollTop));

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
    }, [layout, pageCount, currentPage, onChange]);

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
            <div className={clsx('flex items-center px-2', compact ? 'h-7' : 'h-9')}>
                <div className="flex flex-1 items-center gap-x-1">
                    <ZoomControls
                        zoom={zoom}
                        onZoomIn={zoomIn}
                        onZoomOut={zoomOut}
                        onFitToView={fitToView}
                        canZoomIn={zoom < ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
                        canZoomOut={zoom > ZOOM_LEVELS[0]}
                    />
                    <Button variant="ghost" size="xs" onClick={rotate} title={t('pdf.rotate')}>
                        <RotateCw />
                    </Button>
                    {headerExtra && (
                        <>
                            <div className="w-px h-4 bg-border mx-1" />
                            {headerExtra}
                        </>
                    )}
                </div>
                <Button variant="ghost" size="xs" onClick={goPrev} title={t('pdf.previousPage')}>
                    <ChevronsUp className="size-4" />
                </Button>
                <div className="flex flex-1 justify-end">
                    <PageNavigator currentPage={currentPage} totalPages={pageCount} onChange={onChange} />
                </div>
            </div>
            <div
                ref={scrollContainerRef}
                className={clsx(
                    'flex flex-col items-center-safe flex-1 overflow-y-auto px-2 [overflow-anchor:none]',
                    compact ? 'gap-1' : 'gap-2',
                )}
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
                    onLayoutChange={setLayout}
                    calculateItemHeight={calculateItemHeight}
                    rotation={rotation}
                    renderThumbnail={({ pageNumber, isSelected, pageElement, pageHeight, onSelect }) => (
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
                                        const container = scrollContainerRef.current;
                                        if (container && layout) scrollNow(container, layout.topOf(pageNumber));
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
                                    'relative w-fit border-[2px] overflow-hidden',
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
                                    if (layout) {
                                        prevPageRef.current = pageNumber;
                                        pinnedPageRef.current = null;
                                    }
                                    onSelect();
                                }}
                            >
                                <div lang={language}>{pageElement}</div>
                                {thumbnailWidth !== undefined && (
                                    <div
                                        className="pointer-events-none absolute inset-0"
                                        style={overlayStyle(rotation, thumbnailWidth, pageHeight)}
                                    >
                                        {renderPageOverlay?.(
                                            pageNumber,
                                            rotation % 180 === 0 ? thumbnailWidth : pageHeight,
                                        )}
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

/** The box of an overlay: the page as the file displays it, turned like the page, which is drawn `width` by `height`. */
function overlayStyle(rotation: PdfViewRotation, width: number, height: number): CSSProperties | undefined {
    if (rotation === 0) return undefined;
    const box = rotation === 180 ? { width, height } : { width: height, height: width };
    return { ...box, inset: '0 auto auto 0', transformOrigin: '0 0', transform: OVERLAY_TRANSFORMS[rotation] };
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
