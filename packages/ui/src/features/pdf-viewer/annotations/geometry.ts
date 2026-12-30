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
import type { PdfAnnotationShape } from './types.js';

/** Side of the icon of a note, in points: the size that PDF readers give it. */
export const NOTE_SIZE = 20;
/** The smallest side of a rectangle, in points: below, it is a click that slipped (chosen). */
const MIN_SIDE = 3;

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

/** The icon of a note around a displayed point, moved to be whole on the page. */
export function noteAt([x, y]: PdfPoint, page: PdfPageGeometry): PdfRect {
    const { width, height } = pdfDisplayedSize(page);
    const left = Math.max(0, Math.min(x - NOTE_SIZE / 2, width - NOTE_SIZE));
    const top = Math.max(0, Math.min(y - NOTE_SIZE / 2, height - NOTE_SIZE));
    return displayedRectToPdf([left, top, left + NOTE_SIZE, top + NOTE_SIZE], page).map(round) as PdfRect;
}

/** Moves a rectangle by a displayed distance, and keeps it whole on the page. */
export function moveRect(rect: PdfRect, [dx, dy]: PdfPoint, page: PdfPageGeometry): PdfRect {
    const { width, height } = pdfDisplayedSize(page);
    const [x0, y0, x1, y1] = pdfRectToDisplayed(rect, page);
    const left = Math.max(0, Math.min(x0 + dx, width - (x1 - x0)));
    const top = Math.max(0, Math.min(y0 + dy, height - (y1 - y0)));
    return displayedRectToPdf([left, top, left + x1 - x0, top + y1 - y0], page).map(round) as PdfRect;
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

/**
 * The quadrilaterals of a highlight, from the displayed rectangles of its text on a page that the user may have turned.
 * The text is taken to be upright on the page as the file displays it: labels that go up, side by side, are one line.
 */
export function quadsOf(rects: PdfRect[], turned: PdfPageGeometry, page: PdfPageGeometry): number[][] {
    const upright = rects.map((rect) => pdfRectToDisplayed(displayedRectToPdf(rect, turned), page));
    return joinLines(upright).map(([x0, y0, x1, y1]) =>
        (
            [
                [x0, y0],
                [x1, y0],
                [x1, y1],
                [x0, y1],
            ] as PdfPoint[]
        ).flatMap((corner) => displayedToPdf(corner, page).map(round)),
    );
}

/** The displayed corners of a quadrilateral. */
export function displayedQuad(quad: number[], page: PdfPageGeometry): PdfPoint[] {
    return [0, 2, 4, 6].map((index) => pdfToDisplayed([quad[index], quad[index + 1]], page));
}

/** The displayed rectangles that a shape covers. */
function displayedParts(shape: PdfAnnotationShape, page: PdfPageGeometry): PdfRect[] {
    if (shape.type !== 'highlight') return [pdfRectToDisplayed(shape.rect, page)];
    return shape.quads.map((quad) => boundsOf(displayedQuad(quad, page)));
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

/** What is at a displayed point: the smallest, as a rectangle can be around others. */
export function findAt<T extends { shape: PdfAnnotationShape }>(
    items: T[],
    [x, y]: PdfPoint,
    page: PdfPageGeometry,
    /** The smallest side of a target, in points of the displayed page. */
    minSide: number,
): T | undefined {
    const hits = items.flatMap((item) =>
        displayedParts(item.shape, page)
            .filter(([x0, y0, x1, y1]) => {
                const marginX = Math.max(0, (minSide - (x1 - x0)) / 2);
                const marginY = Math.max(0, (minSide - (y1 - y0)) / 2);
                return x >= x0 - marginX && x <= x1 + marginX && y >= y0 - marginY && y <= y1 + marginY;
            })
            .map((part) => ({ item, area: area(part) })),
    );
    return hits.sort((a, b) => a.area - b.area)[0]?.item;
}
