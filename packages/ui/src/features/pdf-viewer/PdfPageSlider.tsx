import { Button, Center, ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import clsx from 'clsx';
import { ChevronDown, ChevronUp, Maximize, Minus, Plus, RotateCw } from 'lucide-react';
import {
    type KeyboardEvent,
    type ReactNode,
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { AnnotationLayer } from './annotations/AnnotationLayer.js';
import { AnnotationPanel } from './annotations/AnnotationPanel.js';
import {
    AnnotationListButton,
    AnnotationToolbar,
    AnnotationVisibilityButton,
} from './annotations/AnnotationToolbar.js';
import { PictureContext } from './annotations/picture.js';
import type { PdfAnnotations } from './annotations/types.js';
import { useAnnotationEditor } from './annotations/useAnnotationEditor.js';
import { usePagesSeen } from './annotations/usePagesSeen.js';
import { PdfThumbnailList, type PdfThumbnailListProps } from './PdfPageRenderer';
import { type PagePicture, PicturePage } from './PicturePage';
import { type PdfPageLayout, type PdfViewRotation, turnedAspectRatio } from './pageLayout';
import { turnedBox } from './turnedBox';

// Zoom levels as percentages (100 = fit to width)
const ZOOM_LEVELS = [50, 75, 100, 125, 150, 200, 300];
const DEFAULT_ZOOM = 100;

// How far the pointer may move in a click, in pixels: further, it selects text (chosen)
const MAX_CLICK_DISTANCE = 4;

export interface PdfPageSliderProps {
    /** URL to the PDF file, or of the picture when there is a `picture` */
    pdfUrl: string;
    /** Whether the PDF URL is still loading */
    pdfUrlLoading?: boolean;
    /** Total number of pages in the PDF, when it is known before the PDF is read */
    pageCount?: number;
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
    /** Content at the end of the header (e.g., the button that closes full screen) */
    headerEnd?: ReactNode;
    /** Where the header is drawn, in place of above the pages: a flex row of the host. `null` until it is there. */
    headerContainer?: HTMLElement | null;
    /**
     * Content drawn over a page (e.g., highlights), positioned in a box the size of the page drawn `width` wide. The box
     * turns with the page. It lets the pointer through to the text: an element that takes input needs
     * `pointer-events-auto`.
     */
    renderPageOverlay?: (pageNumber: number, width: number) => ReactNode;
    /** The annotations of the document, with the tools to change them. */
    annotations?: PdfAnnotations;
    /** The language of the document, as a BCP 47 tag, for screen readers. */
    language?: string;
    /** Shows a picture in place of a PDF: it is the only page, and all of it is in view at first. */
    picture?: PagePicture;
}

// The widest a page is at 100%, in pixels, so that a page is readable in a wide view (chosen; pdf.js stops near 1020)
const MAX_FIT_WIDTH = 1000;

// The view has room for the list beside the pages from this width, in `rem` (as `@2xl` of Tailwind)
const WIDE_VIEW = 42;

// The size of the list beside the pages and below them, which the user can change (chosen: the first is what it was)
const LIST_WIDTH = '18rem';
const MIN_LIST_WIDTH = '12rem';
const LIST_HEIGHT = '40%';
const MIN_LIST_HEIGHT = '20%';
const MIN_PAGES_SIZE = '30%';

// Width of the border around a page, in pixels (border-[2px])
const PAGE_BORDER = 2;

/**
 * The scroll position that keeps the middle of the view in place when what is shown gets another size. What is smaller
 * than the view is in its middle, and what is larger starts after `edge`.
 */
function keepMiddle(position: number, view: number, before: number, after: number, edge = 0): number {
    const spaceAround = (size: number) => Math.max(edge, (view - size) / 2);
    const part = (position + view / 2 - spaceAround(before)) / before;
    return part * after + spaceAround(after) - view / 2;
}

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
    headerEnd,
    headerContainer,
    renderPageOverlay,
    annotations,
    language,
    picture,
}: PdfPageSliderProps) {
    const { t } = useUITranslation();
    const ref = useRef<HTMLDivElement>(null);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    const id = useId();
    const [isWide, setIsWide] = useState(false);
    /** `pageCount` can be missing or out of date until the PDF is read. */
    const [read, setRead] = useState<{ pdfUrl: string; pageCount: number }>();
    const handlePageCount = useCallback(
        (count: number) => {
            setRead({ pdfUrl, pageCount: count });
            onPageCountChange?.(count);
        },
        [pdfUrl, onPageCountChange],
    );
    /** As behind another tab: nothing in it can scroll. */
    const [isHidden, setIsHidden] = useState(false);
    useLayoutEffect(() => {
        const body = bodyRef.current;
        if (!body) return;
        const measure = () => {
            setIsHidden(body.checkVisibility?.() === false);
            if (body.clientWidth === 0) return;
            const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
            setIsWide(body.clientWidth >= WIDE_VIEW * rem);
        };
        measure();
        const resizeObserver = new ResizeObserver(measure);
        resizeObserver.observe(body);
        return () => resizeObserver.disconnect();
    }, []);
    const editor = useAnnotationEditor(annotations, ref, scrollContainerRef, headerContainer);
    const [baseWidth, setBaseWidth] = useState<number | undefined>(undefined);
    const [zoom, setZoom] = useState<number>(DEFAULT_ZOOM);
    const [rotation, setRotation] = useState<PdfViewRotation>(0);
    /** Width over height of the picture, once it is loaded. */
    const [pictureRatio, setPictureRatio] = useState<number>();
    const isPicture = picture !== undefined;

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
            // A picture has no number above it.
            const labelHeight = isPicture ? 0 : compact ? 18 + 4 : 24 + 8;
            const extraHeight = (compact ? 8 : 16) + labelHeight;
            // The layout is in `rem`: it grows with the text size of the browser. The border is not.
            const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
            return placeholderHeight + PAGE_BORDER * 2 + Math.ceil((extraHeight * rem) / 16);
        },
        [compact, isPicture],
    );

    // Where PdfThumbnailList places the pages: none until the PDF has loaded.
    const layoutRef = useRef<PdfPageLayout | null>(null);
    // Only while the user looks at the marks: reading the document is not reviewing it.
    const redactions = editor.isListOpen && editor.listsRedactions ? annotations?.redactions : undefined;
    usePagesSeen(scrollContainerRef, layoutRef, redactions?.pagesSeen, redactions?.onPagesSeen);
    // Where the view is. Not read from the browser, which moves it by itself when the pages get shorter, and which does
    // not bring the last page to the top.
    const topRef = useRef(0);
    const leftRef = useRef(0);
    // The scroll position that was set last: a scroll event there does not come from the user
    const placedTopRef = useRef<number>(undefined);
    // The page that is selected, or that the user scrolled to and is reported soon
    const selectedPageRef = useRef(currentPage);
    // Set while the page that the user scrolled to is not reported yet
    const reportTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
    const cancelReport = useCallback(() => {
        clearTimeout(reportTimerRef.current);
        reportTimerRef.current = undefined;
    }, []);

    const scrollToTop = useCallback((top: number) => {
        topRef.current = Math.max(0, top);
        const container = scrollContainerRef.current;
        if (!container) return;
        if (Math.abs(container.scrollTop - topRef.current) >= 1) {
            container.scrollTo({ top: topRef.current, behavior: 'instant' });
        }
        placedTopRef.current = container.scrollTop;
    }, []);
    const scrollToPage = useCallback(
        (page: number) => {
            cancelReport();
            selectedPageRef.current = page;
            // Before the PDF has loaded, the first layout does it.
            if (layoutRef.current) scrollToTop(layoutRef.current.topOf(page));
        },
        [cancelReport, scrollToTop],
    );

    // Read by what must not run again for another page or another callback
    const latestRef = useRef({ currentPage, pageCount, onChange });
    useLayoutEffect(() => {
        latestRef.current = { currentPage, pageCount, onChange };
    });

    // The list calls this once the pages have their new height, before the browser paints them. The selected page does
    // not leave the view. After a zoom, a rotation or a compact change (fullscreen), it comes to the top. A compact change
    // gives several layouts: the new padding, then the new width.
    const viewRef = useRef({ zoom, rotation, compact, baseWidth, thumbnailWidth });
    const handleLayoutChange = useCallback(
        (layout: PdfPageLayout) => {
            const before = layoutRef.current;
            const view = viewRef.current;
            layoutRef.current = layout;
            viewRef.current = { zoom, rotation, compact, baseWidth, thumbnailWidth };
            const page = selectedPageRef.current;
            const container = scrollContainerRef.current;
            const isZoomOnly = view.zoom !== zoom && view.rotation === rotation && view.compact === compact;
            // Not the top of it: what the user looks at can be anywhere on a picture. Left of a page that is wider than the
            // view are the padding of the view (8px) and its own (4 or 8px).
            if (isPicture && before && container && isZoomOnly && view.thumbnailWidth && thumbnailWidth) {
                const { clientWidth, clientHeight } = container;
                const left = keepMiddle(
                    leftRef.current,
                    clientWidth,
                    view.thumbnailWidth,
                    thumbnailWidth,
                    compact ? 12 : 16,
                );
                container.scrollLeft = Math.max(0, left);
                scrollToTop(keepMiddle(topRef.current, clientHeight, before.pageHeight(1), layout.pageHeight(1)));
                // Where it could go: the next zoom keeps the middle of what is really in view.
                leftRef.current = container.scrollLeft;
                topRef.current = container.scrollTop;
                return;
            }
            if (!before || view.zoom !== zoom || view.rotation !== rotation || view.compact !== compact) {
                scrollToTop(layout.topOf(page));
                return;
            }
            const top = topRef.current;
            const viewHeight = scrollContainerRef.current?.clientHeight ?? 0;
            // The point that stays in place: the first one in view. When the width of the pages changes, the middle of the
            // view, unless the page is at the top.
            const pageTop = before.topOf(page);
            const pageEnd = pageTop + before.pageHeight(page);
            const isAtTop = Math.abs(pageTop - top) < 1;
            const wanted = view.baseWidth !== baseWidth && !isAtTop ? top + viewHeight / 2 : top;
            // Moved to the page, when it is in view. Far into a high page, the selected one can be the next, below the view.
            const isInView = pageTop < top + viewHeight && pageEnd > top;
            const point = isInView ? Math.max(pageTop, Math.min(wanted, pageEnd)) : wanted;
            const pointPage = isInView ? page : Math.floor(before.pageAt(point));
            const part = (point - before.topOf(pointPage)) / (before.pageHeight(pointPage) || 1);
            scrollToTop(layout.topOf(pointPage) + part * layout.pageHeight(pointPage) - (point - top));
        },
        [zoom, rotation, compact, baseWidth, thumbnailWidth, isPicture, scrollToTop],
    );

    // The pages follow the width of the view at once: they are only drawn again when it settles.
    // biome-ignore lint/correctness/useExhaustiveDependencies: compact mode changes the width, which is then measured at once
    useEffect(() => {
        const container = scrollContainerRef.current;
        if (!container) return;
        const updateWidth = () => {
            // Container width minus padding (px-2 = 8px each side) minus thumbnail padding (p-2 = 8px each side) minus border (2px each side)
            const width = container.clientWidth - 16 - 16 - 4;
            if (width <= 0) return;
            if (!isPicture) setBaseWidth(Math.min(width, MAX_FIT_WIDTH));
            else if (pictureRatio) {
                // With the scrollbar that a zoom brings: the size must not depend on it.
                const height = container.offsetHeight - calculateItemHeight(0);
                const ratio = turnedAspectRatio({ aspectRatio: pictureRatio, rotation: 0 }, rotation);
                if (height > 0) setBaseWidth(Math.max(1, Math.min(width, Math.floor(height * ratio))));
            }
        };
        updateWidth();
        const resizeObserver = new ResizeObserver(updateWidth);
        resizeObserver.observe(container);
        return () => resizeObserver.disconnect();
    }, [compact, isPicture, pictureRatio, rotation, calculateItemHeight]);

    const pressedAt = useRef({ x: 0, y: 0 });

    // Jump to current page when it changes (user navigation), and not when a scroll or a click in the view chose it
    const prevPageRef = useRef(currentPage);
    useEffect(() => {
        if (prevPageRef.current === currentPage) return;
        prevPageRef.current = currentPage;
        scrollToPage(currentPage);
    }, [currentPage, scrollToPage]);

    /** Scrolls to a page right here: the annotation on it is brought into view next. */
    const showPage = (page: number) => {
        prevPageRef.current = page;
        onChange(page);
        scrollToPage(page);
    };

    const openedRef = useRef<PdfAnnotations['opened']>(undefined);
    useEffect(() => {
        const opened = annotations?.opened;
        const item = opened !== openedRef.current && annotations?.items.find(({ id }) => id === opened?.id);
        // It may be in the next list that the host loads. The state is late when the host hides or shows the viewer.
        if (!item || isHidden || bodyRef.current?.checkVisibility?.() === false) return;
        openedRef.current = opened;
        editor.open(item);
        if (!item.isOnEarlierFile) showPage(item.page);
    });

    // Update current page based on scroll position
    useEffect(() => {
        const container = scrollContainerRef.current;
        if (!container) return;

        const reportPage = () => {
            reportTimerRef.current = undefined;
            const { currentPage, onChange } = latestRef.current;
            const page = selectedPageRef.current;
            if (page !== currentPage) {
                prevPageRef.current = page;
                // Rendered right away: were the next page reported first, the effect above would take the late
                // render of this one for a choice of the user, and move the view back to it.
                flushSync(() => onChange(page));
            }
        };

        const handleScroll = () => {
            leftRef.current = container.scrollLeft;
            const placedTop = placedTopRef.current;
            if (!layoutRef.current) return;
            if (placedTop !== undefined && Math.abs(container.scrollTop - placedTop) < 1) return;
            placedTopRef.current = undefined;

            topRef.current = container.scrollTop;
            // The page whose top is the nearest, from the layout: virtualization uses spacers, so the DOM lacks pages
            const nearest = Math.round(layoutRef.current.pageAt(container.scrollTop));
            selectedPageRef.current = Math.max(1, Math.min(nearest, latestRef.current.pageCount ?? nearest));

            // Debounce page updates
            clearTimeout(reportTimerRef.current);
            reportTimerRef.current = setTimeout(reportPage, 50);
        };

        container.addEventListener('scroll', handleScroll, { passive: true });

        return () => {
            cancelReport();
            container.removeEventListener('scroll', handleScroll);
        };
    }, [cancelReport]);

    const goPrev = () => {
        if (currentPage > 1) {
            onChange(currentPage - 1);
        }
    };
    const goNext = () => {
        if (pageCount !== undefined && currentPage < pageCount) {
            onChange(currentPage + 1);
        }
    };

    const renderPage: PdfThumbnailListProps['renderThumbnail'] = ({
        pageNumber,
        isSelected,
        pageElement,
        pageHeight,
        geometry,
        onSelect,
    }) => (
        // biome-ignore lint/a11y/useSemanticElements: a page is a group of content, not of form fields
        <div
            key={pageNumber}
            role="group"
            // A picture has no button to reach it: from it, the arrow keys move a zoomed one.
            tabIndex={isPicture ? 0 : -1}
            aria-label={picture ? picture.alt : t('pdf.pageNumber', { pageNumber })}
            className={clsx(
                'rounded-md w-full outline-none',
                'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                compact ? 'p-1' : 'p-2',
            )}
        >
            {/* Above the page: the keyboard reaches it where the page starts, whatever the height of the page */}
            {!isPicture && (
                <Center
                    className={clsx(
                        isSelected ? 'text-foreground font-semibold' : 'text-muted',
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
                            scrollToPage(pageNumber);
                            event.currentTarget.closest<HTMLElement>('[role="group"]')?.focus();
                        }}
                    >
                        {pageNumber}
                    </Button>
                </Center>
            )}
            {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the mouse, the button with the page number does the same */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: see above */}
            <div
                className={clsx('relative mx-auto w-fit border-[2px] border-transparent')}
                onPointerDown={(event) => {
                    pressedAt.current = { x: event.clientX, y: event.clientY };
                }}
                onClick={(event) => {
                    // The end of a selection of text is a click too.
                    const { x, y } = pressedAt.current;
                    const distance = Math.hypot(event.clientX - x, event.clientY - y);
                    if (distance > MAX_CLICK_DISTANCE) return;
                    // The page is in view: it stays there, for a second click that selects a word.
                    prevPageRef.current = pageNumber;
                    cancelReport();
                    selectedPageRef.current = pageNumber;
                    topRef.current = scrollContainerRef.current?.scrollTop ?? 0;
                    onSelect();
                    editor.clickPage(pageNumber, event.clientX, event.clientY, event.detail);
                }}
            >
                <div lang={language} className="shadow-md ring-1 ring-border">
                    {pageElement}
                </div>
                {thumbnailWidth !== undefined && (
                    <div
                        className="pointer-events-none absolute inset-0 overflow-hidden"
                        style={turnedBox(rotation, thumbnailWidth, pageHeight)}
                    >
                        {renderPageOverlay?.(pageNumber, rotation % 180 === 0 ? thumbnailWidth : pageHeight)}
                    </div>
                )}
                {annotations && editor.isShown && geometry && thumbnailWidth !== undefined && (
                    <AnnotationLayer
                        editor={editor}
                        pageNumber={pageNumber}
                        geometry={geometry}
                        rotation={rotation}
                        pageWidth={thumbnailWidth}
                    />
                )}
            </div>
        </div>
    );

    const header = (
        <div
            className={clsx(
                'flex items-center',
                headerContainer === undefined ? 'border-b border-border px-2' : 'flex-auto',
                compact ? 'min-h-8' : 'min-h-10',
            )}
        >
            <div className="flex min-w-0 flex-auto flex-wrap items-center justify-between gap-x-2">
                <div className="flex items-center gap-x-1">
                    <ZoomControls
                        zoom={zoom}
                        onZoomIn={zoomIn}
                        onZoomOut={zoomOut}
                        onFitToView={fitToView}
                        canZoomIn={zoom < ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
                        canZoomOut={zoom > ZOOM_LEVELS[0]}
                        fitTitle={isPicture ? t('pdf.fitToView') : t('pdf.fitToWidth')}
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
                <div className="flex flex-wrap items-center gap-x-0.5">
                    {!isPicture && (
                        <>
                            <Button variant="ghost" size="xs" onClick={goPrev} title={t('pdf.previousPage')}>
                                <ChevronUp />
                            </Button>
                            <Button variant="ghost" size="xs" onClick={goNext} title={t('pdf.nextPage')}>
                                <ChevronDown />
                            </Button>
                            <PageNavigator currentPage={currentPage} totalPages={pageCount} onChange={onChange} />
                        </>
                    )}
                    {annotations?.visibility && <AnnotationVisibilityButton editor={editor} />}
                    {annotations && editor.isShown && <AnnotationListButton editor={editor} />}
                </div>
            </div>
            {headerEnd}
        </div>
    );

    return (
        <PictureContext.Provider value={isPicture}>
            <div
                ref={ref}
                className={clsx('flex flex-col items-stretch', headerContainer && 'border-t border-border', className)}
            >
                {headerContainer === undefined ? header : headerContainer && createPortal(header, headerContainer)}
                <div ref={bodyRef} className="min-h-0 flex-1">
                    <ResizablePanelGroup
                        direction={isWide ? 'horizontal' : 'vertical'}
                        disabled={!editor.isListOpen}
                        className={clsx(
                            // The list, which is first, is shown after the handle, and the pages before both.
                            '[&>:not(:last-child)]:order-1 [&>:first-child:not(:last-child)]:order-2',
                            // Closed, the list keeps what is being written in it and the agent, and the pages take its place.
                            // Important: the library gives both panels a style of their own.
                            !editor.isListOpen &&
                                '[&>[data-panel]:not(:last-child)]:hidden! [&>[data-panel]:last-child]:grow!',
                        )}
                    >
                        {/* Before the pages for the keyboard: more of them are drawn as the focus goes down */}
                        {annotations && (editor.isListOpen || editor.isWriting || editor.hasAssistant) && (
                            <ResizablePanel
                                id={`${id}-list-${isWide ? 'beside' : 'below'}`}
                                className="flex"
                                defaultSize={isWide ? LIST_WIDTH : LIST_HEIGHT}
                                minSize={isWide ? MIN_LIST_WIDTH : MIN_LIST_HEIGHT}
                                groupResizeBehavior="preserve-pixel-size"
                            >
                                <AnnotationPanel
                                    editor={editor}
                                    onShowPage={showPage}
                                    currentPage={currentPage}
                                    pageCount={read?.pdfUrl === pdfUrl ? read.pageCount : undefined}
                                />
                            </ResizablePanel>
                        )}
                        {annotations && editor.isListOpen && <ResizableHandle className="bg-border" />}
                        <ResizablePanel
                            id={`${id}-pages`}
                            className="relative grid grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto]"
                            minSize={MIN_PAGES_SIZE}
                        >
                            {annotations && editor.isShown && (
                                <AnnotationToolbar editor={editor} currentPage={currentPage} />
                            )}
                            <div
                                ref={scrollContainerRef}
                                // Where the left of a picture is must not depend on the language of the page.
                                dir={isPicture ? 'ltr' : undefined}
                                className={clsx(
                                    'peer col-start-2 row-start-1 flex flex-col items-center-safe overflow-y-auto bg-muted px-2 [overflow-anchor:none]',
                                    // The width of the pages must not depend on whether they need a scrollbar.
                                    '[scrollbar-gutter:stable]',
                                    compact ? 'gap-1' : 'gap-2',
                                    isPicture && 'justify-center-safe',
                                )}
                            >
                                {picture ? (
                                    <PicturePage
                                        key={pdfUrl}
                                        url={pdfUrl}
                                        picture={picture}
                                        width={thumbnailWidth}
                                        isZoomed={zoom > DEFAULT_ZOOM}
                                        onAspectRatioChange={setPictureRatio}
                                        onPageCountChange={handlePageCount}
                                        onLoadError={onLoadError}
                                        onLayoutChange={handleLayoutChange}
                                        calculateItemHeight={calculateItemHeight}
                                        rotation={rotation}
                                        renderPage={renderPage}
                                    />
                                ) : (
                                    <PdfThumbnailList
                                        pdfUrl={pdfUrl}
                                        urlLoading={pdfUrlLoading}
                                        pageCount={pageCount ?? 0}
                                        currentPage={currentPage}
                                        thumbnailWidth={thumbnailWidth}
                                        onPageSelect={onChange}
                                        onPageCountChange={handlePageCount}
                                        onLoadError={onLoadError}
                                        scrollContainerRef={scrollContainerRef}
                                        onLayoutChange={handleLayoutChange}
                                        calculateItemHeight={calculateItemHeight}
                                        rotation={rotation}
                                        renderThumbnail={renderPage}
                                    />
                                )}
                            </div>
                            {/* The ring of a zoomed picture is out of view */}
                            {isPicture && zoom > DEFAULT_ZOOM && (
                                <div className="pointer-events-none relative col-start-2 row-start-1 ring-inset ring-ring peer-has-[>[role=group]:focus-visible]:ring-2" />
                            )}
                        </ResizablePanel>
                    </ResizablePanelGroup>
                </div>
            </div>
        </PictureContext.Provider>
    );
}

interface PageNavigatorProps {
    currentPage: number;
    /** Absent until it is known. */
    totalPages?: number;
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
        if (!Number.isNaN(page) && page >= 1 && totalPages !== undefined && page <= totalPages) {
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
            {totalPages !== undefined && <span>/ {totalPages}</span>}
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
    fitTitle: string;
}
function ZoomControls({ zoom, onZoomIn, onZoomOut, onFitToView, canZoomIn, canZoomOut, fitTitle }: ZoomControlsProps) {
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
                title={fitTitle}
                className={zoom === DEFAULT_ZOOM ? 'text-muted/40' : undefined}
            >
                <Maximize />
            </Button>
        </div>
    );
}
