import {
    displayedToPdf,
    type PdfPageGeometry,
    type PdfPoint,
    pdfDisplayedSize,
    pdfRectToDisplayed,
    pdfToDisplayed,
} from '@vertesia/common';
import { cn } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import {
    type CSSProperties,
    type KeyboardEvent,
    type MouseEvent,
    type PointerEvent,
    useContext,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
} from 'react';
import type { PdfViewRotation } from '../pageLayout.js';
import { AnnotationHoverCard } from './AnnotationHoverCard.js';
import {
    clampPoint,
    clientToDisplayed,
    displayedBounds,
    displayedQuad,
    displayedRotation,
    handlesOf,
    isLined,
    isMark,
    isMarkTool,
    isSketchTool,
    markLineOf,
    moveShape,
    type ShapeHandle,
    strokesOf,
    strokeThrough,
    turnPage,
} from './geometry.js';
import { outlineOf, PictureContext } from './picture.js';
import type { PdfAnnotation, PdfAnnotationDrawing, PdfAnnotationShape } from './types.js';
import {
    type AnnotationEditor,
    DEFAULT_COLORS,
    type DrawnAnnotation,
    MAX_CLICK_DISTANCE,
} from './useAnnotationEditor.js';

/** How far an arrow key moves the crosshair, in points, and with Shift (chosen). */
const STEP = 10;
const FINE_STEP = 1;
/** Width of the part of a border that takes the pointer, in CSS pixels (chosen). */
const BORDER_TARGET = 12;
/** Width of the lines, in points (chosen). */
const LINE_WIDTH = 2;
/** What shows of the outline on each side of a line, in points (chosen). */
const OUTLINE_WIDTH = 1;
/** Width of an underline and of a strikethrough, in points: thinner, so that small text stays readable (chosen). */
const MARK_LINE_WIDTH = 1;
/** Size of the text of a text box, in points: a common size of printed text (chosen). */
const FONT_SIZE = 12;
/** The part of a stamp that its text can take, by its width and by its height (chosen). */
const STAMP_TEXT = [0.88, 0.7];

/** What helps to draw. The pages stay white in the dark theme, whose colors would be too light on them. */
const PAGE_INK = '#1d4ed8';

const ARROWS: Record<string, PdfPoint> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
};

interface AnnotationLayerProps {
    editor: AnnotationEditor;
    pageNumber: number;
    /** The page as the file displays it. */
    geometry: PdfPageGeometry;
    /** How far the user turned it. */
    rotation: PdfViewRotation;
    /** Its width on the screen, in CSS pixels. */
    pageWidth: number;
    /** Its place in the element around it, in CSS pixels. All of that element when absent. */
    box?: { left: number; top: number; width: number; height: number };
    /** The height at its bottom where a selected annotation leaves the pointer to what is below, in CSS pixels. */
    controlsHeight?: number;
}

