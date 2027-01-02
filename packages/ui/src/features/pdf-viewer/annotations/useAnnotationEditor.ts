import {
    displayedToPdf,
    type PdfPageGeometry,
    type PdfPoint,
    pdfDisplayedSize,
    pdfToDisplayed,
} from '@vertesia/common';
import { errorMessage, useToast } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getEscapeTarget } from '../../../core/components/libs/dialogBehavior.js';
import type { PdfViewRotation } from '../pageLayout.js';
import { type AnnotationFilter, isFiltering, matcherOf, NO_FILTER } from './filter.js';
import {
    clientToDisplayed,
    displayedToClient,
    findAt,
    fitBetween,
    isMarkTool,
    isRedactionTool,
    isSketchTool,
    MAX_STROKES,
    type MarkTool,
    noteAt,
    quadsOf,
    shapeBetween,
    sketchOf,
    stampAt,
    strokeThrough,
    type TextPiece,
    turnPage,
    twoPointToolOf,
    wholePage,
} from './geometry.js';
import { nearestText, textIn, textRectsIn, wordsBetween, wordTextAt } from './pageText.js';
import type {
    PdfAnnotation,
    PdfAnnotationDrawing,
    PdfAnnotationMention,
    PdfAnnotationReply,
    PdfAnnotationShape,
    PdfAnnotations,
    PdfAnnotationTime,
    PdfAnnotationTool,
    PdfRedactionPattern,
    PdfRedactionSearch,
    PdfRedactionStatus,
} from './types.js';

/** The colors offered for an annotation. They are part of the document: the theme does not change them. */
export const ANNOTATION_COLORS = {
    yellow: '#ffd400',
    green: '#51cf66',
    blue: '#339af0',
    red: '#e03131',
} as const;

/** Of the words that a mark keeps, in characters. */
const MAX_QUOTE_LENGTH = 1000;

export const DEFAULT_COLORS: Record<PdfAnnotationDrawing['shape']['type'], string> = {
    highlight: ANNOTATION_COLORS.yellow,
    underline: ANNOTATION_COLORS.red,
    strikeout: ANNOTATION_COLORS.red,
    square: ANNOTATION_COLORS.red,
    circle: ANNOTATION_COLORS.red,
    line: ANNOTATION_COLORS.red,
    polyline: ANNOTATION_COLORS.red,
    polygon: ANNOTATION_COLORS.red,
    ink: ANNOTATION_COLORS.red,
    text: ANNOTATION_COLORS.yellow,
    freetext: ANNOTATION_COLORS.red,
    stamp: ANNOTATION_COLORS.red,
    'redact-text': ANNOTATION_COLORS.red,
    'redact-area': ANNOTATION_COLORS.red,
    moment: ANNOTATION_COLORS.yellow,
};

/** Whether the user writes a text right after placing it. */
export const isTextTool = (tool: PdfAnnotationTool | undefined) =>
    tool === 'text' || tool === 'freetext' || tool === 'stamp';

/** Whether an annotation shows its text on the page: it is nothing without one. */
export const showsText = ({ type }: PdfAnnotation['shape']) => type === 'freetext' || type === 'stamp';

/** Whether an annotation is nothing without a text. */
export const needsText = (shape: PdfAnnotation['shape']) => showsText(shape) || shape.type === 'moment';

/** The smallest side of what can be clicked, in CSS pixels: WCAG 2.2, criterion 2.5.8. */
const MIN_TARGET = 24;

/** How far the pointer may move in a click, in CSS pixels: the same as for the click that selects a page. */
export const MAX_CLICK_DISTANCE = 4;
/** How far apart two places of the crosshair are the same, in points: less than its smallest step. */
const SAME_PLACE = 0.5;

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
    /** How far the user turned it. */
    rotation: PdfViewRotation;
}

type PlaceOnPage = Pick<ShownPage, 'turned' | 'rotation'>;

/** What the user wrote in a form. */
export interface WrittenText {
    text: string;
    color?: string;
    mentions: PdfAnnotationMention[];
    time?: PdfAnnotationTime;
    /** Of a redaction mark. */
    reason?: string;
}

interface WrittenReply {
    annotationId: string;
    /** The reply that is changed, none for a new one. It stays with its text when someone deletes it meanwhile. */
    reply?: PdfAnnotationReply;
}

export type DrawnAnnotation = PdfAnnotation & { shape: PdfAnnotationShape };

function isDrawn(annotation: PdfAnnotation): annotation is DrawnAnnotation {
    return !annotation.isOnEarlierFile && !['other', 'moment'].includes(annotation.shape.type);
}

/** Whether something is selected: an empty selection is where the user clicked last. */
function selectedRange(): Range | undefined {
    const selection = document.getSelection();
    return selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : undefined;
}

