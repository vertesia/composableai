import { Button, cn } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { ArrowLeft, ArrowRight, Check, RotateCcw, RotateCw, Scissors, Trash2, Undo2 } from 'lucide-react';
import {
    createContext,
    type DragEvent,
    Fragment,
    type KeyboardEvent,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { Page } from './lazyReactPdf.js';
import { SharedPdfProvider, useSharedPdf } from './PdfPageRenderer.js';
import {
    arePagesChanged,
    leaveOutPages,
    movePages,
    type PdfChangedPage,
    type PdfPageEdit,
    pagesOfFile,
    partsOf,
    shiftPages,
    startParts,
    toChangedPages,
    togglePartStarts,
    turnPages,
} from './pageEdits.js';
import { A4_ASPECT_RATIO } from './pageLayout.js';

/** The side of the square that a page is drawn in, in pixels (chosen: a heading can be read, and a row has several). */
const THUMBNAIL_SIZE = 144;

interface PdfPageEditorProps {
    /** The file, ready to be downloaded. */
    pdfUrl: string;
    /**
     * Gets the pages that the PDF should have, each time that they change. `undefined` when they are as in the file.
     * `parts` has the same pages by document, when there are to be several.
     */
    onChange: (pages: PdfChangedPage[] | undefined, parts?: PdfChangedPage[][]) => void;
    /** Gets how many pages the file has, once it is loaded. */
    onLoad?: (pageCount: number) => void;
    /** Whether the pages can be split into several documents. */
    canSplit?: boolean;
    /** While the change is being saved. */
    isDisabled?: boolean;
    className?: string;
}

/** The pages of a PDF, to put them in another order, turn them or leave some out. It changes no file by itself. */
export function PdfPageEditor(props: PdfPageEditorProps) {
    const { pdfUrl, onChange } = props;
    const latestOnChange = useRef(onChange);
    useLayoutEffect(() => {
        latestOnChange.current = onChange;
    });
    // What was changed in the file before is over at once, also when this one does not load.
    // biome-ignore lint/correctness/useExhaustiveDependencies: for each file
    useEffect(() => latestOnChange.current(undefined), [pdfUrl]);
    // Another file starts from nothing, also after one that could not be loaded.
    return <FileEditor key={props.pdfUrl} {...props} />;
}

function FileEditor({ pdfUrl, onLoad, ...props }: PdfPageEditorProps) {
    const [pageCount, setPageCount] = useState(0);
    const handleLoad = (count: number) => {
        setPageCount(count);
        onLoad?.(count);
    };
    return (
        // react-pdf puts a block around the pages: without it, only the grid scrolls.
        <div className={cn('flex min-h-0 flex-col *:contents', props.className)}>
            <SharedPdfProvider pdfUrl={pdfUrl} onLoadSuccess={handleLoad}>
                {() => pageCount > 0 && <PageGrid key={pageCount} pageCount={pageCount} {...props} />}
            </SharedPdfProvider>
        </div>
    );
}

interface Edited {
    pages: PdfPageEdit[];
    selected: ReadonlySet<number>;
}
const NONE: ReadonlySet<number> = new Set();

function PageGrid({
    pageCount,
    onChange,
    canSplit = false,
    isDisabled = false,
}: Omit<PdfPageEditorProps, 'pdfUrl' | 'onLoad'> & { pageCount: number }) {
    const { t, i18n } = useUITranslation();
    const [{ pages, selected }, setEdited] = useState<Edited>(() => ({
        pages: pagesOfFile(pageCount),
        selected: NONE,
    }));
    const [history, setHistory] = useState<PdfPageEdit[][]>([]);
    /** The page that the keyboard is on. */
    const [active, setActive] = useState(1);
    /**
     * The page that a range starts from, and what was selected before it: the range can get smaller again. A click moves
     * the focus before it tells that it is for a range.
     */
    const rangeStart = useRef({ page: 1, selected: NONE });
    const gridRef = useRef<HTMLDivElement>(null);
    const mustFocus = useRef(false);
    /** What a change did, for a screen reader: where the first page that it is about is now, and how it is turned. */
    const [told, setTold] = useState('');
    /** The pages being dragged, and where they would go: before or after the page at that index. */
    const [drag, setDrag] = useState<{
        page: number;
        pages: ReadonlySet<number>;
        to?: { index: number; isAfter: boolean };
    }>();

    const latestOnChange = useRef(onChange);
    useLayoutEffect(() => {
        latestOnChange.current = onChange;
    });
    const isChanged = arePagesChanged(pages, pageCount);
    useEffect(() => {
        const parts = partsOf(pages);
        if (!isChanged) latestOnChange.current(undefined);
        else if (parts.length === 1) latestOnChange.current(toChangedPages(pages));
        else latestOnChange.current(toChangedPages(pages), parts.map(toChangedPages));
    }, [pages, isChanged]);

    // The focus stays in the grid when the page that had it is left out or moves.
    // biome-ignore lint/correctness/useExhaustiveDependencies: once the page is drawn at its new place
    useLayoutEffect(() => {
        if (!mustFocus.current) return;
        mustFocus.current = false;
        gridRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
    }, [active, pages]);

    /** `part`: the number of the document that the page is in, when there are several. */
    const labelOf = ({ page, rotation }: PdfPageEdit, index: number, part?: number) => {
        return [
            t('pdf.pagePlace', { pageNumber: page, position: index + 1 }),
            rotation !== 0 && t('pdf.pageTurned', { degrees: rotation }),
            part !== undefined && t('pdf.documentNumber', { number: part }),
        ]
            .filter(Boolean)
            .join(', ');
    };
    const edit = (next: PdfPageEdit[], nextSelected = selected) => {
        const isSame = next.length === pages.length && next.every((item, i) => item === pages[i]);
        if (isDisabled || isSame) return;
        setHistory((before) => [...before, pages]);
        show(
            next,
            nextSelected,
            next.findIndex(({ page }) => nextSelected.has(page)),
        );
    };
    const show = (next: PdfPageEdit[], nextSelected: ReadonlySet<number>, toTell: number) => {
        setEdited({ pages: next, selected: nextSelected });
        const parts = partsOf(next);
        const part = parts.findIndex((items) => items.includes(next[toTell]));
        setTold(toTell < 0 ? '' : labelOf(next[toTell], toTell, parts.length > 1 ? part + 1 : undefined));
    };
    const select = (next: ReadonlySet<number>, from = { ...rangeStart.current, selected: next }) => {
        rangeStart.current = from;
        setEdited({ pages, selected: next });
        setTold('');
    };
    const undo = () => {
        const before = history[history.length - 1];
        if (!before) return;
        setHistory(history.slice(0, -1));
        // The first page that is not as it was, whatever is selected now.
        show(
            before,
            selected,
            before.findIndex((item, i) => item !== pages[i]),
        );
        // The button is then disabled.
        mustFocus.current = history.length === 1;
    };
    const canLeaveOut = selected.size > 0 && selected.size < pages.length;
    const leaveOut = () => {
        if (!canLeaveOut) return;
        // The keyboard goes on from the first page after those that are left out.
        const at = pages.findIndex(({ page }) => selected.has(page));
        const rest = leaveOutPages(pages, selected);
        const next = pages.slice(at).find(({ page }) => !selected.has(page)) ?? rest[rest.length - 1];
        setActive(next.page);
        rangeStart.current = { page: next.page, selected: NONE };
        mustFocus.current = true;
        edit(rest, NONE);
    };

    const choose = (page: number, isRange: boolean) => {
        setActive(page);
        if (isRange) {
            const next = new Set(rangeStart.current.selected);
            const [from, to] = [rangeStart.current.page, page]
                .map((number) => pages.findIndex((item) => item.page === number))
                .sort((a, b) => a - b);
            for (const item of pages.slice(from, to + 1)) next.add(item.page);
            select(next, rangeStart.current);
        } else {
            const next = new Set(selected);
            if (!next.delete(page)) next.add(page);
            select(next, { page, selected: next });
        }
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const index = Math.max(
            0,
            pages.findIndex(({ page }) => page === active),
        );
        const isRtl = getComputedStyle(event.currentTarget).direction === 'rtl';
        const steps: Record<string, () => number> = {
            ArrowLeft: () => index + (isRtl ? 1 : -1),
            ArrowRight: () => index + (isRtl ? -1 : 1),
            ArrowUp: () => inNextRow(event.currentTarget, index, -1),
            ArrowDown: () => inNextRow(event.currentTarget, index, 1),
            Home: () => 0,
            End: () => pages.length - 1,
        };
        const step = steps[event.key];
        if (step && !event.altKey && !event.metaKey && !event.ctrlKey) {
            const next = pages[step()];
            if (next) {
                if (event.shiftKey) {
                    choose(next.page, true);
                } else {
                    setActive(next.page);
                    rangeStart.current = { page: next.page, selected };
                }
                mustFocus.current = next.page !== active;
            }
        } else if (event.key === ' ' || event.key === 'Enter') {
            choose(active, event.shiftKey);
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
            leaveOut();
        } else if (event.key === 'a' && (event.metaKey || event.ctrlKey)) {
            select(new Set(pages.map(({ page }) => page)));
        } else if (event.key === 'Escape' && selected.size > 0) {
            select(NONE);
        } else {
            return;
        }
        event.preventDefault();
    };

    const dragOver = (event: DragEvent<HTMLElement>, index: number) => {
        if (!drag) return;
        const { left, width } = event.currentTarget.getBoundingClientRect();
        const isRtl = getComputedStyle(event.currentTarget).direction === 'rtl';
        const isAfter = event.clientX > left + width / 2 !== isRtl;
        if (index !== drag.to?.index || isAfter !== drag.to.isAfter) setDrag({ ...drag, to: { index, isAfter } });
    };
    const drop = (event: DragEvent<HTMLElement>) => {
        event.preventDefault();
        if (drag?.to) {
            setActive(drag.page);
            rangeStart.current = { page: drag.page, selected };
            const next = movePages(pages, drag.pages, drag.to.index, drag.to.isAfter);
            mustFocus.current = next.some((item, i) => item !== pages[i]);
            edit(next);
        }
        setDrag(undefined);
    };

    const number = new Intl.NumberFormat(i18n.language);
    const hasSelection = selected.size > 0;
    const isAll = selected.size === pages.length;
    const parts = partsOf(pages);
    const isSplit = parts.length > 1;
    /** The number of the document that each page is in, in the order of the list. */
    const partNumbers = parts.flatMap((items, i) => items.map(() => i + 1));
    /** Whether a document can start with one of the selected pages: the first one of all starts one anyway. */
    const canStartPart = pages.slice(1).some(({ page }) => selected.has(page));
    const tools = [
        { title: t('pdf.turnLeft'), icon: RotateCcw, run: () => edit(turnPages(pages, selected, 270)) },
        { title: t('pdf.turnRight'), icon: RotateCw, run: () => edit(turnPages(pages, selected, 90)) },
        { title: t('pdf.moveEarlier'), icon: ArrowLeft, run: () => edit(shiftPages(pages, selected, -1)) },
        { title: t('pdf.moveLater'), icon: ArrowRight, run: () => edit(shiftPages(pages, selected, 1)) },
    ];
    return (
        <>
            <div className="flex flex-wrap items-center gap-1 border-b border-border pb-2">
                {tools.map(({ title, icon: Icon, run }) => (
                    <Button
                        key={title}
                        variant="ghost"
                        size="sm"
                        title={title}
                        isDisabled={isDisabled || !hasSelection}
                        onClick={run}
                    >
                        <Icon
                            className={cn('size-4', (Icon === ArrowLeft || Icon === ArrowRight) && 'rtl:rotate-180')}
                        />
                    </Button>
                ))}
                <Button
                    variant="ghost"
                    size="sm"
                    title={t('pdf.leaveOut')}
                    isDisabled={isDisabled || !canLeaveOut}
                    onClick={leaveOut}
                >
                    <Trash2 className="size-4" />
                </Button>
                {canSplit && (
                    <Button
                        variant="ghost"
                        size="sm"
                        title={
                            canStartPart && startParts(pages, selected)
                                ? t('pdf.joinDocuments')
                                : t('pdf.startDocument')
                        }
                        isDisabled={isDisabled || !canStartPart}
                        onClick={() => edit(togglePartStarts(pages, selected))}
                    >
                        <Scissors className="size-4" />
                    </Button>
                )}
                <div className="mx-1 h-5 w-px bg-border" />
                <Button
                    variant="ghost"
                    size="sm"
                    title={t('pdf.undo')}
                    isDisabled={isDisabled || history.length === 0}
                    onClick={undo}
                >
                    <Undo2 className="size-4" />
                </Button>
                <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={isDisabled}
                    onClick={() => select(isAll ? NONE : new Set(pages.map(({ page }) => page)))}
                >
                    {isAll ? t('pdf.selectNoPage') : t('pdf.selectAllPages')}
                </Button>
                <div role="status" className="ms-auto text-sm text-muted">
                    {hasSelection
                        ? t('pdf.pagesSelected', { count: selected.size })
                        : isSplit
                          ? t('pdf.newDocuments', { count: parts.length })
                          : t('pdf.pagesInNewVersion', { count: pages.length })}
                </div>
                <div aria-live="polite" className="sr-only">
                    {told}
                </div>
            </div>
            <NearView>
                {(rootRef) => (
                    <div ref={rootRef} className="min-h-0 flex-1 overflow-y-auto bg-muted">
                        <div
                            ref={gridRef}
                            role="listbox"
                            tabIndex={-1}
                            aria-multiselectable
                            aria-orientation="horizontal"
                            aria-label={t('pdf.pagesToEdit')}
                            aria-disabled={isDisabled || undefined}
                            // The first Escape clears the selection; the next one is for what is around.
                            data-handles-escape={(hasSelection && !isDisabled) || undefined}
                            className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-y-3 p-3"
                            onKeyDown={isDisabled ? undefined : handleKeyDown}
                            // Also between the pages and after the last one: where the mark is.
                            onDragOver={(event) => {
                                if (!drag) return;
                                event.preventDefault();
                                event.dataTransfer.dropEffect = 'move';
                            }}
                            onDrop={drop}
                        >
                            {pages.map((item, index) => {
                                const { page, rotation } = item;
                                const isSelected = selected.has(page);
                                const part = partNumbers[index];
                                const dropSide = drag?.to?.index === index && (drag.to.isAfter ? 'end' : 'start');
                                return (
                                    <Fragment key={page}>
                                        {isSplit && (index === 0 || item.startsPart) && (
                                            // Each page tells its document.
                                            <div
                                                aria-hidden
                                                className="col-span-full flex items-center gap-2 px-2 text-sm font-medium not-first:mt-2"
                                            >
                                                {t('pdf.documentNumber', { number: part })}
                                                <span className="font-normal text-muted">
                                                    {t('pdf.pageCount', { count: parts[part - 1].length })}
                                                </span>
                                                <span className="h-px flex-1 bg-border" />
                                            </div>
                                        )}
                                        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the keys are handled by the list */}
                                        <div
                                            role="option"
                                            aria-selected={isSelected}
                                            aria-label={labelOf(item, index, isSplit ? part : undefined)}
                                            tabIndex={page === active ? 0 : -1}
                                            draggable={!isDisabled}
                                            onFocus={() => setActive(page)}
                                            onClick={(event) => !isDisabled && choose(page, event.shiftKey)}
                                            onDragStart={(event) => {
                                                event.dataTransfer.effectAllowed = 'move';
                                                // Firefox drags nothing without data.
                                                event.dataTransfer.setData('text/plain', String(page));
                                                setDrag({ page, pages: isSelected ? selected : new Set([page]) });
                                            }}
                                            onDragOver={(event) => dragOver(event, index)}
                                            onDragEnd={() => setDrag(undefined)}
                                            className={cn(
                                                'group relative flex cursor-pointer flex-col items-center gap-1 rounded-md p-2 outline-none select-none',
                                                'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                                                isDisabled && 'cursor-default opacity-60',
                                                drag?.pages.has(page) && 'opacity-40',
                                            )}
                                        >
                                            {/* Where the dragged pages would go: between this page and the one before or after it. */}
                                            {dropSide && (
                                                <span
                                                    className={cn(
                                                        DROP_MARK,
                                                        dropSide === 'end' ? 'inset-e-0' : 'inset-s-0',
                                                    )}
                                                />
                                            )}
                                            <div
                                                className={cn(
                                                    'relative flex items-center justify-center rounded-md border-2 border-transparent p-1',
                                                    isSelected ? 'border-info bg-info' : 'group-hover:border-border',
                                                )}
                                            >
                                                <PageThumbnail page={page} rotation={rotation} />
                                                {isSelected && (
                                                    <span className="absolute inset-e-1 top-1 rounded-full bg-primary p-0.5 text-primary">
                                                        <Check className="size-3.5" />
                                                    </span>
                                                )}
                                            </div>
                                            <span className={cn('text-xs', isSelected ? 'text-info' : 'text-muted')}>
                                                {number.format(index + 1)}
                                                {page !== index + 1 && ` (${t('pdf.wasPage', { pageNumber: page })})`}
                                            </span>
                                        </div>
                                    </Fragment>
                                );
                            })}
                        </div>
                    </div>
                )}
            </NearView>
        </>
    );
}

