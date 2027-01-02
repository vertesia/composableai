import {
    displayedRectToPdf,
    displayedToPdf,
    type PdfPageGeometry,
    type PdfPageRotation,
    type PdfPoint,
    type PdfRect,
    pdfDisplayedSize,
    pdfRectToDisplayed,
    pdfToDisplayed,
} from '@vertesia/common';
import type { PdfViewRotation } from '../pageLayout.js';
import type { PdfAnnotationShape, PdfAnnotationTool } from './types.js';

/** Side of the icon of a note, in points: the size that PDF readers give it. */
export const NOTE_SIZE = 20;
/** Width and height of a new stamp, in points: large enough to read a word from afar (chosen). */
export const STAMP_SIZE: PdfPoint = [130, 40];
/** The smallest side of a rectangle and the shortest line, in points: below, it is a click that slipped (chosen). */
const MIN_SIDE = 3;

/** The most strokes of a freehand drawing, and points of a stroke: the same as what the documents API stores. */
export const MAX_STROKES = 100;
const MAX_STROKE_POINTS = 1000;
/** How far a stroke may be from where the pointer went, in points: not visible (chosen). */
const STROKE_TOLERANCE = 0.25;

/** What a user draws from one point to another. */
export type TwoPointTool = Exclude<PdfAnnotationTool, MarkTool | 'text' | SketchTool>;

/** What marks text that the user selects. */
export type MarkTool = 'highlight' | 'underline' | 'strikeout' | 'redact-text';

export const isMarkTool = (tool: PdfAnnotationTool | 'other' | undefined): tool is MarkTool =>
    tool === 'highlight' || tool === 'underline' || tool === 'strikeout' || tool === 'redact-text';

/** What a user draws in as many steps as they want: point after point, or stroke after stroke. */
export type SketchTool = 'polygon' | 'polyline' | 'ink';

export const isSketchTool = (tool: PdfAnnotationTool | undefined): tool is SketchTool =>
    tool === 'polygon' || tool === 'polyline' || tool === 'ink';

/** A stamp is placed with one click. To change its place is also how to change its size without dragging. */
export const twoPointToolOf = (tool: PdfAnnotationTool | undefined, isMoving: boolean): TwoPointTool | undefined =>
    isMarkTool(tool) || tool === 'text' || isSketchTool(tool) || (tool === 'stamp' && !isMoving) ? undefined : tool;

/** What marks something to redact, which is not an annotation: it has its own rights and its own list. */
export type RedactionTool = 'redact-text' | 'redact-area';

export const isRedactionTool = (tool: PdfAnnotationTool | 'other' | undefined): tool is RedactionTool =>
    tool === 'redact-text' || tool === 'redact-area';

/** All of a page. */
export const wholePage = (page: PdfPageGeometry): PdfAnnotationShape => {
    const { width, height } = pdfDisplayedSize(page);
    return { type: 'redact-area', rect: displayedRectToPdf([0, 0, width, height], page).map(round) as PdfRect };
};

/** What draws a shape. */
export const toolOf = (shape: PdfAnnotationShape): PdfAnnotationTool =>
    shape.type === 'line' && shape.arrow ? 'arrow' : shape.type;

/** A page as the user turned it, on top of its own rotation. */
export function turnPage(page: PdfPageGeometry, rotation: PdfViewRotation): PdfPageGeometry {
    return { ...page, rotation: ((page.rotation + rotation) % 360) as PdfPageRotation };
}

/** The displayed point at a point of the window. */
export function clientToDisplayed(
    { element, turned }: { element: HTMLElement; turned: PdfPageGeometry },
    x: number,
    y: number,
): PdfPoint {
    const box = element.getBoundingClientRect();
    const { width, height } = pdfDisplayedSize(turned);
    return [((x - box.left) / box.width) * width, ((y - box.top) / box.height) * height];
}

/** The point of the window at a displayed point. */
export function displayedToClient(
    { element, turned }: { element: HTMLElement; turned: PdfPageGeometry },
    [x, y]: PdfPoint,
): PdfPoint {
    const box = element.getBoundingClientRect();
    const { width, height } = pdfDisplayedSize(turned);
    return [box.left + (x / width) * box.width, box.top + (y / height) * box.height];
}

