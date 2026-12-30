import {
    type PdfPageGeometry,
    type PdfPoint,
    type PdfRect,
    pdfDisplayedSize,
    pdfRectToDisplayed,
    pdfToDisplayed,
} from '@vertesia/common';
import { useUITranslation } from '@vertesia/ui/i18n';
import {
    type CSSProperties,
    type KeyboardEvent,
    type PointerEvent,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
} from 'react';
import type { PdfViewRotation } from '../pageLayout.js';
import {
    clampPoint,
    clientToDisplayed,
    displayedBounds,
    displayedQuad,
    moveRect,
    rectBetween,
    turnPage,
} from './geometry.js';
import type { PdfAnnotationDrawing } from './types.js';
import { type AnnotationEditor, DEFAULT_COLORS, type DrawnAnnotation } from './useAnnotationEditor.js';

/** How far the pointer may move in a click, in CSS pixels: the same as for the click that selects a page. */
const MAX_CLICK_DISTANCE = 4;
/** How far an arrow key moves the crosshair, in points, and with Shift (chosen). */
const STEP = 10;
const FINE_STEP = 1;
/** Width of the part of a border that takes the pointer, in CSS pixels (chosen). */
const BORDER_TARGET = 12;
/** Width of the line of a rectangle, in points (chosen). */
const LINE_WIDTH = 2;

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
}

/** The annotations of a page, drawn over it, and what a tool needs to draw there. */
export function AnnotationLayer({ editor, pageNumber, geometry, rotation, pageWidth }: AnnotationLayerProps) {
    const layerRef = useRef<HTMLDivElement>(null);
    const turned = useMemo(() => turnPage(geometry, rotation), [geometry, rotation]);
    const { width, height } = pdfDisplayedSize(turned);
    const unit = width / pageWidth;
    const { pages, toReveal, tool, anchor, selectedId } = editor;

    useEffect(() => {
        const element = layerRef.current;
        const shown = pages.current;
        if (!element) return;
        shown.set(pageNumber, { element, geometry, turned });
        return () => {
            shown.delete(pageNumber);
        };
    }, [pages, pageNumber, geometry, turned]);

    const drawn = editor.drawn.filter(({ page }) => page === pageNumber);
    const unsaved = [...editor.saving, ...(editor.draft ? [editor.draft] : [])].filter(
        ({ page }) => page === pageNumber,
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
        <div ref={layerRef} className="pointer-events-none absolute inset-0">
            {/* The list of annotations says the same to screen readers, and does all that can be done here. */}
            <svg
                aria-hidden="true"
                viewBox={`0 0 ${width} ${height}`}
                preserveAspectRatio="none"
                className="absolute inset-0 size-full"
                // The text under a highlight stays black.
                style={{ mixBlendMode: 'multiply' }}
            >
                {drawn.map((item) => (
                    <Shape key={item.id} drawing={item} turned={turned} />
                ))}
                {unsaved.map((drawing, index) => (
                    <Shape key={index} drawing={drawing} turned={turned} />
                ))}
            </svg>
            {selected && (
                <Selection
                    key={selected.id}
                    editor={editor}
                    annotation={selected}
                    turned={turned}
                    unit={unit}
                    layerRef={layerRef}
                    outlineRef={selectedRef}
                />
            )}
            {tool && (
                <DrawingSurface
                    // The crosshair starts again on a page that is turned.
                    key={`draw-${tool}-${rotation}`}
                    editor={editor}
                    pageNumber={pageNumber}
                    turned={turned}
                    unit={unit}
                    layerRef={layerRef}
                    anchor={anchor?.page === pageNumber ? pdfToDisplayed(anchor.point, turned) : undefined}
                />
            )}
        </div>
    );
}