/** The annotations of a page, drawn over it, and what a tool needs to draw there. */
export function AnnotationLayer({
    editor,
    pageNumber,
    geometry,
    rotation,
    pageWidth,
    box,
    controlsHeight = 0,
}: AnnotationLayerProps) {
    const layerRef = useRef<HTMLDivElement>(null);
    const turned = useMemo(() => turnPage(geometry, rotation), [geometry, rotation]);
    const { width, height } = pdfDisplayedSize(turned);
    const unit = width / pageWidth;
    const { pages, setGeometry, toReveal, tool, anchor, sketch, selectedId } = editor;

    useEffect(() => {
        const element = layerRef.current;
        const shown = pages.current;
        if (!element) return;
        shown.set(pageNumber, { element, geometry, turned, rotation });
        setGeometry(pageNumber, geometry);
        return () => {
            shown.delete(pageNumber);
        };
    }, [pages, setGeometry, pageNumber, geometry, turned, rotation]);

    const drawn = editor.drawn.filter(({ page }) => page === pageNumber);
    const unsaved = [...editor.saving, ...(editor.draft ? [editor.draft] : [])].filter(
        (drawing): drawing is PdfAnnotationDrawing & { shape: PdfAnnotationShape } =>
            drawing.page === pageNumber && drawing.shape.type !== 'moment' && editor.isOnScreen(drawing),
    );
    const selected = drawn.find(({ id }) => id === selectedId);

    // Chosen in the list: its page is there by now, and it may be out of view on it.
    const selectedRef = useRef<SVGRectElement>(null);
    useEffect(() => {
        if (!selected || toReveal.current !== selected.id) return;
        toReveal.current = undefined;
        selectedRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });

    return (
        <div ref={layerRef} className={cn('pointer-events-none absolute', !box && 'inset-0')} style={box}>
            {/* The list of annotations says the same to screen readers, and does all that can be done here. */}
            {[true, false].map((isHighlight) => (
                <svg
                    key={String(isHighlight)}
                    aria-hidden="true"
                    viewBox={`0 0 ${width} ${height}`}
                    preserveAspectRatio="none"
                    className="absolute inset-0 size-full"
                    // The text under a highlight stays black. The others stay visible on a dark part of the page.
                    style={isHighlight ? { mixBlendMode: 'multiply' } : undefined}
                >
                    {[...drawn, ...unsaved].map(
                        (drawing, index) =>
                            (drawing.shape.type === 'highlight') === isHighlight && (
                                <Shape key={index} drawing={drawing} turned={turned} />
                            ),
                    )}
                </svg>
            ))}
            {selected && (
                <Selection
                    key={selected.id}
                    editor={editor}
                    annotation={selected}
                    turned={turned}
                    unit={unit}
                    controlsHeight={controlsHeight}
                    layerRef={layerRef}
                    outlineRef={selectedRef}
                />
            )}
            {!tool && (
                <AnnotationHoverCard
                    // Closed by a zoom or a turn, which move what it is about.
                    key={`card-${rotation}-${pageWidth}`}
                    editor={editor}
                    pageNumber={pageNumber}
                    layerRef={layerRef}
                />
            )}
            {tool && (
                <DrawingSurface
                    // The crosshair starts again on a page that is turned.
                    key={`draw-${tool}-${rotation}`}
                    editor={editor}
                    pageNumber={pageNumber}
                    turned={turned}
                    rotation={rotation}
                    unit={unit}
                    layerRef={layerRef}
                    anchor={anchor?.page === pageNumber ? pdfToDisplayed(anchor.point, turned) : undefined}
                    steps={sketch?.page === pageNumber ? sketch.steps : []}
                />
            )}
        </div>
    );
}

const pathOf = (...line: Parameters<typeof strokesOf>) =>
    strokesOf(...line)
        .map((stroke) => `M${stroke.join('L')}`)
        .join('');

/** How a redaction mark looks. What it marks stays readable: it is not removed. */
const REDACTION_LOOKS = {
    proposed: { fill: DEFAULT_COLORS['redact-area'], fillOpacity: 0.12, stroke: DEFAULT_COLORS['redact-area'] },
    accepted: { fill: '#000', fillOpacity: 0.3, stroke: '#000' },
    rejected: { fill: 'none', stroke: '#6b7280', strokeDasharray: '3 3' },
    withdrawn: { fill: 'none', stroke: '#6b7280', strokeDasharray: '1 3' },
} as const;

interface ShapeProps {
    drawing: { shape: PdfAnnotationShape } & Pick<PdfAnnotation, 'color' | 'text' | 'fill' | 'redaction'>;
    turned: PdfPageGeometry;
}

/** A page is white. On a picture, whose color can be any, each line has an outline, and a text box has a background. */
function Shape({ drawing, turned }: ShapeProps) {
    const isPicture = useContext(PictureContext);
    if (!isPicture) return <PlainShape drawing={drawing} turned={turned} />;
    const { shape, color = DEFAULT_COLORS[shape.type], fill } = drawing;
    const outline = outlineOf(color);
    return (
        <>
            {/* A note has a border of its own. */}
            {shape.type !== 'text' && (
                <PlainShape
                    drawing={{ ...drawing, color: outline }}
                    turned={turned}
                    lineWidth={LINE_WIDTH + 2 * OUTLINE_WIDTH}
                />
            )}
            <PlainShape drawing={{ ...drawing, fill: fill ?? outline }} turned={turned} />
        </>
    );
}

