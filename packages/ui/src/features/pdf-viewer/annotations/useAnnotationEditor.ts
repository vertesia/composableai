import {
    displayedToPdf,
    type PdfPageGeometry,
    type PdfPoint,
    type PdfRect,
    pdfDisplayedSize,
    pdfToDisplayed,
} from '@vertesia/common';
import { errorMessage, useToast } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getEscapeTarget } from '../../../core/components/libs/dialogBehavior.js';
import {
    clientToDisplayed,
    displayedToClient,
    findAt,
    noteAt,
    quadsOf,
    shapeBetween,
    stampAt,
    twoPointToolOf,
} from './geometry.js';
import { nearestText, textRectsIn, wordsBetween, wordTextAt } from './pageText.js';
import type {
    PdfAnnotation,
    PdfAnnotationDrawing,
    PdfAnnotationShape,
    PdfAnnotations,
    PdfAnnotationTool,
} from './types.js';

/** The colors offered for an annotation. They are part of the document: the theme does not change them. */
export const ANNOTATION_COLORS = {
    yellow: '#ffd400',
    green: '#51cf66',
    blue: '#339af0',
    red: '#e03131',
} as const;

export const DEFAULT_COLORS: Record<PdfAnnotationShape['type'], string> = {
    highlight: ANNOTATION_COLORS.yellow,
    square: ANNOTATION_COLORS.red,
    circle: ANNOTATION_COLORS.red,
    line: ANNOTATION_COLORS.red,
    text: ANNOTATION_COLORS.yellow,
    freetext: ANNOTATION_COLORS.red,
    stamp: ANNOTATION_COLORS.red,
};

/** Whether the user writes a text right after placing it. */
export const isTextTool = (tool: PdfAnnotationTool | undefined) =>
    tool === 'text' || tool === 'freetext' || tool === 'stamp';

/** Whether an annotation shows its text on the page: it is nothing without one. */
export const showsText = ({ type }: PdfAnnotation['shape']) => type === 'freetext' || type === 'stamp';

/** The smallest side of what can be clicked, in CSS pixels: WCAG 2.2, criterion 2.5.8. */
const MIN_TARGET = 24;

/** The time for one more click, which selects a word, then its line, in milliseconds (chosen). */
const NEXT_CLICK_DELAY = 300;

/** A page on the screen. */
export interface ShownPage {
    /** Covers the page. */
    element: HTMLElement;
    /** The page as the file displays it. */
    geometry: PdfPageGeometry;
    /** The page as the user turned it. */
    turned: PdfPageGeometry;
}

export type DrawnAnnotation = PdfAnnotation & { shape: PdfAnnotationShape };

function isDrawn(annotation: PdfAnnotation): annotation is DrawnAnnotation {
    return !annotation.isOnEarlierFile && annotation.shape.type !== 'other';
}

/** Whether something is selected: an empty selection is where the user clicked last. */
function selectedRange(): Range | undefined {
    const selection = document.getSelection();
    return selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : undefined;
}