/** The nearest displayed point that is on the page. */
export function clampPoint([x, y]: PdfPoint, page: PdfPageGeometry): PdfPoint {
    const { width, height } = pdfDisplayedSize(page);
    return [Math.max(0, Math.min(x, width)), Math.max(0, Math.min(y, height))];
}

/** Hundredths of a point are far below what is visible. */
const round = (value: number) => Math.round(value * 100) / 100;

/** The rectangle between two displayed corners, or none when it is too small to be meant. */
export function rectBetween(a: PdfPoint, b: PdfPoint, page: PdfPageGeometry): PdfRect | undefined {
    const [p, q] = [clampPoint(a, page), clampPoint(b, page)];
    if (Math.abs(p[0] - q[0]) < MIN_SIDE || Math.abs(p[1] - q[1]) < MIN_SIDE) return undefined;
    return displayedRectToPdf([p[0], p[1], q[0], q[1]], page).map(round) as PdfRect;
}

/** The rotation of a text that the user sees upright on a page. */
const uprightOn = ({ rotation }: PdfPageGeometry) => ((360 - rotation) % 360) as PdfPageRotation;

/** How far a text is turned clockwise where the page is displayed. */
export const displayedRotation = (rotation: PdfPageRotation = 0, page: PdfPageGeometry) =>
    (rotation + page.rotation) % 360;

/** What a tool draws from one displayed point to another, or nothing when it is too small to be meant. */
export function shapeBetween(
    tool: TwoPointTool,
    a: PdfPoint,
    b: PdfPoint,
    page: PdfPageGeometry,
): PdfAnnotationShape | undefined {
    if (tool === 'line' || tool === 'arrow') {
        const [p, q] = [clampPoint(a, page), clampPoint(b, page)];
        if (Math.hypot(p[0] - q[0], p[1] - q[1]) < MIN_SIDE) return undefined;
        const points = [p, q].map((point) => displayedToPdf(point, page).map(round)) as [PdfPoint, PdfPoint];
        return tool === 'arrow' ? { type: 'line', points, arrow: true } : { type: 'line', points };
    }
    const rect = rectBetween(a, b, page);
    if (!rect) return undefined;
    return tool === 'freetext' || tool === 'stamp'
        ? { type: tool, rect, rotation: uprightOn(page) }
        : { type: tool, rect };
}

/** What the steps of a sketch draw, or nothing when there are too few. Each step is a stroke, or one point of a line. */
export function sketchOf(tool: SketchTool, steps: PdfPoint[][]): PdfAnnotationShape | undefined {
    if (tool === 'ink') return steps.length > 0 ? { type: 'ink', strokes: steps } : undefined;
    return steps.length >= (tool === 'polygon' ? 3 : 2) ? { type: tool, points: steps.flat() } : undefined;
}

/** The points that are needed to draw a line, without those that are nearer to it than `tolerance` (Douglas-Peucker). */
function simplify(points: PdfPoint[], tolerance: number): PdfPoint[] {
    const kept = new Set([0, points.length - 1]);
    const parts: [number, number][] = [[0, points.length - 1]];
    for (let part = parts.pop(); part; part = parts.pop()) {
        const [first, last] = part;
        let farthest = 0;
        let distance = tolerance;
        for (let index = first + 1; index < last; index++) {
            const next = distanceToSegment(points[index], [points[first], points[last]]);
            if (next > distance) [farthest, distance] = [index, next];
        }
        if (farthest === 0) continue;
        kept.add(farthest);
        parts.push([first, farthest], [farthest, last]);
    }
    return points.filter((_, index) => kept.has(index));
}

/** The stroke that a pointer drew through displayed points, with no more points than can be stored. */
export function strokeThrough(points: PdfPoint[], page: PdfPageGeometry): PdfPoint[] {
    const clamped = points.map((point) => clampPoint(point, page));
    let tolerance = STROKE_TOLERANCE;
    let stroke = simplify(clamped, tolerance);
    while (stroke.length > MAX_STROKE_POINTS) {
        tolerance *= 2;
        stroke = simplify(clamped, tolerance);
    }
    return stroke.map((point) => displayedToPdf(point, page).map(round) as PdfPoint);
}