function PlainShape({
    drawing: { shape, color = DEFAULT_COLORS[shape.type], fill, text, redaction },
    turned,
    lineWidth = LINE_WIDTH,
}: ShapeProps & { lineWidth?: number }) {
    const redactionLook = { ...REDACTION_LOOKS[redaction?.status ?? 'proposed'], strokeWidth: 1.5 };
    if (shape.type === 'redact-text') {
        return shape.quads.map((quad) => (
            <polygon key={quad.join()} points={displayedQuad(quad, turned).join(' ')} {...redactionLook} />
        ));
    }
    if (shape.type === 'redact-area') {
        const [x0, y0, x1, y1] = pdfRectToDisplayed(shape.rect, turned);
        return <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} {...redactionLook} />;
    }
    if (isMark(shape)) {
        const { type, quads } = shape;
        if (type === 'highlight') {
            return quads.map((quad) => (
                <polygon
                    key={quad.join()}
                    points={displayedQuad(quad, turned).join(' ')}
                    fill={color}
                    fillOpacity={0.5}
                />
            ));
        }
        const lines = quads.map((quad) => `M${markLineOf(type, quad, turned).join('L')}`);
        return <path d={lines.join('')} fill="none" stroke={color} strokeWidth={MARK_LINE_WIDTH} />;
    }
    if (isLined(shape)) {
        return (
            <path
                d={pathOf(shape, turned)}
                fill="none"
                stroke={color}
                strokeWidth={lineWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        );
    }
    const [x0, y0, x1, y1] = pdfRectToDisplayed(shape.rect, turned);
    if (shape.type === 'freetext' || shape.type === 'stamp') {
        const angle = displayedRotation(shape.rotation, turned);
        const [w, h] = angle % 180 === 0 ? [x1 - x0, y1 - y0] : [y1 - y0, x1 - x0];
        // Around the middle, then as if the text were upright.
        const transform = `translate(${(x0 + x1) / 2} ${(y0 + y1) / 2}) rotate(${angle}) translate(${w / -2} ${h / -2})`;
        return (
            <g transform={transform}>
                {shape.type === 'freetext' ? (
                    <TextBox width={w} height={h} color={color} fill={fill} text={text} lineWidth={lineWidth - 1} />
                ) : (
                    <StampMark width={w} height={h} color={color} text={text} lineWidth={lineWidth} />
                )}
            </g>
        );
    }
    if (shape.type === 'circle') {
        return (
            <ellipse
                cx={(x0 + x1) / 2}
                cy={(y0 + y1) / 2}
                rx={(x1 - x0) / 2}
                ry={(y1 - y0) / 2}
                fill="none"
                stroke={color}
                strokeWidth={lineWidth}
            />
        );
    }
    if (shape.type === 'square') {
        return (
            <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill="none" stroke={color} strokeWidth={lineWidth} />
        );
    }
    // A sheet with lines of text, in a square of 20.
    return (
        <g transform={`translate(${x0} ${y0}) scale(${(x1 - x0) / 20} ${(y1 - y0) / 20})`}>
            <path d="M2 2h16v12h-8l-4 4v-4H2z" fill={color} stroke="#000" strokeWidth={1.5} strokeLinejoin="round" />
            <path d="M5 6h10M5 10h7" stroke="#000" strokeWidth={1.5} />
        </g>
    );
}

interface WrittenProps {
    width: number;
    height: number;
    color: string;
    text?: string;
    lineWidth: number;
}

/** Text that does not fit is cut, as PDF readers do. The list has all of it. */
function TextBox({ width, height, color, fill = 'none', text, lineWidth }: WrittenProps & Pick<PdfAnnotation, 'fill'>) {
    return (
        <>
            <rect width={width} height={height} fill={fill} stroke={color} strokeWidth={lineWidth} />
            <foreignObject width={width} height={height}>
                <div
                    dir="auto"
                    className="size-full select-none overflow-hidden whitespace-pre-wrap wrap-anywhere"
                    // In points of the page, not in the sizes of the theme.
                    style={{
                        color,
                        padding: 3,
                        fontFamily: 'Helvetica, Arial, sans-serif',
                        fontSize: FONT_SIZE,
                        lineHeight: 1.2,
                    }}
                >
                    {text}
                </div>
            </foreignObject>
        </>
    );
}

const STAMP_FONT = 'Helvetica, Arial, sans-serif';