/** What the user is doing with the annotations of a PDF, for its tools, its pages and its list. */
export function useAnnotationEditor(
    annotations: PdfAnnotations | undefined,
    /** The viewer. */
    rootRef: RefObject<HTMLElement | null>,
    /** The part of it where the pages scroll. */
    scrollRef: RefObject<HTMLElement | null>,
) {
    const { t } = useUITranslation();
    const toast = useToast();
    const [tool, setTool] = useState<PdfAnnotationTool>();
    /** The annotation that gets another place, with the tool that draws it. */
    const [moving, setMoving] = useState<PdfAnnotation>();
    /** The first of the two points of a drawing or of a text. */
    const [anchor, setAnchor] = useState<{ page: number; point: PdfPoint }>();
    /** A note, a text box or a stamp that waits for its text. */
    const [draft, setDraft] = useState<PdfAnnotationDrawing>();
    const [saving, setSaving] = useState<PdfAnnotationDrawing[]>([]);
    /** The new place of an annotation until it is saved. */
    const [moved, setMoved] = useState<{ id: string; page: number; shape: PdfAnnotationShape }>();
    const [selectedId, setSelectedId] = useState<string>();
    const [editedId, setEditedId] = useState<string>();
    const [isListOpen, setIsListOpen] = useState(false);
    /** Read out by screen readers. */
    const [message, setMessage] = useState('');
    const pages = useRef(new Map<number, ShownPage>());
    /** The annotation that its page brings into view, once. */
    const toReveal = useRef<string>(undefined);
    const [, setRevealCount] = useState(0);
    /** The page whose surface gets the focus, once: where the tool starts. */
    const toFocus = useRef<number>(undefined);
    const listTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    useEffect(() => () => clearTimeout(listTimer.current), []);

    const items = annotations?.items;
    const drawn = useMemo(
        () => (items ?? []).filter(isDrawn).map((item) => (item.id === moved?.id ? { ...item, ...moved } : item)),
        [items, moved],
    );

    // The annotation may be gone, deleted here or by someone else.
    const isTextEdited = editedId !== undefined && items?.some(({ id }) => id === editedId) === true;
    const isWriting = draft !== undefined || isTextEdited;
    const isEditing = tool !== undefined || isWriting;
    const onEditingChange = annotations?.onEditingChange;
    useEffect(() => {
        if (!isEditing) return;
        onEditingChange?.(true);
        return () => onEditingChange?.(false);
    }, [isEditing, onEditingChange]);

    /** Whether it was saved. The user is told when it was not. */
    const save = async (action: () => Promise<unknown>) => {
        try {
            await action();
            return true;
        } catch (error: unknown) {
            toast({ title: t('pdf.annotationNotSaved'), description: errorMessage(error), status: 'error' });
            return false;
        }
    };

    const create = async (drawing: PdfAnnotationDrawing) => {
        if (!annotations) return false;
        setSaving((current) => [...current, drawing]);
        const isSaved = await save(async () => {
            const id = await annotations.onCreate(drawing);
            setMessage(t('pdf.annotationAdded'));
            if (isTextTool(drawing.shape.type)) setSelectedId(id);
        });
        setSaving((current) => current.filter((other) => other !== drawing));
        return isSaved;
    };

    const change = async (annotation: PdfAnnotation, changes: Partial<PdfAnnotationDrawing>) => {
        if (!annotations) return false;
        const { page = annotation.page, shape } = changes;
        const place = shape && { id: annotation.id, page, shape };
        if (place) setMoved(place);
        const isSaved = await save(async () => {
            await annotations.onChange(annotation, changes);
            setMessage(t('pdf.annotationChanged'));
        });
        if (place) setMoved((current) => (current === place ? undefined : current));
        return isSaved;
    };

    const stop = useCallback(() => {
        toFocus.current = undefined;
        setTool(undefined);
        setMoving(undefined);
        setAnchor(undefined);
    }, []);

    const start = (next: PdfAnnotationTool, annotation?: PdfAnnotation) => {
        stop();
        // The current page can be the next one, still below the view.
        toFocus.current = annotation?.page ?? mostVisible(pages.current, scrollRef.current);
        setTool(next);
        setMoving(annotation);
        setSelectedId(annotation?.id);
    };

    // What is moved may be gone, and the user may not add any more, as when the file was replaced.
    const canUseTool = moving ? items?.some(({ id }) => id === moving.id) === true : annotations?.canAdd === true;
    useEffect(() => {
        if (tool && !canUseTool) stop();
    }, [tool, canUseTool, stop]);

    /** Ends a drawing: the tool stays on for the next one, unless its text comes next. */
    const place = (drawing: PdfAnnotationDrawing) => {
        setAnchor(undefined);
        if (moving) {
            stop();
            void change(moving, { page: drawing.page, shape: drawing.shape });
        } else if (isTextTool(drawing.shape.type)) {
            stop();
            setDraft(drawing);
            setSelectedId(undefined);
            setIsListOpen(true);
        } else {
            void create(drawing);
        }
    };

    const placeShape = (page: number, shape: PdfAnnotationShape) =>
        place({ page, shape, color: DEFAULT_COLORS[shape.type] });

    /** Highlights a range that is on one page. Returns whether it is on any. */
    const highlight = (range: Range) => {
        // Also the text of a page that is not ready for annotations yet.
        const parts = [...(rootRef.current?.querySelectorAll('.textLayer') ?? [])].flatMap((textLayer) => {
            const rects = textRectsIn(range, textLayer);
            return rects.length > 0 ? [{ textLayer, rects }] : [];
        });
        // Only the text of the pages near the view is known: a part of a longer highlight would be left out.
        if (parts.length > 1) {
            toast({ title: t('pdf.onePageOnly'), status: 'warning' });
            document.getSelection()?.removeAllRanges();
            return true;
        }
        const [part] = parts;
        const found = [...pages.current].find(([, shown]) => part && textLayerOf(shown) === part.textLayer);
        if (!found) return false;
        const { rects } = part;
        const [page, shown] = found;
        const displayed = rects.map(
            ({ left, top, right, bottom }): PdfRect => [
                ...clientToDisplayed(shown, left, top),
                ...clientToDisplayed(shown, right, bottom),
            ],
        );
        placeShape(page, { type: 'highlight', quads: quadsOf(displayed, shown.turned, shown.geometry) });
        document.getSelection()?.removeAllRanges();
        return true;
    };

    const twoPointTool = twoPointToolOf(tool, moving !== undefined);

    /** A click with a tool, at a point of the window, or the same with the keyboard. */
    const addPoint = (page: number, x: number, y: number) => {
        const shown = pages.current.get(page);
        if (!shown || !tool) return;
        const { turned } = shown;
        const displayed = clientToDisplayed(shown, x, y);
        const point = displayedToPdf(displayed, turned);
        if (tool === 'text') {
            placeShape(page, noteAt(displayed, turned));
            return;
        }
        if (tool === 'stamp' && !twoPointTool) {
            placeShape(page, stampAt(displayed, turned));
            return;
        }
        if (twoPointTool) {
            if (anchor?.page !== page) {
                setAnchor({ page, point });
                setMessage(t('pdf.firstPointSet'));
                return;
            }
            const shape = shapeBetween(twoPointTool, pdfToDisplayed(anchor.point, turned), displayed, turned);
            if (shape) placeShape(page, shape);
            return;
        }
        const textLayer = textLayerOf(shown);
        const text = textLayer && nearestText(textLayer, x, y);
        // Found again: a zoom, a rotation or a scroll draws the text of the page again since the first point.
        const first =
            textLayer &&
            anchor?.page === page &&
            nearestText(textLayer, ...displayedToClient(shown, pdfToDisplayed(anchor.point, turned)));
        if (!text) {
            toast({ title: t('pdf.noTextToHighlight'), status: 'warning' });
        } else if (first) {
            highlight(wordsBetween(first, text));
        } else {
            setAnchor({ page, point });
            setMessage(t('pdf.firstPointSet'));
        }
    };

    /** Reads out where the crosshair is: the word there, or the place on the page. */
    const announce = (page: number, displayed: PdfPoint) => {
        const shown = pages.current.get(page);
        if (!shown) return;
        const textLayer = tool === 'highlight' && textLayerOf(shown);
        const text = textLayer && nearestText(textLayer, ...displayedToClient(shown, displayed));
        const { width, height } = pdfDisplayedSize(shown.turned);
        const [x, y] = [displayed[0] / width, displayed[1] / height].map((part) => Math.round(part * 100));
        setMessage(text ? wordTextAt(text) : t('pdf.pointAt', { x, y }));
    };

    const latest = useRef({ highlight, stop, hasAnchor: false });
    useEffect(() => {
        latest.current = { highlight, stop, hasAnchor: anchor !== undefined };
    });

    // Text selected while the tool is on. The selection can end outside the pages.
    useEffect(() => {
        if (tool !== 'highlight') return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const highlightSelection = () => {
            timer = undefined;
            const range = selectedRange();
            if (range) latest.current.highlight(range);
        };
        const onMouseDown = ({ detail: clickCount }: MouseEvent) => {
            if (timer === undefined) return;
            clearTimeout(timer);
            // The word stays selected until the third click selects its line. Another press starts something else.
            if (clickCount < 3) highlightSelection();
            timer = undefined;
        };
        const onMouseUp = ({ detail: clickCount }: MouseEvent) => {
            // After the click, which ends an earlier selection.
            timer = setTimeout(highlightSelection, clickCount === 2 ? NEXT_CLICK_DELAY : 0);
        };
        // Before the press changes the selection.
        document.addEventListener('mousedown', onMouseDown, true);
        document.addEventListener('mouseup', onMouseUp);
        return () => {
            clearTimeout(timer);
            document.removeEventListener('mousedown', onMouseDown, true);
            document.removeEventListener('mouseup', onMouseUp);
        };
    }, [tool]);

    // Escape goes one step back. It is used before the layer around the viewer sees it, which it would close.
    useEffect(() => {
        if (!tool) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || !isEscapeFor(rootRef.current, event)) return;
            event.preventDefault();
            if (latest.current.hasAnchor) setAnchor(undefined);
            else latest.current.stop();
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, [tool, rootRef]);

    return {
        annotations,
        drawn,
        tool,
        /** The tool, when it draws from one point to another. */
        twoPointTool,
        moving,
        anchor,
        draft,
        saving,
        isMoving: moved !== undefined,
        selectedId,
        editedId,
        isListOpen,
        /** Whether a text is being written: closing the list must not lose it. */
        isWriting,
        message,
        pages,
        scrollRef,
        toReveal,
        toFocus,
        setAnchor,
        setIsListOpen,
        /** Starts to edit the text of an annotation. One text is written at a time: not a new note too. */
        startEdit(id: string) {
            if (isTextTool(tool) && !moving) stop();
            // Nor does a page that is still to be drawn take the focus from it.
            toFocus.current = undefined;
            setEditedId(id);
        },
        /** Ends the edit of a text, unless another one has started since. */
        endEdit: (id: string) => setEditedId((current) => (current === id ? undefined : current)),
        start,
        stop,
        change,
        addPoint,
        announce,
        placeShape,
        /** Highlights the selected text, or turns the tool on or off when there is none. */
        toggleTool(next: PdfAnnotationTool) {
            const range = next === 'highlight' ? selectedRange() : undefined;
            if (range && highlight(range)) return;
            if (tool === next && !moving) stop();
            else start(next);
        },
        /** A click on a page. The other tools cover the page and get their clicks themselves. */
        clickPage(page: number, x: number, y: number) {
            const shown = pages.current.get(page);
            if (!shown) return;
            if (tool === 'highlight' && !selectedRange()) addPoint(page, x, y);
            if (tool) return;
            const { turned, element } = shown;
            const [unit] = clientToDisplayed(shown, element.getBoundingClientRect().left + 1, 0);
            const onPage = drawn.filter((item) => item.page === page);
            const hit = findAt(onPage, clientToDisplayed(shown, x, y), turned, MIN_TARGET * unit);
            setSelectedId(hit?.id);
            clearTimeout(listTimer.current);
            if (hit && !selectedRange()) listTimer.current = setTimeout(() => setIsListOpen(true), NEXT_CLICK_DELAY);
        },
        /** Selects an annotation from the list. */
        reveal(annotation: PdfAnnotation) {
            toReveal.current = annotation.id;
            // Also when it is the selected one, scrolled out of view.
            setRevealCount((count) => count + 1);
            setSelectedId(annotation.id);
        },
        /** Saves or drops what waits for its text. */
        async finishDraft(changes?: { text: string; color?: string }) {
            const isDone = !draft || !changes || (await create({ ...draft, ...changes }));
            if (isDone) setDraft(undefined);
            return isDone;
        },
        async remove(annotation: PdfAnnotation) {
            await annotations?.onDelete(annotation);
            setMessage(t('pdf.annotationDeleted'));
        },
    };
}