/** A rectangle of a displayed size around a displayed point, moved to be whole on the page. */
function rectAround([x, y]: PdfPoint, [w, h]: PdfPoint, page: PdfPageGeometry): PdfRect {
    const { width, height } = pdfDisplayedSize(page);
    const left = Math.max(0, Math.min(x - w / 2, width - w));
    const top = Math.max(0, Math.min(y - h / 2, height - h));
    const right = Math.min(left + w, width);
    const bottom = Math.min(top + h, height);
    return displayedRectToPdf([left, top, right, bottom], page).map(round) as PdfRect;
}

/** The icon of a note around a displayed point. */
export const noteAt = (point: PdfPoint, page: PdfPageGeometry): PdfAnnotationShape => ({
    type: 'text',
    rect: rectAround(point, [NOTE_SIZE, NOTE_SIZE], page),
});

/** A stamp around a displayed point, upright. */
export const stampAt = (point: PdfPoint, page: PdfPageGeometry): PdfAnnotationShape => ({
    type: 'stamp',
    rect: rectAround(point, STAMP_SIZE, page),
    rotation: uprightOn(page),
});

/** Length of the head of an arrow, in points (chosen). */
const ARROW_HEAD = 12;

type Segment = [PdfPoint, PdfPoint];

/** A shape that is made of lines: the box around it is mostly empty. */
type LinedShape = Extract<PdfAnnotationShape, { type: 'line' | SketchTool }>;

export const isLined = (shape: PdfAnnotationShape): shape is LinedShape =>
    shape.type === 'line' || isSketchTool(shape.type);

/** A shape with each of its points at another displayed place, which can be on another page. */
function mapPoints(
    shape: LinedShape,
    page: PdfPageGeometry,
    change: (point: PdfPoint) => PdfPoint,
    toPage = page,
): LinedShape {
    const next = (point: PdfPoint) =>
        displayedToPdf(change(pdfToDisplayed(point, page)), toPage).map(round) as PdfPoint;
    if (shape.type === 'ink') return { ...shape, strokes: shape.strokes.map((stroke) => stroke.map(next)) };
    if (shape.type === 'line') return { ...shape, points: [next(shape.points[0]), next(shape.points[1])] };
    return { ...shape, points: shape.points.map(next) };
}

/** Shapes that mark text: one quadrilateral for each of its lines. */
type MarkShape = Extract<PdfAnnotationShape, { type: MarkTool }>;

export const isMark = (shape: PdfAnnotationShape): shape is MarkShape => isMarkTool(shape.type);

/** The displayed strokes of a shape. Those of an arrow are its line, then the two of its head, shorter on a short one. */
export function strokesOf(shape: LinedShape, page: PdfPageGeometry): PdfPoint[][] {
    const displayed = (points: PdfPoint[]) => points.map((point) => pdfToDisplayed(point, page));
    // Two points also for a dot: a line needs them.
    if (shape.type === 'ink') return shape.strokes.map((stroke) => displayed([...stroke, ...stroke.slice(-1)]));
    if (shape.type === 'polygon') return [displayed([...shape.points, shape.points[0]])];
    if (shape.type === 'polyline' || !shape.arrow) return [displayed(shape.points)];
    const [start, end] = displayed(shape.points);
    const [dx, dy] = [start[0] - end[0], start[1] - end[1]];
    const length = Math.min(ARROW_HEAD, Math.hypot(dx, dy));
    const head = [-1, 1].map((side): Segment => {
        const angle = Math.atan2(dy, dx) + (side * Math.PI) / 6;
        return [end, [end[0] + length * Math.cos(angle), end[1] + length * Math.sin(angle)]];
    });
    return [[start, end], ...head];
}