/** The size and the length of a text of one line that fits in a stamp, in points. */
function fitStamp(text: string, width: number, height: number) {
    // Measured without the page, which may be hidden: the length grows with the size.
    const context = document.createElement('canvas').getContext('2d');
    if (context) context.font = `bold 100px ${STAMP_FONT}`;
    const length = context?.measureText(text).width || 1;
    const size = Math.min((width * STAMP_TEXT[0] * 100) / length, height * STAMP_TEXT[1]);
    return { size, length: (length * size) / 100 };
}

/** One line of text, as large as fits in its frame. */
function StampMark({ width, height, color, text, lineWidth }: WrittenProps) {
    const { size, length } = useMemo(() => fitStamp(text ?? '', width, height), [text, width, height]);
    return (
        <>
            <rect
                x={1}
                y={1}
                width={Math.max(0, width - 2)}
                height={Math.max(0, height - 2)}
                rx={4}
                fill="none"
                stroke={color}
                strokeWidth={lineWidth}
            />
            <text
                x={width / 2}
                y={height / 2}
                fill={color}
                // Of the outline: the text itself has no border.
                stroke={lineWidth > LINE_WIDTH ? color : undefined}
                strokeWidth={lineWidth - LINE_WIDTH}
                strokeLinejoin="round"
                fontFamily={STAMP_FONT}
                fontWeight="bold"
                fontSize={size}
                textAnchor="middle"
                dominantBaseline="central"
                // Also when the user sets a wider spacing of the text.
                textLength={text ? length : undefined}
                lengthAdjust="spacingAndGlyphs"
                // The direction of the text itself, not of the interface.
                style={{ unicodeBidi: 'plaintext' }}
            >
                {text}
            </text>
        </>
    );
}

interface SelectionProps {
    editor: AnnotationEditor;
    annotation: DrawnAnnotation;
    turned: PdfPageGeometry;
    /** The size of a CSS pixel on the page. */
    unit: number;
    controlsHeight: number;
    layerRef: React.RefObject<HTMLDivElement | null>;
    outlineRef: React.RefObject<SVGRectElement | null>;
}

/** The radius of what takes the pointer around a handle, in CSS pixels: 24 across (WCAG 2.5.8). */
const HANDLE_TARGET = 12;

const CURSORS = { nwse: 'cursor-nwse-resize', nesw: 'cursor-nesw-resize' };

/**
 * Keeps the page still while one finger moves on an element. Two scroll or zoom, and the browser then cancels what the
 * first one started. `touch-action` cannot say this: Safari gives no scroll to two fingers without one for one finger,
 * and Chrome does not apply it to the line of a drawing. React only adds listeners that cannot prevent a scroll.
 */
function keepStillForOneFinger(element: Element | null) {
    if (!element) return;
    const prevent = (event: TouchEvent) => {
        if (event.touches.length === 1 && event.cancelable) event.preventDefault();
    };
    const listener = prevent as EventListener;
    element.addEventListener('touchmove', listener, { passive: false });
    return () => element.removeEventListener('touchmove', listener);
}