export type AnnotationEditor = ReturnType<typeof useAnnotationEditor>;

/** The page that takes the most of the view. */
function mostVisible(pages: Map<number, ShownPage>, scroller: HTMLElement | null): number | undefined {
    const view = scroller?.getBoundingClientRect();
    if (!view) return undefined;
    const heightOf = ({ element }: ShownPage) => {
        const { top, bottom } = element.getBoundingClientRect();
        return Math.min(bottom, view.bottom) - Math.max(top, view.top);
    };
    return [...pages].sort(([a, first], [b, second]) => heightOf(second) - heightOf(first) || a - b)[0]?.[0];
}

/**
 * Whether Escape was pressed on the page or in the viewer, and not in a field there that uses it. The viewer may be hidden
 * behind another view that stays mounted beside it.
 */
function isEscapeFor(root: HTMLElement | null, event: KeyboardEvent): boolean {
    const target = getEscapeTarget(event);
    if (!root || !(target instanceof Element) || root.checkVisibility?.() === false) return false;
    if (!root.contains(target)) return target.contains(root);
    const field = target.closest('[data-handles-escape]');
    return !field || !root.contains(field);
}

function textLayerOf({ element }: ShownPage): Element | null | undefined {
    return element.parentElement?.querySelector('.textLayer');
}