/** Moves a shape by a displayed distance, and keeps it whole on the page. */
export function moveShape(shape: PdfAnnotationShape, [dx, dy]: PdfPoint, page: PdfPageGeometry): PdfAnnotationShape {
    if (isMark(shape)) return shape;
    const { width, height } = pdfDisplayedSize(page);
    const [x0, y0, x1, y1] = displayedBounds(shape, page);
    const x = Math.max(0, Math.min(x0 + dx, width - (x1 - x0))) - x0;
    const y = Math.max(0, Math.min(y0 + dy, height - (y1 - y0))) - y0;
    if (isLined(shape)) return mapPoints(shape, page, ([px, py]) => [px + x, py + y]);
    return { ...shape, rect: displayedRectToPdf([x0 + x, y0 + y, x1 + x, y1 + y], page).map(round) as PdfRect };
}

/** A drawing made to fit between two displayed corners, or nothing when it would be too small. */
export function fitBetween(
    shape: Extract<PdfAnnotationShape, { type: 'ink' }>,
    a: PdfPoint,
    b: PdfPoint,
    page: PdfPageGeometry,
    /** The page that it is on until then: it stays upright on one that is turned another way. */
    fromPage = page,
): PdfAnnotationShape | undefined {
    const [x0, y0, x1, y1] = displayedBounds(shape, fromPage);
    const [left, top, right, bottom] = boundsOf([clampPoint(a, page), clampPoint(b, page)]);
    const [w, h] = [x1 - x0, y1 - y0];
    // The height of a flat drawing does not change, nor the size of a dot: it is put in the middle.
    const [isWide, isHigh] = [w >= MIN_SIDE, h >= MIN_SIDE];
    if ((isWide && right - left < MIN_SIDE) || (isHigh && bottom - top < MIN_SIDE)) return undefined;
    const [scaleX, scaleY] = [isWide ? (right - left) / w : 1, isHigh ? (bottom - top) / h : 1];
    const fitted = mapPoints(
        shape,
        fromPage,
        ([x, y]) => [
            (left + right) / 2 + (x - (x0 + x1) / 2) * scaleX,
            (top + bottom) / 2 + (y - (y0 + y1) / 2) * scaleY,
        ],
        page,
    );
    // The middle can be on the edge of the page.
    return moveShape(fitted, [0, 0], page);
}

/** A displayed point that the user drags to change a shape, and what the shape becomes. */
export interface ShapeHandle {
    at: PdfPoint;
    /** Nothing when it would be too small. */
    dragTo: (point: PdfPoint) => PdfAnnotationShape | undefined;
    /** Which way a corner goes. None for a point of a line, which goes anywhere. */
    direction?: 'nwse' | 'nesw';
}

/** The points of a line and the corners of the others. A mark follows its text, and a note has one size. */
export function handlesOf(shape: PdfAnnotationShape, page: PdfPageGeometry): ShapeHandle[] {
    if (isMark(shape) || shape.type === 'text') return [];
    if (shape.type === 'line') {
        const tool = shape.arrow ? 'arrow' : 'line';
        const [start, end] = shape.points.map((point) => pdfToDisplayed(point, page));
        return [
            { at: start, dragTo: (point) => shapeBetween(tool, point, end, page) },
            { at: end, dragTo: (point) => shapeBetween(tool, start, point, page) },
        ];
    }
    if (shape.type === 'polygon' || shape.type === 'polyline') {
        const points = shape.points.map((point) => pdfToDisplayed(point, page));
        return points.map((at, index) => ({
            at,
            dragTo: (point) => {
                const next = displayedToPdf(clampPoint(point, page), page).map(round) as PdfPoint;
                return { ...shape, points: shape.points.with(index, next) };
            },
        }));
    }
    const [x0, y0, x1, y1] = displayedBounds(shape, page);
    const [isWide, isHigh] = [x1 - x0 >= MIN_SIDE, y1 - y0 >= MIN_SIDE];
    // A dot has no corners: it is only moved.
    if (shape.type === 'ink' && !isWide && !isHigh) return [];
    const corner = (at: PdfPoint, opposite: PdfPoint, direction: ShapeHandle['direction']): ShapeHandle => ({
        at,
        direction,
        dragTo: (point) => {
            if (shape.type === 'ink') {
                // A flat drawing stays on its line.
                const to: PdfPoint = [isWide ? point[0] : at[0], isHigh ? point[1] : at[1]];
                return fitBetween(shape, opposite, to, page);
            }
            const rect = rectBetween(opposite, point, page);
            return rect && { ...shape, rect };
        },
    });
    return [
        corner([x0, y0], [x1, y1], 'nwse'),
        corner([x1, y0], [x0, y1], 'nesw'),
        corner([x1, y1], [x0, y0], 'nwse'),
        corner([x0, y1], [x1, y0], 'nesw'),
    ];
}