const DROP_MARK = 'pointer-events-none absolute inset-y-2 w-0.5 rounded-full bg-primary';

/** The index of the page above or below another one, or -1. The last row of a document can be a short one. */
function inNextRow(grid: HTMLElement, index: number, by: -1 | 1): number {
    const options = [...grid.querySelectorAll<HTMLElement>('[role="option"]')];
    const from = options[index];
    const places = options.map(({ offsetTop, offsetLeft }, i) => ({
        index: i,
        down: (offsetTop - from.offsetTop) * by,
        aside: Math.abs(offsetLeft - from.offsetLeft),
    }));
    const [nearest] = places.filter(({ down }) => down > 0).sort((a, b) => a.down - b.down || a.aside - b.aside);
    return nearest?.index ?? -1;
}

type Watch = (element: Element, onChange: (isNear: boolean) => void) => () => void;
const WatchContext = createContext<Watch | undefined>(undefined);

/** Tells what is inside whether it is near the view: only these pages are drawn, and a PDF can have thousands. */
function NearView({ children }: { children: (rootRef: (root: HTMLElement | null) => void) => React.ReactNode }) {
    const [root, setRoot] = useState<HTMLElement | null>(null);
    const watched = useMemo(() => new Map<Element, (isNear: boolean) => void>(), []);
    const [observer, setObserver] = useState<IntersectionObserver>();
    useEffect(() => {
        if (!root) return;
        const created = new IntersectionObserver(
            (entries) => {
                for (const { target, isIntersecting } of entries) watched.get(target)?.(isIntersecting);
            },
            // One view more on each side, as in the viewer. In pixels: a percentage would be one of the width.
            { root, rootMargin: `${root.clientHeight}px 0px` },
        );
        for (const element of watched.keys()) created.observe(element);
        setObserver(created);
        return () => created.disconnect();
    }, [root, watched]);
    const watch = useCallback<Watch>(
        (element, onChange) => {
            watched.set(element, onChange);
            observer?.observe(element);
            return () => {
                watched.delete(element);
                observer?.unobserve(element);
            };
        },
        [watched, observer],
    );
    return <WatchContext.Provider value={watch}>{children(setRoot)}</WatchContext.Provider>;
}