function Shape({
    drawing: { shape, color = DEFAULT_COLORS[shape.type] },
    turned,
}: {
    drawing: Pick<PdfAnnotationDrawing, 'shape' | 'color'>;
    turned: PdfPageGeometry;
}) {
    if (shape.type === 'highlight') {
        return shape.quads.map((quad) => (
            <polygon key={quad.join()} points={displayedQuad(quad, turned).join(' ')} fill={color} fillOpacity={0.5} />
        ));
    }
    const [x0, y0, x1, y1] = pdfRectToDisplayed(shape.rect, turned);
    if (shape.type === 'square') {
        return (
            <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill="none" stroke={color} strokeWidth={LINE_WIDTH} />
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

interface SelectionProps {
    editor: AnnotationEditor;
    annotation: DrawnAnnotation;
    turned: PdfPageGeometry;
    /** The size of a CSS pixel on the page. */
    unit: number;
    layerRef: React.RefObject<HTMLDivElement | null>;
    outlineRef: React.RefObject<SVGRectElement | null>;
}

/** The outline of the selected annotation, and what the pointer drags to move or resize it. */
function Selection({ editor, annotation, turned, unit, layerRef, outlineRef }: SelectionProps) {
    const { width, height } = pdfDisplayedSize(turned);
    const { shape } = annotation;
    const [dragged, setDragged] = useState<PdfRect>();
    /** `rect` is the last place: a quick drag ends before `dragged` is rendered. */
    const drag = useRef<{ from: PdfPoint; fixed?: PdfPoint; rect?: PdfRect }>(undefined);
    const moveTo = (event: PointerEvent): PdfRect | undefined => {
        if (!drag.current || !rect) return undefined;
        const { from, fixed, rect: last } = drag.current;
        const to = pointOf(event);
        const isClick = !last && Math.hypot(to[0] - from[0], to[1] - from[1]) <= MAX_CLICK_DISTANCE * unit;
        if (isClick) return undefined;
        const next = fixed
            ? rectBetween(fixed, to, turned)
            : moveRect(rect, [to[0] - from[0], to[1] - from[1]], turned);
        // Too small: the last place that was not.
        if (next) drag.current.rect = next;
        return drag.current.rect;
    };

    const rect = shape.type === 'highlight' ? undefined : shape.rect;
    const canDrag = annotation.canEdit && rect !== undefined && !editor.tool && !editor.isMoving;
    const [x0, y0, x1, y1] = dragged ? pdfRectToDisplayed(dragged, turned) : displayedBounds(shape, turned);

    const pointOf = ({ clientX, clientY }: PointerEvent): PdfPoint =>
        layerRef.current ? clientToDisplayed({ element: layerRef.current, turned }, clientX, clientY) : [0, 0];
    /** @param fixed The corner that stays in place. None to move the whole. */
    const handlers = (fixed?: PdfPoint) => ({
        onPointerDown: (event: PointerEvent<SVGElement>) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { from: pointOf(event), fixed };
        },
        onPointerMove: (event: PointerEvent<SVGElement>) => setDragged(moveTo(event)),
        onPointerUp: (event: PointerEvent<SVGElement>) => {
            const place = moveTo(event);
            drag.current = undefined;
            setDragged(undefined);
            if (place && shape.type !== 'highlight')
                void editor.change(annotation, { shape: { ...shape, rect: place } });
        },
        onPointerCancel: () => {
            drag.current = undefined;
            setDragged(undefined);
        },
    });

    const margin = 3 * unit;
    const box = { x: x0 - margin, y: y0 - margin, width: x1 - x0 + 2 * margin, height: y1 - y0 + 2 * margin };
    const corners: [string, PdfPoint, PdfPoint, string][] = [
        ['top left', [x0, y0], [x1, y1], 'cursor-nwse-resize'],
        ['top right', [x1, y0], [x0, y1], 'cursor-nesw-resize'],
        ['bottom right', [x1, y1], [x0, y0], 'cursor-nwse-resize'],
        ['bottom left', [x0, y1], [x1, y0], 'cursor-nesw-resize'],
    ];
    return (
        <svg
            aria-hidden="true"
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="absolute inset-0 size-full"
        >
            {dragged && shape.type !== 'highlight' && (
                <Shape drawing={{ ...annotation, shape: { ...shape, rect: dragged } }} turned={turned} />
            )}
            <rect
                ref={outlineRef}
                {...box}
                fill="none"
                stroke={PAGE_INK}
                strokeWidth={1.5 * unit}
                strokeDasharray={4 * unit}
            />
            {canDrag && (
                <rect
                    {...box}
                    {...handlers()}
                    data-drag="move"
                    className="cursor-move touch-none"
                    // A rectangle moves by its border: the text inside can still be selected.
                    pointerEvents={shape.type === 'square' ? 'stroke' : 'all'}
                    fill="transparent"
                    stroke="transparent"
                    strokeWidth={BORDER_TARGET * unit}
                />
            )}
            {canDrag &&
                shape.type === 'square' &&
                corners.map(([name, corner, opposite, cursor]) => (
                    <g
                        key={name}
                        {...handlers(opposite)}
                        data-drag="resize"
                        className={`pointer-events-auto touch-none ${cursor}`}
                    >
                        <circle cx={corner[0]} cy={corner[1]} r={12 * unit} fill="transparent" />
                        <circle
                            cx={corner[0]}
                            cy={corner[1]}
                            r={5 * unit}
                            fill="#fff"
                            stroke={PAGE_INK}
                            strokeWidth={1.5 * unit}
                        />
                    </g>
                ))}
        </svg>
    );
}

interface DrawingSurfaceProps {
    editor: AnnotationEditor;
    pageNumber: number;
    turned: PdfPageGeometry;
    /** The size of a CSS pixel on the page. */
    unit: number;
    layerRef: React.RefObject<HTMLDivElement | null>;
    /** The first of two points, as displayed. */
    anchor?: PdfPoint;
}

/**
 * Takes what a tool draws on a page: by dragging, with single clicks, or with a crosshair that the arrow keys move. To
 * highlight, the pointer goes through it to the text.
 */
function DrawingSurface({ editor, pageNumber, turned, unit, layerRef, anchor }: DrawingSurfaceProps) {
    const { t } = useUITranslation();
    const { width, height } = pdfDisplayedSize(turned);
    const { tool, addPoint } = editor;
    const surfaceRef = useRef<HTMLDivElement>(null);
    const crosshairRef = useRef<SVGCircleElement>(null);
    const helpId = useId();
    /** Where the keyboard is. */
    const [crosshair, setCrosshair] = useState<PdfPoint>();
    const [pointer, setPointer] = useState<PdfPoint>();
    const [dragStart, setDragStart] = useState<PdfPoint>();
    const pressed = useRef<PdfPoint>(undefined);
    const hasDragged = useRef(false);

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

    const isCovering = tool !== 'highlight';
    const pointOf = (event: { clientX: number; clientY: number }): PdfPoint =>
        layerRef.current
            ? clientToDisplayed({ element: layerRef.current, turned }, event.clientX, event.clientY)
            : [0, 0];

    /** Whether the pointer has moved too far for a click since it was pressed. */
    const isDrag = ([x, y]: PdfPoint) => {
        const start = pressed.current;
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
        editor.announce(pageNumber, point);
    };

    const onKeyDown = (event: KeyboardEvent) => {
        const arrow = ARROWS[event.key];
        if (arrow) {
            const [x, y] = crosshair ?? middle();
            const step = event.shiftKey ? FINE_STEP : STEP;
            // The first key only shows it.
            showCrosshair(crosshair ? clampPoint([x + arrow[0] * step, y + arrow[1] * step], turned) : [x, y]);
            setPointer(undefined);
        } else if (event.key === 'Enter' || event.key === ' ') {
            const box = layerRef.current?.getBoundingClientRect();
            if (crosshair && box) {
                addPoint(
                    pageNumber,
                    box.left + (crosshair[0] / width) * box.width,
                    box.top + (crosshair[1] / height) * box.height,
                );
            } else showCrosshair(middle());
        } else return;
        event.preventDefault();
    };

    const from = dragStart ?? anchor;
    const to = pointer ?? crosshair;
    const preview = tool === 'square' && from && to ? rectBetween(from, to, turned) : undefined;

    return (
        <div
            ref={surfaceRef}
            role="application"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys draw on it
            tabIndex={0}
            aria-label={t('pdf.drawOnPage', { pageNumber })}
            aria-describedby={helpId}
            className={
                isCovering
                    ? 'pointer-events-auto absolute inset-0 cursor-crosshair touch-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
                    : 'absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
            }
            // Its focus ring is on the page too.
            style={{ '--tw-ring-color': PAGE_INK } as CSSProperties}
            onKeyDown={onKeyDown}
            onPointerDown={(event) => {
                hasDragged.current = false;
                if (tool !== 'square' || event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                pressed.current = pointOf(event);
            }}
            onPointerMove={(event) => {
                const point = pointOf(event);
                setPointer(point);
                if (isDrag(point)) setDragStart(pressed.current);
            }}
            onPointerUp={(event) => {
                // Not `dragStart`: a quick drag ends before it is rendered.
                const start = isDrag(pointOf(event)) ? pressed.current : undefined;
                pressed.current = undefined;
                setDragStart(undefined);
                if (!start) return;
                const rect = rectBetween(start, pointOf(event), turned);
                if (rect) editor.placeShape(pageNumber, { type: 'square', rect });
            }}
            onPointerCancel={() => {
                pressed.current = undefined;
                setDragStart(undefined);
            }}
            onClick={(event) => {
                if (!hasDragged.current) addPoint(pageNumber, event.clientX, event.clientY);
            }}
        >
            <span id={helpId} className="sr-only">
                {t('pdf.drawingKeys')}
            </span>
            <svg
                aria-hidden="true"
                viewBox={`0 0 ${width} ${height}`}
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 size-full"
            >
                {preview && <Shape drawing={{ shape: { type: 'square', rect: preview } }} turned={turned} />}
                {anchor && <circle cx={anchor[0]} cy={anchor[1]} r={4 * unit} fill={PAGE_INK} />}
                {crosshair && (
                    <g stroke={PAGE_INK} strokeWidth={1.5 * unit}>
                        <line
                            x1={crosshair[0]}
                            x2={crosshair[0]}
                            y1={crosshair[1] - 12 * unit}
                            y2={crosshair[1] + 12 * unit}
                        />
                        <line
                            x1={crosshair[0] - 12 * unit}
                            x2={crosshair[0] + 12 * unit}
                            y1={crosshair[1]}
                            y2={crosshair[1]}
                        />
                        <circle ref={crosshairRef} cx={crosshair[0]} cy={crosshair[1]} r={12 * unit} fill="none" />
                    </g>
                )}
            </svg>
        </div>
    );
}