/** Joins the rectangles that follow each other on a line: the text of a PDF comes in pieces. */
function joinLines(rects: PdfRect[]): PdfRect[] {
    const lines: PdfRect[] = [];
    for (const rect of rects) {
        const line = lines.at(-1);
        const height = rect[3] - rect[1];
        if (line) {
            const lineHeight = line[3] - line[1];
            const shared = Math.min(line[3], rect[3]) - Math.max(line[1], rect[1]);
            const gap = Math.max(rect[0] - line[2], line[0] - rect[2]);
            // Half of the height, so that an index stays on its line. A wider gap is another column.
            if (shared > Math.min(height, lineHeight) / 2 && gap < Math.max(height, lineHeight)) {
                line[0] = Math.min(line[0], rect[0]);
                line[1] = Math.min(line[1], rect[1]);
                line[2] = Math.max(line[2], rect[2]);
                line[3] = Math.max(line[3], rect[3]);
                continue;
            }
        }
        lines.push([...rect]);
    }
    return lines;
}

/** A piece of the text of a page: where it is displayed, and the rotation at which the page shows it upright. */
export interface TextPiece {
    rect: PdfRect;
    uprightRotation: PdfPageRotation;
}

/** The quadrilaterals of a mark, from the pieces of its text on a page that the user may have turned. */
export function quadsOf(pieces: TextPiece[], turned: PdfPageGeometry): number[][] {
    // Text of another direction in between ends a line.
    const runs: { upright: PdfPageGeometry; rects: PdfRect[] }[] = [];
    for (const { rect, uprightRotation: rotation } of pieces) {
        if (runs.at(-1)?.upright.rotation !== rotation) runs.push({ upright: { ...turned, rotation }, rects: [] });
        const { upright, rects } = runs[runs.length - 1];
        rects.push(pdfRectToDisplayed(displayedRectToPdf(rect, turned), upright));
    }
    return runs.flatMap(({ upright, rects }) =>
        joinLines(rects).map(([x0, y0, x1, y1]) =>
            (
                [
                    [x0, y0],
                    [x1, y0],
                    [x1, y1],
                    [x0, y1],
                ] as PdfPoint[]
            ).flatMap((corner) => displayedToPdf(corner, upright).map(round)),
        ),
    );
}

/** The displayed corners of a quadrilateral. */
export function displayedQuad(quad: number[], page: PdfPageGeometry): PdfPoint[] {
    return [0, 2, 4, 6].map((index) => pdfToDisplayed([quad[index], quad[index + 1]], page));
}

/** The displayed rectangles that a shape covers. */
function displayedParts(shape: PdfAnnotationShape, page: PdfPageGeometry): PdfRect[] {
    if (isMark(shape)) return shape.quads.map((quad) => boundsOf(displayedQuad(quad, page)));
    if (isLined(shape)) return [boundsOf(strokesOf(shape, page).flat())];
    return [pdfRectToDisplayed(shape.rect, page)];
}

/** How far an underline is above the bottom of its text, in points: as pdf.js draws one. */
const UNDERLINE_RISE = 1.3;

/** The displayed ends of the line that marks a line of text: under it, or through its middle. */
export function markLineOf(type: 'underline' | 'strikeout', quad: number[], page: PdfPageGeometry): Segment {
    const [topLeft, topRight, bottomRight, bottomLeft] = displayedQuad(quad, page);
    const height = Math.hypot(topLeft[0] - bottomLeft[0], topLeft[1] - bottomLeft[1]);
    const part = type === 'strikeout' ? 0.5 : Math.min(UNDERLINE_RISE / (height || 1), 0.5);
    const above = (bottom: PdfPoint, top: PdfPoint): PdfPoint => [
        bottom[0] + (top[0] - bottom[0]) * part,
        bottom[1] + (top[1] - bottom[1]) * part,
    ];
    return [above(bottomLeft, topLeft), above(bottomRight, topRight)];
}