function PageThumbnail({ page, rotation }: { page: number; rotation: number }) {
    const { t } = useUITranslation();
    const watch = useContext(WatchContext);
    const ref = useRef<HTMLDivElement>(null);
    const [isNear, setIsNear] = useState(false);
    useEffect(() => (ref.current && watch ? watch(ref.current, setIsNear) : undefined), [watch]);
    const ratioOfFirst = useSharedPdf()?.pageDimensions?.aspectRatio ?? A4_ASPECT_RATIO;
    const [ownRatio, setOwnRatio] = useState<number>();
    const ratio = ownRatio ?? ratioOfFirst;
    const width = Math.round(THUMBNAIL_SIZE * Math.min(1, ratio));
    return (
        <div
            ref={ref}
            aria-hidden
            className="flex items-center justify-center"
            style={{ width: THUMBNAIL_SIZE, height: THUMBNAIL_SIZE }}
        >
            <div
                className="bg-white shadow-sm ring-1 ring-border transition-transform motion-reduce:transition-none"
                style={{ width, height: Math.round(width / ratio), transform: `rotate(${rotation}deg)` }}
            >
                {isNear && (
                    <Page
                        pageNumber={page}
                        width={width}
                        renderTextLayer={false}
                        renderAnnotationLayer={false}
                        loading={null}
                        error={t('pdf.failedToLoad')}
                        onLoadSuccess={({ originalWidth, originalHeight }) =>
                            setOwnRatio(originalWidth / originalHeight)
                        }
                    />
                )}
            </div>
        </div>
    );
}