/** The outline of the selected annotation, and what the pointer drags to move or resize it. */
function Selection({ editor, annotation, turned, unit, controlsHeight, layerRef, outlineRef }: SelectionProps) {
    const { width, height } = pdfDisplayedSize(turned);
    const { shape } = annotation;
    const isPicture = useContext(PictureContext);
    const clipId = useId();
    const [dragged, setDragged] = useState<PdfAnnotationShape>();
    /**
     * `annotation` is the one that the user took: see `movedOf`. `shape` is the last place: a quick drag ends before
     * `dragged` is rendered.
     */
    const drag = useRef<{
        pointerId: number;
        annotation: DrawnAnnotation;
        from: PdfPoint;
        handle?: ShapeHandle;
        shape?: PdfAnnotationShape;
    }>(undefined);
    /**
     * What is moved, which someone else can change before the user lets go. Of a redaction mark, the host refuses a change
     * that starts from an older one. Another annotation moves as it is now.
     */
    const movedOf = (taken: DrawnAnnotation) => (taken.redaction ? taken : annotation);
    const moveTo = (event: PointerEvent): PdfAnnotationShape | undefined => {
        if (!drag.current) return undefined;
        const { annotation: taken, from, handle, shape: last } = drag.current;
        const to = pointOf(event);
        const isClick = !last && Math.hypot(to[0] - from[0], to[1] - from[1]) <= MAX_CLICK_DISTANCE * unit;
        if (isClick) return undefined;
        const next = handle
            ? handle.dragTo(to)
            : moveShape(movedOf(taken).shape, [to[0] - from[0], to[1] - from[1]], turned);
        // Too small: the last place that was not.
        if (next) drag.current.shape = next;
        return drag.current.shape;
    };

    const canDrag = annotation.canEdit && !isMark(shape) && !editor.tool && !editor.isMoving;
    const shown = dragged ?? shape;
    const [x0, y0, x1, y1] = displayedBounds(shown, turned);

    const pointOf = ({ clientX, clientY }: PointerEvent): PdfPoint =>
        layerRef.current ? clientToDisplayed({ element: layerRef.current, turned }, clientX, clientY) : [0, 0];
    /** @param handle What is dragged. None to move the whole. */
    const handlers = (handle?: ShapeHandle) => ({
        onPointerDown: (event: PointerEvent<SVGElement>) => {
            // One finger drags: a second one changes nothing.
            if (event.button !== 0 || drag.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            const from = pointOf(event);
            const distanceTo = ({ at }: ShapeHandle) => Math.hypot(at[0] - from[0], at[1] - from[1]);
            // The nearest one: on a flat shape, their targets cover each other.
            const nearest = handle && handles.reduce((a, b) => (distanceTo(b) < distanceTo(a) ? b : a));
            drag.current = { pointerId: event.pointerId, annotation, from, handle: nearest };
        },
        onPointerMove: (event: PointerEvent<SVGElement>) => {
            if (drag.current?.pointerId === event.pointerId) setDragged(moveTo(event));
        },
        onPointerUp: (event: PointerEvent<SVGElement>) => {
            if (drag.current?.pointerId !== event.pointerId) return;
            const place = moveTo(event);
            const { annotation: taken } = drag.current;
            drag.current = undefined;
            setDragged(undefined);
            if (place) void editor.change(movedOf(taken), { shape: place });
        },
        onPointerCancel: (event: PointerEvent<SVGElement>) => {
            if (drag.current?.pointerId !== event.pointerId) return;
            drag.current = undefined;
            setDragged(undefined);
        },
        // A click on a handle is not one on the page, which can have nothing at the corner of an oval.
        ...(handle && { onClick: (event: MouseEvent) => event.stopPropagation() }),
    });

    const margin = 3 * unit;
    const box = { x: x0 - margin, y: y0 - margin, width: x1 - x0 + 2 * margin, height: y1 - y0 + 2 * margin };
    const handles = canDrag ? handlesOf(shown, turned) : [];
    /** Where the pointer takes a handle: further out on a small shape, so that a part of it is left to move the whole. */
    const targetOf = ({ at: [x, y] }: ShapeHandle) => {
        const [centerX, centerY] = [0, 1].map(
            (axis) => handles.reduce((sum, { at }) => sum + at[axis], 0) / handles.length,
        );
        // A point of a line can be in the middle of the others.
        const distance = Math.hypot(x - centerX, y - centerY) || 1;
        const beyond = (HANDLE_TARGET + BORDER_TARGET / 2) * unit - distance;
        // The handle itself stays in its target.
        const scale = 1 + Math.min(Math.max(0, beyond), (HANDLE_TARGET - 2) * unit) / distance;
        return { cx: centerX + (x - centerX) * scale, cy: centerY + (y - centerY) * scale };
    };
    /** What moves the whole: along the line that is drawn, or all of it where it covers the page. */
    const mover = {
        ...handlers(),
        'data-drag': 'move',
        className: 'cursor-move',
        fill: 'transparent',
        stroke: 'transparent',
        strokeWidth: BORDER_TARGET * unit,
        // Also around a dot, which has no length.
        strokeLinecap: 'round' as const,
        // The text inside a rectangle or an oval can still be selected.
        pointerEvents: isLined(shape) || ['square', 'circle', 'redact-area'].includes(shape.type) ? 'stroke' : 'all',
    };
    return (
        <svg
            ref={keepStillForOneFinger}
            aria-hidden="true"
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="absolute inset-0 size-full"
        >
            {dragged && <Shape drawing={{ ...annotation, shape: dragged }} turned={turned} />}
            {isPicture && <rect {...box} fill="none" stroke="#fff" strokeWidth={2.5 * unit} />}
            <rect
                ref={outlineRef}
                {...box}
                fill="none"
                stroke={PAGE_INK}
                strokeWidth={1.5 * unit}
                strokeDasharray={4 * unit}
            />
            {/* Not with the events of a pointer: a finger tells where it is only once it is down. A drag goes on there. */}
            {controlsHeight > 0 && (
                <clipPath id={clipId}>
                    <rect width={width} height={Math.max(0, height - controlsHeight * unit)} />
                </clipPath>
            )}
            <g clipPath={controlsHeight > 0 ? `url(#${clipId})` : undefined}>
                {canDrag && isLined(shown) && <path {...mover} d={pathOf(shown, turned)} />}
                {canDrag && shown.type === 'circle' && (
                    <ellipse {...mover} cx={(x0 + x1) / 2} cy={(y0 + y1) / 2} rx={(x1 - x0) / 2} ry={(y1 - y0) / 2} />
                )}
                {canDrag && !isLined(shown) && shown.type !== 'circle' && <rect {...mover} {...box} />}
                {handles.map((handle, index) => (
                    <g
                        key={index}
                        {...handlers(handle)}
                        data-drag="resize"
                        className={`pointer-events-auto touch-none ${handle.direction ? CURSORS[handle.direction] : 'cursor-move'}`}
                    >
                        <circle {...targetOf(handle)} r={HANDLE_TARGET * unit} fill="transparent" />
                        <circle
                            cx={handle.at[0]}
                            cy={handle.at[1]}
                            r={5 * unit}
                            pointerEvents="none"
                            fill="#fff"
                            stroke={PAGE_INK}
                            strokeWidth={1.5 * unit}
                        />
                    </g>
                ))}
            </g>
        </svg>
    );
}

interface DrawingSurfaceProps {
    editor: AnnotationEditor;
    pageNumber: number;
    turned: PdfPageGeometry;
    /** How far the user turned it. */
    rotation: PdfViewRotation;
    /** The size of a CSS pixel on the page. */
    unit: number;
    layerRef: React.RefObject<HTMLDivElement | null>;
    /** The first of two points, as displayed. */
    anchor?: PdfPoint;
    /** What is drawn so far on the page with a tool that takes many steps, in PDF space. */
    steps: PdfPoint[][];
}

/**
 * Takes what a tool draws on a page: by dragging, with single clicks, or with a crosshair that the arrow keys move. To
 * mark text, the pointer goes through it to the text.
 */
function DrawingSurface({ editor, pageNumber, turned, rotation, unit, layerRef, anchor, steps }: DrawingSurfaceProps) {
    const { t } = useUITranslation();
    const isPicture = useContext(PictureContext);
    const { width, height } = pdfDisplayedSize(turned);
    const { tool, drawBetween, addPoint, cancelDrag } = editor;
    const isFreehand = tool === 'ink' && !drawBetween;
    const surfaceRef = useRef<HTMLDivElement>(null);
    const crosshairRef = useRef<SVGCircleElement>(null);
    const helpId = useId();
    const isDragged = drawBetween !== undefined || isFreehand;
    // Not with a tool that only takes taps: one finger then scrolls, and one that shakes a little still taps.
    useEffect(() => (isDragged ? keepStillForOneFinger(surfaceRef.current) : undefined), [isDragged]);
    /** Where the keyboard is. */
    const [crosshair, setCrosshair] = useState<PdfPoint>();
    const [pointer, setPointer] = useState<PdfPoint>();
    const [dragStart, setDragStart] = useState<PdfPoint>();
    const pressed = useRef<{ pointerId: number; at: PdfPoint }>(undefined);
    const hasDragged = useRef(false);
    /** The displayed points of the stroke that the pointer draws. */
    const [stroke, setStroke] = useState<PdfPoint[]>([]);
    const strokeRef = useRef<PdfPoint[]>([]);

    const endDrag = () => {
        // Another page can have the pointer that draws.
        if (!pressed.current) return;
        pressed.current = undefined;
        cancelDrag.current = undefined;
        setDragStart(undefined);
        setStroke([]);
    };
    // The page can go away under the pointer, as when it is turned.
    useEffect(
        () => () => {
            if (pressed.current) cancelDrag.current = undefined;
        },
        [cancelDrag],
    );

    // Once, where the tool starts: a page that is drawn later does not take the focus from the list or a field.
    const { toFocus } = editor;
    useEffect(() => {
        if (toFocus.current !== pageNumber) return;
        toFocus.current = undefined;
        surfaceRef.current?.focus({ preventScroll: true });
    });

    // biome-ignore lint/correctness/useExhaustiveDependencies: the crosshair stays in view when it moves
    useEffect(() => {
        crosshairRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [crosshair]);

    const isCovering = !isMarkTool(tool);
    const pointOf = (event: { clientX: number; clientY: number }): PdfPoint =>
        layerRef.current
            ? clientToDisplayed({ element: layerRef.current, turned }, event.clientX, event.clientY)
            : [0, 0];

    /** Whether it is not the pointer that draws. */
    const isOtherPointer = ({ pointerId }: PointerEvent) =>
        pressed.current !== undefined && pressed.current.pointerId !== pointerId;

    /** Whether the pointer has moved too far for a click since it was pressed. */
    const isDrag = ([x, y]: PdfPoint) => {
        const start = pressed.current?.at;
        if (start && Math.hypot(x - start[0], y - start[1]) > MAX_CLICK_DISTANCE * unit) hasDragged.current = true;
        return start !== undefined && hasDragged.current;
    };

    /** The middle of what is seen of the page. */
    const middle = (): PdfPoint => {
        const box = layerRef.current?.getBoundingClientRect();
        const view = editor.scrollRef.current?.getBoundingClientRect();
        if (!box || !view) return [width / 2, height / 2];
        const clientX = (Math.max(box.left, view.left) + Math.min(box.right, view.right)) / 2;
        const clientY = (Math.max(box.top, view.top) + Math.min(box.bottom, view.bottom)) / 2;
        return clampPoint(pointOf({ clientX, clientY }), turned);
    };

    const showCrosshair = (point: PdfPoint) => {
        setCrosshair(point);
        setPointer(undefined);
        editor.announce(pageNumber, point);
    };

    const onKeyDown = (event: KeyboardEvent) => {
        const arrow = ARROWS[event.key];
        if (arrow) {
            const [x, y] = crosshair ?? middle();
            const step = event.shiftKey ? FINE_STEP : STEP;
            // The first key only shows it.
            showCrosshair(crosshair ? clampPoint([x + arrow[0] * step, y + arrow[1] * step], turned) : [x, y]);
        } else if (event.key === 'Enter' || event.key === ' ') {
            const box = layerRef.current?.getBoundingClientRect();
            if (event.repeat) {
                // A key that is held down sets one point: the same point again would end the lines.
            } else if (crosshair && box) {
                setPointer(undefined);
                addPoint(
                    pageNumber,
                    box.left + (crosshair[0] / width) * box.width,
                    box.top + (crosshair[1] / height) * box.height,
                    true,
                );
            } else showCrosshair(middle());
        } else return;
        event.preventDefault();
    };

    const from = dragStart ?? anchor;
    const to = pointer ?? crosshair;
    const preview = (): PdfAnnotationShape | undefined => {
        if (drawBetween) return from && to && drawBetween(from, to, { turned, rotation });
        const toPdf = (point: PdfPoint) => displayedToPdf(point, turned);
        if (isFreehand && stroke.length > 0) return { type: 'ink', strokes: [...steps, stroke.map(toPdf)] };
        if (!isSketchTool(tool) || steps.length === 0) return undefined;
        if (tool === 'ink') return { type: 'ink', strokes: steps };
        return { type: tool, points: [...steps.flat(), ...(to ? [toPdf(to)] : [])] };
    };
    const shape = preview();
    /** Where a click ends a line: at its last point, or at the first one to close it. */
    const ends = isFreehand
        ? []
        : [...steps.slice(-1), ...(tool === 'polygon' && steps.length > 2 ? [steps[0]] : [])].flat();

    return (
        <div
            ref={surfaceRef}
            role="application"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys draw on it
            tabIndex={0}
            aria-label={isPicture ? t('pdf.drawOnPicture') : t('pdf.drawOnPage', { pageNumber })}
            aria-describedby={helpId}
            className={
                isCovering
                    ? 'pointer-events-auto absolute inset-0 cursor-crosshair touch-manipulation outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
                    : 'absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
            }
            // Its focus ring is on the page too.
            style={{ '--tw-ring-color': PAGE_INK } as CSSProperties}
            onKeyDown={onKeyDown}
            onPointerDown={(event) => {
                // One finger draws: a second one changes nothing, also on another page.
                if (cancelDrag.current) return;
                hasDragged.current = false;
                // The pointer draws from now on.
                setCrosshair(undefined);
                if (!isDragged || event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                pressed.current = { pointerId: event.pointerId, at: pointOf(event) };
                strokeRef.current = [clampPoint(pointOf(event), turned)];
                cancelDrag.current = () => {
                    endDrag();
                    // Nor is its end a click.
                    hasDragged.current = true;
                };
            }}
            onPointerMove={(event) => {
                if (isOtherPointer(event)) return;
                const point = pointOf(event);
                setPointer(point);
                if (isFreehand && pressed.current) {
                    // The browser gives the places between two frames together.
                    const places = (event.nativeEvent.getCoalescedEvents?.() ?? []).map(pointOf);
                    // A quick stroke can be back at its start by now.
                    places.forEach(isDrag);
                    strokeRef.current.push(...[...places, point].map((place) => clampPoint(place, turned)));
                }
                if (!isDrag(point)) return;
                if (isFreehand) setStroke([...strokeRef.current]);
                else setDragStart(pressed.current?.at);
            }}
            onPointerUp={(event) => {
                if (isOtherPointer(event)) return;
                // Not `dragStart`: a quick drag ends before it is rendered.
                const end = pointOf(event);
                const start = isDrag(end) ? pressed.current?.at : undefined;
                endDrag();
                if (!start) return;
                if (isFreehand) editor.addStep(pageNumber, strokeThrough([...strokeRef.current, end], turned));
                const shape = drawBetween?.(start, end, { turned, rotation });
                if (shape) editor.placeShape(pageNumber, shape);
            }}
            onPointerCancel={(event) => {
                if (!isOtherPointer(event)) endDrag();
            }}
            // What is drawn so far, without a line to where the pointer left the page.
            onPointerLeave={() => {
                if (!pressed.current) setPointer(undefined);
            }}
            onClick={(event) => {
                // The second click of a double click only ends lines. It draws no other dot, and starts no other polygon.
                const isExtra =
                    event.detail > 1 && !drawBetween && isSketchTool(tool) && (isFreehand || steps.length === 0);
                if (!hasDragged.current && !isExtra) addPoint(pageNumber, event.clientX, event.clientY);
            }}
        >
            <span id={helpId} className="sr-only">
                {t('pdf.drawingKeys')}
                {isSketchTool(tool) &&
                    !drawBetween &&
                    ` ${tool === 'ink' ? t('pdf.freehandKeys') : t('pdf.drawingLinesKeys')}`}
            </span>
            <svg
                aria-hidden="true"
                viewBox={`0 0 ${width} ${height}`}
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 size-full"
            >
                {shape && <Shape drawing={{ shape }} turned={turned} />}
                {ends.map((point, index) => {
                    const [cx, cy] = pdfToDisplayed(point, turned);
                    return <circle key={index} cx={cx} cy={cy} r={4 * unit} fill={PAGE_INK} />;
                })}
                {anchor && <circle cx={anchor[0]} cy={anchor[1]} r={4 * unit} fill={PAGE_INK} />}
                {crosshair && isPicture && <Crosshair at={crosshair} unit={unit} color="#fff" lineWidth={4} />}
                {crosshair && (
                    <Crosshair ref={crosshairRef} at={crosshair} unit={unit} color={PAGE_INK} lineWidth={1.5} />
                )}
            </svg>
        </div>
    );
}

interface CrosshairProps {
    at: PdfPoint;
    unit: number;
    color: string;
    /** In CSS pixels. */
    lineWidth: number;
    ref?: React.Ref<SVGCircleElement>;
}

/** Where the keyboard is. */
function Crosshair({ at: [x, y], unit, color, lineWidth, ref }: CrosshairProps) {
    const size = 12 * unit;
    return (
        <g stroke={color} strokeWidth={lineWidth * unit}>
            <line x1={x} x2={x} y1={y - size} y2={y + size} />
            <line x1={x - size} x2={x + size} y1={y} y2={y} />
            <circle ref={ref} cx={x} cy={y} r={size} fill="none" />
        </g>
    );
}