function boundsOf(points: PdfPoint[]): PdfRect {
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** The displayed rectangle around a shape. */
export function displayedBounds(shape: PdfAnnotationShape, page: PdfPageGeometry): PdfRect {
    return boundsOf(
        displayedParts(shape, page).flatMap(([x0, y0, x1, y1]): PdfPoint[] => [
            [x0, y0],
            [x1, y1],
        ]),
    );
}

const area = ([x0, y0, x1, y1]: PdfRect) => (x1 - x0) * (y1 - y0);

function distanceToSegment([x, y]: PdfPoint, [[x0, y0], [x1, y1]]: Segment): number {
    const [dx, dy] = [x1 - x0, y1 - y0];
    const along = ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1);
    const part = Math.max(0, Math.min(along, 1));
    return Math.hypot(x - x0 - part * dx, y - y0 - part * dy);
}

/** How far a displayed point is from the lines of a shape. */
const distanceTo = (point: PdfPoint, shape: LinedShape, page: PdfPageGeometry) =>
    Math.min(
        ...strokesOf(shape, page).flatMap((stroke) =>
            stroke.slice(1).map((end, index) => distanceToSegment(point, [stroke[index], end])),
        ),
    );

/** Whether a point is inside a closed line: a ray from it crosses the line an odd number of times. */
const isInside = ([x, y]: PdfPoint, line: PdfPoint[]) =>
    line.slice(1).filter(([x1, y1], index) => {
        const [x0, y0] = line[index];
        return y0 > y !== y1 > y && x < x0 + ((y - y0) / (y1 - y0)) * (x1 - x0);
    }).length %
        2 ===
    1;

/** What is at a displayed point: a line first, then the smallest, as a rectangle can be around others. */
export function findAt<T extends { shape: PdfAnnotationShape }>(
    items: T[],
    [x, y]: PdfPoint,
    page: PdfPageGeometry,
    /** The smallest side of a target, in points of the displayed page. */
    minSide: number,
): T | undefined {
    const hits = items.flatMap((item) => {
        const { shape } = item;
        if (isLined(shape)) {
            // The box around a line is mostly empty. The nearest one comes first, before what has an area.
            const distance = distanceTo([x, y], shape, page);
            if (distance <= minSide / 2) return [{ item, area: distance - minSide }];
            const isIn = shape.type === 'polygon' && isInside([x, y], strokesOf(shape, page)[0]);
            return isIn ? [{ item, area: area(displayedBounds(shape, page)) }] : [];
        }
        return displayedParts(shape, page)
            .filter(([x0, y0, x1, y1]) => {
                // One point more, for the outer half of the line around it.
                const border = shape.type === 'circle' || shape.type === 'square' ? 1 : 0;
                const marginX = Math.max(0, (minSide - (x1 - x0)) / 2) + border;
                const marginY = Math.max(0, (minSide - (y1 - y0)) / 2) + border;
                if (shape.type === 'circle') {
                    // Not the corners around it.
                    const [rx, ry] = [(x1 - x0) / 2 + marginX, (y1 - y0) / 2 + marginY];
                    return Math.hypot((x - (x0 + x1) / 2) / rx, (y - (y0 + y1) / 2) / ry) <= 1;
                }
                // One that covers its page would take each click on it: only its border does.
                // A point less, for what is rounded.
                const { width, height } = pdfDisplayedSize(page);
                const isPage = x0 <= 1 && y0 <= 1 && x1 >= width - 1 && y1 >= height - 1;
                if (shape.type === 'redact-area' && isPage && Math.min(x - x0, x1 - x, y - y0, y1 - y) > minSide / 2) {
                    return false;
                }
                return x >= x0 - marginX && x <= x1 + marginX && y >= y0 - marginY && y <= y1 + marginY;
            })
            .map((part) => ({ item, area: area(part) }));
    });
    // Of two marks on the same text, the last one that was made.
    return hits.reverse().sort((a, b) => a.area - b.area)[0]?.item;
}