/** For a video: what is drawn belongs to one of its pictures. */
export interface PicturesInTime {
    /** Whether the picture of this time is the one on the screen. */
    isShown: (time: PdfAnnotationTime | undefined) => boolean;
    /** Called when a tool starts, for a new drawing or to give `annotation` another place. */
    onStart: (annotation?: PdfAnnotation) => void;
    /** Of what is drawn with the tool. */
    getTime: () => PdfAnnotationTime | undefined;
}

/** What the user is doing with the annotations of a PDF, for its tools, its pages and its list. */
export function useAnnotationEditor(
    annotations: PdfAnnotations | undefined,
    /** The viewer. */
    rootRef: RefObject<HTMLElement | null>,
    /** The part of it where the pages scroll. */
    scrollRef: RefObject<HTMLElement | null>,
    /** The part of the viewer that is drawn elsewhere on the page. */
    headerContainer?: HTMLElement | null,
    inTime?: PicturesInTime,
) {
    const { t } = useUITranslation();
    const toast = useToast();
    const [tool, setTool] = useState<PdfAnnotationTool>();
    /** The annotation that gets another place, with the tool that draws it. */
    const [moving, setMoving] = useState<PdfAnnotation>();
    /** The first of the two points of a drawing or of a text. */
    const [anchor, setAnchor] = useState<{ page: number; point: PdfPoint }>();
    /** What is drawn so far with a tool that takes many steps: see `sketchOf`. */
    const [sketch, setSketch] = useState<{ page: number; steps: PdfPoint[][] }>();
    /** A note, a text box or a stamp that waits for its text. */
    const [draft, setDraft] = useState<PdfAnnotationDrawing>();
    const [saving, setSaving] = useState<PdfAnnotationDrawing[]>([]);
    /** The new place of an annotation until it is saved. */
    const [moved, setMoved] = useState<{ id: string; page: number; shape: PdfAnnotationShape }>();
    const [selectedId, setSelectedId] = useState<string>();
    /** The annotation whose text is edited, as it was shown last. */
    const [edited, setEdited] = useState<PdfAnnotation>();
    const editedId = edited?.id;
    /** Whether it is gone, and stays until the user closes its form. */
    const [isEditHeld, setIsEditHeld] = useState(false);
    const [writtenReply, setWrittenReply] = useState<WrittenReply>();
    /** Whether the open form has something that is not saved: no other one can replace it then. */
    const [isUnsaved, setIsUnsaved] = useState(false);
    // Who asked for the annotations wants to read them: the list opens with them.
    const [isListWanted, setIsListOpen] = useState(annotations?.visibility?.isShown ?? false);
    const isShown = annotations?.visibility?.isShown ?? true;
    const isListOpen = isShown && isListWanted && !annotations?.withoutList;
    const [showsResolved, setShowsResolved] = useState(false);
    /** What the user looks for among the annotations, not among the redaction marks: these are always on their page. */
    const [filter, setFilter] = useState(NO_FILTER);
    /** What the user added or worked on since: it stays in sight, whatever the filter of its list. */
    const [keptIds, setKeptIds] = useState<Record<ListName, readonly string[]>>({ annotations: [], redactions: [] });
    const keep = (id: string, isRedaction = false) => {
        const list = isRedaction ? 'redactions' : 'annotations';
        setKeptIds((kept) => (kept[list].includes(id) ? kept : { ...kept, [list]: [...kept[list], id] }));
    };
    /** When the user looks for something else in a list. What is being changed would go away once it is saved. */
    const forgetKept = (list: ListName) =>
        setKeptIds((kept) => ({
            ...kept,
            [list]: [editedId, writtenId, movingId, moved?.id].filter((id) => id !== undefined),
        }));
    /** Whether what the user adds is a draft. */
    const [addsDrafts, setAddsDrafts] = useState(false);
    /** Whether the list shows the redaction marks, or the annotations. */
    const [listsRedactions, setHasRedactionList] = useState(false);
    /** Whether the conversation with the agent is there in place of the redaction marks. */
    const [hasAgentView, setHasAgentView] = useState(false);
    const setListsRedactions = (isRedactions: boolean) => {
        setHasRedactionList(isRedactions);
        setHasAgentView(false);
    };
    const [hasAssistant, setHasAssistant] = useState(false);
    /** The redaction marks that the user rejected, until they ask an agent about them. */
    const [rejectedIds, setRejectedIds] = useState<readonly string[]>([]);
    /** The reason that new redaction marks get. */
    const [newReason, setNewReason] = useState('');
    /** How many of its fields the user sees. */
    const newReasonFields = useRef(0);
    const showNewReason = useCallback(() => {
        newReasonFields.current++;
        return () => {
            newReasonFields.current--;
        };
    }, []);
    /** Read out by screen readers, also when it is the same text again. */
    const [message, setLastMessage] = useState({ text: '', count: 0 });
    const setMessage = (text: string) => setLastMessage(({ count }) => ({ text, count: count + 1 }));
    const pages = useRef(new Map<number, ShownPage>());
    /** Each page that was on the screen, as the file displays it, also once it is too far from the view. */
    const geometries = useRef(new Map<number, PdfPageGeometry>());
    /** The pages in `geometries`. */
    const [measuredPages, setMeasuredPages] = useState<ReadonlySet<number>>(new Set());
    const setGeometry = useCallback((page: number, geometry: PdfPageGeometry) => {
        geometries.current.set(page, geometry);
        setMeasuredPages((current) => (current.has(page) ? current : new Set([...current, page])));
    }, []);
    /** Drops what the pointer is drawing, while it is pressed. */
    const cancelDrag = useRef<() => void>(undefined);
    /** Whether a finger was the last to press a page. */
    const isByFinger = useRef(false);
    /** The annotation that its page brings into view, once. */
    const toReveal = useRef<string>(undefined);
    const [revealCount, setRevealCount] = useState(0);
    /** The page whose surface gets the focus, once: where the tool starts. */
    const toFocus = useRef<number>(undefined);
    const listTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    useEffect(() => () => clearTimeout(listTimer.current), []);

    const items = annotations?.items;
    // One that is being worked on stays, also when someone else resolves it meanwhile.
    const writtenId = writtenReply?.annotationId;
    const movingId = moving?.id;
    // So does one that someone else deleted, with the text that is written on it, until the user closes the form.
    const liveEdit = edited && items?.find(({ id }) => id === editedId);
    if (liveEdit && liveEdit !== edited) setEdited(liveEdit);
    const holdsEdit = edited !== undefined && !liveEdit && (isEditHeld || isUnsaved);
    if (holdsEdit !== isEditHeld) setIsEditHeld(holdsEdit);
    const heldEdit = holdsEdit ? edited : undefined;
    /** Whether nothing else than redaction marks can be there: an empty list of annotations would only be in the way. */
    const hasOnlyRedactions =
        annotations?.redactions !== undefined &&
        !annotations.canAdd &&
        !annotations.onImport &&
        !heldEdit &&
        annotations.items.every(({ redaction }) => redaction);
    // Someone who works in that list stays there when another user adds an annotation. Those who can add one were only
    // waiting for the annotations to load.
    const [hadOnlyRedactions, setHadOnlyRedactions] = useState(hasOnlyRedactions);
    if (hadOnlyRedactions !== hasOnlyRedactions) {
        setHadOnlyRedactions(hasOnlyRedactions);
        if (hadOnlyRedactions && isListOpen && !annotations?.canAdd) setHasRedactionList(true);
    }
    const showsAgent =
        hasAgentView &&
        (listsRedactions || hasOnlyRedactions) &&
        annotations?.redactions?.renderAssistant !== undefined;
    const listed = useMemo(() => {
        const used = [editedId, writtenId, movingId];
        return [...(items ?? []), ...(heldEdit ? [heldEdit] : [])].filter(
            ({ id, isResolved }) => !isResolved || showsResolved || used.includes(id),
        );
    }, [items, heldEdit, showsResolved, editedId, writtenId, movingId]);
    const shown = useMemo(() => {
        if (!isFiltering(filter)) return listed;
        const used = [editedId, writtenId, movingId, ...keptIds.annotations];
        const isMatch = matcherOf(filter);
        return listed.filter((item) => item.redaction || used.includes(item.id) || isMatch(item));
    }, [listed, filter, keptIds, editedId, writtenId, movingId]);
    const isInTime = inTime?.isShown;
    /** Whether what the drawing is on is on the screen: always, except on a video. */
    const isOnScreen = useCallback(
        ({ time }: Pick<PdfAnnotationDrawing, 'time'>) => !isInTime || isInTime(time),
        [isInTime],
    );
    const drawn = useMemo(
        () =>
            shown
                .filter(isDrawn)
                .filter(isOnScreen)
                .map((item) => (item.id === moved?.id ? { ...item, ...moved } : item)),
        [shown, moved, isOnScreen],
    );

    // The annotation may be gone, deleted here or by someone else.
    const isTextEdited = editedId !== undefined && shown.some(({ id }) => id === editedId);
    const isReplyWritten = writtenId !== undefined && items?.some(({ id }) => id === writtenId) === true;
    const isWriting = draft !== undefined || isTextEdited || isReplyWritten;
    const isEditing = tool !== undefined || isWriting;
    const onEditingChange = annotations?.onEditingChange;
    useEffect(() => {
        if (!isEditing) return;
        onEditingChange?.(true);
        return () => onEditingChange?.(false);
    }, [isEditing, onEditingChange]);

    /** Whether it was saved. The user is told when it was not. */
    const save = async (action: () => Promise<unknown>, title = t('pdf.annotationNotSaved')) => {
        try {
            await action();
            return true;
        } catch (error: unknown) {
            toast({ title, description: errorMessage(error), status: 'error' });
            return false;
        }
    };

    const create = async (drawing: PdfAnnotationDrawing) => {
        if (!annotations) return false;
        const { type } = drawing.shape;
        const isRedaction = type !== 'moment' && isRedactionTool(type);
        setSaving((current) => [...current, drawing]);
        const isSaved = await save(
            async () => {
                const isDraft = !isRedaction && addsDrafts && annotations.onPublish !== undefined;
                const id = await annotations.onCreate(isDraft ? { ...drawing, isDraft } : drawing);
                setMessage(isRedaction ? t('pdf.redactionAdded') : t('pdf.annotationAdded'));
                keep(id, isRedaction);
                if (type === 'moment' || isTextTool(type)) setSelectedId(id);
            },
            isRedaction ? t('pdf.redactionNotSaved') : undefined,
        );
        setSaving((current) => current.filter((other) => other !== drawing));
        return isSaved;
    };

    const change = async (annotation: PdfAnnotation, changes: Partial<PdfAnnotationDrawing>) => {
        if (!annotations) return false;
        const { page = annotation.page, shape } = changes;
        const place = shape && shape.type !== 'moment' ? { id: annotation.id, page, shape } : undefined;
        if (place) setMoved(place);
        const isRedaction = annotation.redaction !== undefined;
        keep(annotation.id, isRedaction);
        const isSaved = await save(
            async () => {
                await annotations.onChange(annotation, changes);
                setMessage(isRedaction ? t('pdf.redactionChanged') : t('pdf.annotationChanged'));
            },
            isRedaction ? t('pdf.redactionNotSaved') : undefined,
        );
        if (place) setMoved((current) => (current === place ? undefined : current));
        return isSaved;
    };

    const stop = useCallback(() => {
        toFocus.current = undefined;
        setTool(undefined);
        setMoving(undefined);
        setAnchor(undefined);
        setSketch(undefined);
    }, []);

    /** Closes the form that is open. It has no changes: see `isUnsaved`. */
    const closeForm = () => {
        setDraft(undefined);
        setEdited(undefined);
        setWrittenReply(undefined);
    };

    const start = (next: PdfAnnotationTool, annotation?: PdfAnnotation) => {
        finish();
        if (isTextTool(next) && !annotation) closeForm();
        inTime?.onStart(annotation);
        // The current page can be the next one, still below the view.
        toFocus.current = annotation?.page ?? mostVisible(pages.current, scrollRef.current);
        setTool(next);
        setMoving(annotation);
        if (annotation) keep(annotation.id, annotation.redaction !== undefined);
        setSelectedId(annotation?.id);
    };

    // What is moved may be gone, and the user may not add any more, as when the file was replaced.
    const canAdd = isRedactionTool(tool) ? annotations?.redactions?.canAdd : annotations?.canAdd;
    const canUseTool = moving ? items?.some(({ id }) => id === moving.id) === true : canAdd === true;
    useEffect(() => {
        if (tool && !canUseTool) stop();
    }, [tool, canUseTool, stop]);

    /** Asks for the text of something new, in the list. */
    const startDraft = (drawing: PdfAnnotationDrawing) => {
        stop();
        setDraft(drawing);
        setSelectedId(undefined);
        // Its form is in this list.
        setListsRedactions(false);
        setIsListOpen(true);
    };

    /** Ends a drawing: the tool stays on for the next one, unless its text comes next. */
    const place = (drawing: PdfAnnotationDrawing & { shape: PdfAnnotationShape }) => {
        const { type } = drawing.shape;
        // Text that is still selected can be marked while another tool draws.
        if (!isMarkTool(type) || tool === type) {
            setAnchor(undefined);
            setSketch(undefined);
        }
        // A mark does not replace what is moved, unless it is of the same type.
        if (moving && (!isMarkTool(type) || moving.shape.type === type)) {
            stop();
            const { page, shape, quote } = drawing;
            void change(moving, quote ? { page, shape, quote } : { page, shape });
        } else if (isTextTool(type)) {
            startDraft(drawing);
        } else {
            void create(drawing);
        }
    };

    const newRedaction = (page: number, shape: PdfAnnotationShape) => ({
        page,
        shape,
        // Not one that is left from a field that is gone.
        reason: (newReasonFields.current > 0 && newReason.trim()) || undefined,
    });

    const placeShape = (page: number, shape: PdfAnnotationShape, quote?: string) => {
        if (isRedactionTool(shape.type)) return place(newRedaction(page, shape));
        const time = inTime?.getTime();
        const color = DEFAULT_COLORS[shape.type];
        place({ page, shape, color, ...(quote ? { quote } : {}), ...(time ? { time } : {}) });
    };

    /** Saves what is drawn so far, if it is something. */
    const placeSketch = () => {
        const shape = sketch && isSketchTool(tool) && sketchOf(tool, sketch.steps);
        // Another place of an annotation is given at once: until then, it keeps the one that it has.
        if (shape && !moving) placeShape(sketch.page, shape);
    };

    /** Ends the use of a tool, without losing what is drawn. */
    const finish = () => {
        placeSketch();
        stop();
    };

    /** The next point of a line, or the next stroke of a drawing. */
    const addStep = (page: number, step: PdfPoint[]) => {
        if (sketch?.page !== page) placeSketch();
        const steps = [...(sketch?.page === page ? sketch.steps : []), step];
        if (tool === 'ink' && steps.length === MAX_STROKES) placeShape(page, { type: 'ink', strokes: steps });
        else setSketch({ page, steps });
        return steps.length;
    };

    /** Marks a range that is on one page. Returns whether it is on any. */
    const mark = (type: MarkTool, range: Range) => {
        // Also the text of a page that is not ready for annotations yet.
        const parts = [...(rootRef.current?.querySelectorAll('.textLayer') ?? [])].flatMap((textLayer) => {
            const rects = textRectsIn(range, textLayer);
            return rects.length > 0 ? [{ textLayer, rects }] : [];
        });
        // Only the text of the pages near the view is known: a part of a longer mark would be left out.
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
            ({ rect: { left, top, right, bottom }, uprightRotation }): TextPiece => ({
                rect: [...clientToDisplayed(shown, left, top), ...clientToDisplayed(shown, right, bottom)],
                uprightRotation,
            }),
        );
        const quote = textIn(range, part.textLayer).slice(0, MAX_QUOTE_LENGTH).trim();
        placeShape(page, { type, quads: quadsOf(displayed, shown.turned) }, quote);
        document.getSelection()?.removeAllRanges();
        return true;
    };
    /** The text that a finger selected to mark it with this tool: the browser sends no event of a mouse for it. */
    const rangeToMark = () => (isMarkTool(tool) && isByFinger.current ? selectedRange() : undefined);
    const markSelected = () => {
        const range = rangeToMark();
        if (!range || !isMarkTool(tool)) return false;
        return mark(tool, range);
    };

    const twoPointTool = twoPointToolOf(tool, moving !== undefined);
    const movedShape = moving?.shape;
    /** What is drawn from one displayed point to another, with a tool that needs only these. */
    const drawBetween = twoPointTool
        ? (a: PdfPoint, b: PdfPoint, { turned }: PlaceOnPage) => shapeBetween(twoPointTool, a, b, turned)
        : // It is not drawn again to be moved.
          movedShape?.type === 'ink'
          ? (a: PdfPoint, b: PdfPoint, { turned, rotation }: PlaceOnPage) => {
                const from = geometries.current.get(moving?.page ?? 0);
                return fitBetween(movedShape, a, b, turned, from && turnPage(from, rotation));
            }
          : undefined;

    /** A click with a tool, at a point of the window, or the same with the keyboard. */
    const addPoint = (page: number, x: number, y: number, isTyped = false) => {
        const shown = pages.current.get(page);
        if (!shown || !tool) return;
        const { turned } = shown;
        const displayed = clientToDisplayed(shown, x, y);
        const point = displayedToPdf(displayed, turned);
        if (tool === 'text') {
            placeShape(page, noteAt(displayed, turned));
            return;
        }
        if (tool === 'stamp' && !drawBetween) {
            placeShape(page, stampAt(displayed, turned));
            return;
        }
        if (drawBetween) {
            if (anchor?.page !== page) {
                setAnchor({ page, point });
                setMessage(t('pdf.firstPointSet'));
                return;
            }
            const shape = drawBetween(pdfToDisplayed(anchor.point, turned), displayed, shown);
            if (shape) placeShape(page, shape);
            return;
        }
        if (isSketchTool(tool)) {
            const steps = sketch?.page === page ? sketch.steps : [];
            const isAt = ([other]: PdfPoint[], distance: number) => {
                const [otherX, otherY] = pdfToDisplayed(other, turned);
                const slack = isTyped ? SAME_PLACE : distance * unitOf(shown);
                return Math.hypot(otherX - displayed[0], otherY - displayed[1]) <= slack;
            };
            const isEnd =
                (steps.length > 0 && isAt(steps[steps.length - 1], MAX_CLICK_DISTANCE)) ||
                (tool === 'polygon' && steps.length > 2 && isAt(steps[0], MIN_TARGET / 2));
            // Dots can be close to each other. With the keyboard, another one at the same place would not be seen.
            if (isEnd && (tool !== 'ink' || isTyped)) {
                const shape = tool !== 'ink' && sketchOf(tool, steps);
                if (shape) placeShape(page, shape);
                return;
            }
            const number = addStep(page, strokeThrough([displayed], turned));
            setMessage(tool === 'ink' ? t('pdf.dotDrawn') : t('pdf.pointSet', { number }));
            return;
        }
        if (!isMarkTool(tool)) return;
        const textLayer = textLayerOf(shown);
        const text = textLayer && nearestText(textLayer, x, y);
        // Found again: a zoom, a rotation or a scroll draws the text of the page again since the first point.
        const first =
            textLayer &&
            anchor?.page === page &&
            nearestText(textLayer, ...displayedToClient(shown, pdfToDisplayed(anchor.point, turned)));
        if (!text) {
            toast({ title: t('pdf.noText'), status: 'warning' });
        } else if (first) {
            mark(tool, wordsBetween(first, text));
        } else {
            setAnchor({ page, point });
            setMessage(t('pdf.firstPointSet'));
        }
    };

    /** Reads out where the crosshair is: the word there, or the place on the page. */
    const announce = (page: number, displayed: PdfPoint) => {
        const shown = pages.current.get(page);
        if (!shown) return;
        const textLayer = isMarkTool(tool) && textLayerOf(shown);
        const text = textLayer && nearestText(textLayer, ...displayedToClient(shown, displayed));
        const { width, height } = pdfDisplayedSize(shown.turned);
        const [x, y] = [displayed[0] / width, displayed[1] / height].map((part) => Math.round(part * 100));
        setMessage(text ? wordTextAt(text) : t('pdf.pointAt', { x, y }));
    };

    /** Undoes the last step of what is being drawn. Returns whether there was one. */
    const stepBack = () => {
        setAnchor(undefined);
        const steps = sketch?.steps.slice(0, -1);
        setSketch(sketch && steps?.length ? { ...sketch, steps } : undefined);
        return anchor !== undefined || sketch !== undefined;
    };

    const latest = useRef({ mark, stop, stepBack });
    useEffect(() => {
        latest.current = { mark, stop, stepBack };
    });

    // Text selected while the tool is on. The selection can end outside the pages.
    useEffect(() => {
        if (!isMarkTool(tool)) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const markSelection = () => {
            timer = undefined;
            const range = selectedRange();
            if (range) latest.current.mark(tool, range);
        };
        const onMouseDown = ({ detail: clickCount }: MouseEvent) => {
            if (timer === undefined) return;
            clearTimeout(timer);
            // The word stays selected until the third click selects its line. Another press starts something else.
            if (clickCount < 3) markSelection();
            timer = undefined;
        };
        const onMouseUp = ({ detail: clickCount }: MouseEvent) => {
            // After the click, which ends an earlier selection.
            timer = setTimeout(markSelection, clickCount === 2 ? NEXT_CLICK_DELAY : 0);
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
            if (event.key !== 'Escape' || !isEscapeFor(rootRef.current, headerContainer, event)) return;
            event.preventDefault();
            if (cancelDrag.current) cancelDrag.current();
            else if (!latest.current.stepBack()) latest.current.stop();
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, [tool, rootRef, headerContainer]);

    /** One text is written at a time: not a new note too. */
    const startWriting = () => {
        closeForm();
        if (isTextTool(tool) && !moving) stop();
        // Nor does a page that is still to be drawn take the focus from it.
        toFocus.current = undefined;
    };

    const endEdit = (id: string) => setEdited((current) => (current?.id === id ? undefined : current));

    /** Ends the writing of a reply, unless another one has started since. */
    const endReply = (annotationId: string, replyId?: string) =>
        setWrittenReply((current) =>
            current?.annotationId === annotationId && current.reply?.id === replyId ? undefined : current,
        );

    /** Shows the list that has an annotation. */
    const listOf = ({ redaction }: PdfAnnotation) => setListsRedactions(redaction !== undefined);

    /** Starts to edit the text of an annotation. */
    const startEdit = (annotation: PdfAnnotation) => {
        startWriting();
        listOf(annotation);
        keep(annotation.id, annotation.redaction !== undefined);
        setEdited(annotation);
    };

    /** Selects an annotation from the list. */
    const reveal = (annotation: PdfAnnotation) => {
        toReveal.current = annotation.id;
        // Also when it is the selected one, scrolled out of view.
        setRevealCount((count) => count + 1);
        setSelectedId(annotation.id);
    };

    /** What is drawn at a point of the window. */
    const annotationAt = (page: number, x: number, y: number) => {
        const shown = pages.current.get(page);
        if (!shown) return undefined;
        const onPage = drawn.filter((item) => item.page === page);
        return findAt(onPage, clientToDisplayed(shown, x, y), shown.turned, MIN_TARGET * unitOf(shown));
    };

    return {
        annotations,
        annotationAt,
        /** Whether the annotations are on the pages, with their tools. */
        isShown,
        show(isWanted: boolean) {
            if (isWanted) setIsListOpen(true);
            else {
                finish();
                clearTimeout(listTimer.current);
            }
            annotations?.visibility?.onChange(isWanted);
        },
        /** Another one each time that an annotation is revealed, also the selected one again. */
        revealCount,
        /** The annotations that can be in the list: those that are resolved only when the user asks for them. */
        listed,
        /** Those of them that have what the user looks for. */
        shown,
        filter,
        setFilter(next: AnnotationFilter) {
            setFilter(next);
            forgetKept('annotations');
        },
        /** Whether the user added or changed this redaction mark since they looked for something else in the list. */
        isMarkKept: (id: string) => keptIds.redactions.includes(id),
        forgetKeptMarks: () => forgetKept('redactions'),
        showsResolved,
        setShowsResolved,
        addsDrafts,
        setAddsDrafts,
        listsRedactions: hasOnlyRedactions || (listsRedactions && annotations?.redactions !== undefined),
        hasOnlyRedactions,
        setListsRedactions,
        /** Whether the conversation with the agent is shown. The marks count as listed then: it is about them. */
        showsAgent,
        showAgent() {
            setHasRedactionList(true);
            setHasAgentView(true);
        },
        rejectedIds,
        forgetRejected: () => setRejectedIds([]),
        newReason,
        setNewReason,
        /** For a field of {@link newReason} that appears. Returns what to call when it goes. */
        showNewReason,
        writtenReply,
        /** Those that are on the screen or, on the pages of a document, those that can be drawn. */
        drawn,
        isOnScreen,
        tool,
        drawBetween,
        moving,
        anchor,
        sketch,
        draft,
        saving,
        isMoving: moved !== undefined,
        selectedId,
        editedId,
        isListOpen,
        /** Whether the conversation with the agent was opened: it stays from then on, also while it is hidden. */
        hasAssistant: hasAssistant && annotations?.redactions?.renderAssistant !== undefined,
        setHasAssistant,
        /** Whether the form of a text is open. */
        isWriting,
        // Not once the form is closed: the button that opened it gets the focus back.
        isUnsaved: isWriting && isUnsaved,
        setIsUnsaved,
        message,
        pages,
        setGeometry,
        cancelDrag,
        isByFinger,
        hasTextToMark: () => rangeToMark() !== undefined,
        scrollRef,
        toReveal,
        toFocus,
        setIsListOpen,
        startEdit,
        /** Ends the edit of a text, unless another one has started since. */
        endEdit,
        /** Starts to write a reply, or to edit one. */
        startReply(annotationId: string, reply?: PdfAnnotationReply) {
            // Its form is open already, and knows whether the reply was a draft then.
            if (reply && writtenReply?.reply?.id === reply.id) return;
            startWriting();
            keep(annotationId);
            setWrittenReply({ annotationId, reply });
        },
        endReply,
        /** Saves a new reply, or another text of `reply`. Returns whether it was saved. */
        saveReply: (annotation: PdfAnnotation, { text, mentions }: WrittenText, reply?: PdfAnnotationReply) =>
            save(async () => {
                // What was written for a draft is not for everyone to read, unless the user edits what they published.
                if (writtenReply?.reply?.isDraft && reply && !reply.isDraft)
                    throw new Error(t('pdf.replyNoLongerDraft'));
                if (reply) await annotations?.onChangeReply?.(annotation, reply, text, mentions);
                else await annotations?.onReply?.(annotation, text, mentions);
                setMessage(reply ? t('pdf.replyChanged') : t('pdf.replyAdded'));
            }, t('pdf.replyNotSaved')),
        async removeReply(annotation: PdfAnnotation, reply: PdfAnnotationReply) {
            await annotations?.onDeleteReply?.(annotation, reply);
            endReply(annotation.id, reply.id);
            setMessage(t('pdf.replyDeleted'));
        },
        publish: (annotation: PdfAnnotation) =>
            save(async () => {
                await annotations?.onPublish?.(annotation);
                setMessage(t('pdf.annotationPublished'));
            }),
        publishReply: (annotation: PdfAnnotation, reply: PdfAnnotationReply) =>
            save(async () => {
                await annotations?.onPublishReply?.(annotation, reply);
                setMessage(t('pdf.replyPublished'));
            }, t('pdf.replyNotSaved')),
        /** Returns whether it was saved. */
        resolve: (annotation: PdfAnnotation, isResolved: boolean) =>
            save(async () => {
                await annotations?.onResolve?.(annotation, isResolved);
                setMessage(isResolved ? t('pdf.annotationResolved') : t('pdf.annotationReopened'));
            }),
        /** Asks a user to deal with it, or nobody any more. */
        assign: (annotation: PdfAnnotation, user?: string) =>
            save(async () => {
                // It stays in the list, also when the user looks for those of someone.
                keep(annotation.id);
                await annotations?.onAssign?.(annotation, user);
                setMessage(user ? t('pdf.annotationAssigned') : t('pdf.annotationUnassigned'));
            }, t('pdf.notAssigned')),
        /** Returns whether it was saved. */
        decide: (marks: PdfAnnotation[], status: Exclude<PdfRedactionStatus, 'withdrawn'>) =>
            save(async () => {
                await annotations?.redactions?.onDecide?.(marks, status);
                if (status === 'rejected')
                    setRejectedIds((current) => [...new Set([...current, ...marks.map(({ id }) => id)])]);
                const isRestored = marks.every(({ redaction }) => redaction?.status === 'withdrawn');
                const messages = {
                    accepted: t('pdf.redactionAccepted'),
                    rejected: t('pdf.redactionRejected'),
                    proposed: isRestored ? t('pdf.redactionProposedAgain') : t('pdf.redactionUndecided'),
                };
                setMessage(marks.length === 1 ? messages[status] : `${messages[status]} (${marks.length})`);
            }, t('pdf.redactionNotSaved')),
        /** Looks for what to redact. Its marks get the reason of the new ones. Returns whether it started. */
        startSearch: (search: {
            terms: string[];
            patterns: PdfRedactionPattern[];
            instruction?: string;
            policy?: string;
        }) =>
            save(async () => {
                await annotations?.redactions?.searches?.onStart?.({
                    ...search,
                    reason: newReason.trim() || undefined,
                });
            }, t('pdf.searchNotStarted')),
        stopSearch: (search: PdfRedactionSearch) =>
            save(async () => {
                await annotations?.redactions?.searches?.onStop?.(search);
            }, t('pdf.searchNotStopped')),
        /** Whether the size of a page is known, which its redaction needs. */
        canMarkPage: (page: number) => measuredPages.has(page),
        /** Marks all of a page to be redacted. What is being drawn or moved goes on. */
        markPage(page: number) {
            const geometry = geometries.current.get(page);
            if (geometry) void create(newRedaction(page, wholePage(geometry)));
        },
        start,
        stop,
        /** Ends the use of a tool, for the user. */
        finish() {
            markSelected();
            finish();
        },
        change,
        addPoint,
        addStep,
        announce,
        placeShape,
        /** Starts a comment on a moment or a part of a video or a sound. */
        startComment(time: PdfAnnotationTime) {
            finish();
            closeForm();
            startDraft({ page: 1, shape: { type: 'moment' }, time, color: DEFAULT_COLORS.moment });
        },
        /** Marks the selected text, or turns the tool on or off when there is none. */
        toggleTool(next: PdfAnnotationTool) {
            if (isRedactionTool(next)) {
                // It says that the marks remove nothing, and has the mark that the user makes.
                setListsRedactions(true);
                setIsListOpen(true);
            }
            // What was selected with another tool is for that one.
            const isMarked = markSelected();
            const range = selectedRange();
            if (!isMarked && range && isMarkTool(next) && mark(next, range)) return;
            if (tool === next && !moving) finish();
            else start(next);
        },
        /** A click on a page. The other tools cover the page and get their clicks themselves. */
        clickPage(page: number, x: number, y: number, clickCount: number) {
            if (!pages.current.has(page) || !isShown) return;
            if (isMarkTool(tool) && !selectedRange()) addPoint(page, x, y);
            if (tool) return;
            const hit = annotationAt(page, x, y);
            setSelectedId(hit?.id);
            // The user can tell the agent about the mark that they choose, while they see the conversation.
            const staysWithAgent = showsAgent && isListOpen && hit?.redaction;
            if (hit && !(isWriting && isUnsaved) && !staysWithAgent) listOf(hit);
            clearTimeout(listTimer.current);
            if (clickCount === 2 && hit?.canEdit && !(isWriting && isUnsaved)) {
                // The word under it is not what the user wants.
                document.getSelection()?.removeAllRanges();
                setIsListOpen(true);
                startEdit(hit);
                return;
            }
            if (hit && !selectedRange()) listTimer.current = setTimeout(() => setIsListOpen(true), NEXT_CLICK_DELAY);
        },
        reveal,
        /** Shows an annotation that the user follows a link to. */
        open(annotation: PdfAnnotation) {
            if (!isShown) annotations?.visibility?.onChange(true);
            setIsListOpen(true);
            if (annotation.isResolved) setShowsResolved(true);
            keep(annotation.id, annotation.redaction !== undefined);
            listOf(annotation);
            reveal(annotation);
        },
        /** Saves or drops what waits for its text. */
        async finishDraft(changes?: WrittenText) {
            const isDone = !draft || !changes || (await create({ ...draft, ...changes }));
            if (isDone) setDraft(undefined);
            return isDone;
        },
        async remove(annotation: PdfAnnotation) {
            await annotations?.onDelete(annotation);
            endEdit(annotation.id);
            setMessage(annotation.redaction ? t('pdf.redactionDeleted') : t('pdf.annotationDeleted'));
        },
    };
}

export type AnnotationEditor = ReturnType<typeof useAnnotationEditor>;

/** Each list has its own filter. */
type ListName = 'annotations' | 'redactions';

/** The size of a CSS pixel on a page, in points. */
const unitOf = (shown: ShownPage) => clientToDisplayed(shown, shown.element.getBoundingClientRect().left + 1, 0)[0];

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
function isEscapeFor(
    root: HTMLElement | null,
    headerContainer: HTMLElement | null | undefined,
    event: KeyboardEvent,
): boolean {
    const target = getEscapeTarget(event);
    if (!root || !(target instanceof Element) || root.checkVisibility?.() === false) return false;
    const part = [root, headerContainer].find((element) => element?.contains(target));
    if (!part) return target.contains(root);
    const field = target.closest('[data-handles-escape]');
    return !field || !part.contains(field);
}

function textLayerOf({ element }: ShownPage): Element | null | undefined {
    return element.parentElement?.querySelector('.textLayer');
}
