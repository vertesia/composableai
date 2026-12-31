import {
    type PdfPageGeometry,
    type PdfPoint,
    type PdfRect,
    pdfDisplayedSize,
    pdfRectToDisplayed,
    pdfToDisplayed,
} from '@vertesia/common';
import { describe, expect, it } from 'vitest';
import type { PdfViewRotation } from '../pageLayout.js';
import {
    clientToDisplayed,
    displayedBounds,
    displayedQuad,
    displayedRotation,
    findAt,
    fitBetween,
    handlesOf,
    markLineOf,
    moveShape,
    noteAt,
    quadsOf,
    rectBetween,
    shapeBetween,
    stampAt,
    strokesOf,
    strokeThrough,
    turnPage,
    wholePage,
} from './geometry.js';
import type { PdfAnnotationShape } from './types.js';

const ROTATIONS = [0, 90, 180, 270] as const;
/** Shows 360 by 280 points of the page, not from its origin. */
const page: PdfPageGeometry = { crop_box: [20, 10, 380, 290], rotation: 0 };
const turns = ROTATIONS.flatMap((file) =>
    ROTATIONS.map((user): [PdfPageGeometry, PdfViewRotation] => [{ ...page, rotation: file }, user]),
);

describe('places on a page', () => {
    it.each(turns)('draws a rectangle where it was made, on %j turned by %i', (geometry, rotation) => {
        const turned = turnPage(geometry, rotation);
        const rect = rectBetween([110, 90], [30, 40], turned);
        if (!rect) throw new Error('No rectangle');
        expect(pdfRectToDisplayed(rect, turned)).toEqual([30, 40, 110, 90]);
        expect(rect[0]).toBeGreaterThanOrEqual(20);
        expect(rect[3]).toBeLessThanOrEqual(290);
    });

    it('cuts a rectangle to the page, and takes a slip for a click', () => {
        expect(rectBetween([-50, -50], [100, 100], page)).toEqual([20, 190, 120, 290]);
        expect(rectBetween([50, 50], [52, 90], page)).toBeUndefined();
    });

    it('keeps a note and a moved rectangle whole on the page', () => {
        const note = noteAt([100, 100], page);
        expect(note).toEqual({ type: 'text', rect: [110, 180, 130, 200] });
        expect(noteAt([0, 0], page)).toEqual({ type: 'text', rect: [20, 270, 40, 290] });
        expect(moveShape(note, [5, 10], page)).toEqual({ type: 'text', rect: [115, 170, 135, 190] });
        expect(moveShape(note, [1000, 1000], page)).toEqual({ type: 'text', rect: [360, 10, 380, 30] });
    });

    it.each(turns)('keeps the ends of an arrow in their order, on %j turned by %i', (geometry, rotation) => {
        const turned = turnPage(geometry, rotation);
        const ends = (shape?: PdfAnnotationShape) =>
            shape?.type === 'line' ? shape.points.map((point) => pdfToDisplayed(point, turned)) : undefined;
        const arrow = shapeBetween('arrow', [110, 90], [30, 90], turned);
        if (!arrow) throw new Error('No arrow');
        expect(arrow).toMatchObject({ type: 'line', arrow: true });
        // It has no height: it is not a slip.
        expect(ends(arrow)).toEqual([[110, 90], [30, 90]]); // biome-ignore format: a line of points
        expect(ends(moveShape(arrow, [-1000, 10], turned))).toEqual([[80, 100], [0, 100]]); // biome-ignore format: a line of points
        const [start, end] = handlesOf(arrow, turned);
        expect(ends(start.dragTo([100, 20]))).toEqual([[100, 20], [30, 90]]); // biome-ignore format: a line of points
        expect(ends(end.dragTo([100, 20]))).toEqual([[110, 90], [100, 20]]); // biome-ignore format: a line of points
        expect(end.dragTo([110, 91])).toBeUndefined();
    });

    it.each(turns)('writes upright for the user, on %j turned by %i', (geometry, rotation) => {
        const turned = turnPage(geometry, rotation);
        const stamp = stampAt([150, 100], turned);
        if (stamp.type !== 'stamp') throw new Error('No stamp');
        expect(displayedRotation(stamp.rotation, turned)).toBe(0);
        expect(pdfRectToDisplayed(stamp.rect, turned)).toEqual([85, 80, 215, 120]);
        const box = shapeBetween('freetext', [30, 40], [110, 90], turned);
        expect(box).toMatchObject({ rotation: stamp.rotation });
    });

    it('reads a point of the window at any zoom', () => {
        const element = document.createElement('div');
        element.getBoundingClientRect = () => new DOMRect(100, 50, 720, 560);
        expect(clientToDisplayed({ element, turned: page }, 460, 330)).toEqual([180, 140]);
    });
});

describe('quadsOf', () => {
    it.each(turns)('goes clockwise from the top left of the text, on %j turned by %i', (geometry, rotation) => {
        const turned = turnPage(geometry, rotation);
        // Where the file displays the text, then where the user sees it.
        const corners: PdfPoint[] = [
            [30, 40],
            [110, 40],
            [110, 52],
            [30, 52],
        ];
        const upright = rectBetween([30, 40], [110, 52], geometry);
        if (!upright) throw new Error('No rectangle');
        const pieces = [{ rect: pdfRectToDisplayed(upright, turned), uprightRotation: geometry.rotation }];
        const [quad, ...others] = quadsOf(pieces, turned);
        expect(others).toEqual([]);
        expect(displayedQuad(quad, geometry)).toEqual(corners);
    });

    it('joins the pieces of a line, and not two lines or two columns', () => {
        const pieces: PdfRect[] = [
            [0, 0, 40, 10],
            [42, 1, 60, 9],
            [0, 14, 30, 24],
            [100, 14, 140, 24],
        ];
        const lines = quadsOf(
            pieces.map((rect) => ({ rect, uprightRotation: 0 })),
            page,
        ).map((quad) => displayedBounds({ type: 'highlight', quads: [quad] }, page));
        expect(lines).toEqual([
            [0, 0, 60, 10],
            [0, 14, 30, 24],
            [100, 14, 140, 24],
        ]);
    });

    it('follows labels that go up, side by side, next to a line of text', () => {
        const quads = quadsOf(
            [
                { rect: [10, 20, 20, 60], uprightRotation: 90 },
                { rect: [22, 20, 32, 60], uprightRotation: 90 },
                { rect: [40, 20, 90, 30], uprightRotation: 0 },
                // On the line of the second label, after the other text.
                { rect: [22, 5, 32, 18], uprightRotation: 90 },
            ],
            page,
        );
        expect(quads.map((quad) => displayedQuad(quad, page))).toEqual([
            // From the bottom of the page to its top.
            [[10, 60], [10, 20], [20, 20], [20, 60]], // biome-ignore format: a line of points
            [[22, 60], [22, 20], [32, 20], [32, 60]], // biome-ignore format: a line of points
            [[40, 20], [90, 20], [90, 30], [40, 30]], // biome-ignore format: a line of points
            [[22, 18], [22, 5], [32, 5], [32, 18]], // biome-ignore format: a line of points
        ]);
    });
});

describe('markLineOf', () => {
    const page: PdfPageGeometry = { crop_box: [0, 0, 200, 400], rotation: 0 };
    // From the top left of the text, on a page whose y goes up.
    const quad = [10, 120, 60, 120, 60, 100, 10, 100];

    it('goes through the middle of the text, or just above its bottom', () => {
        expect(markLineOf('strikeout', quad, page)).toEqual([
            [10, 290],
            [60, 290],
        ]);
        const [start, end] = markLineOf('underline', quad, page);
        expect(start[1]).toBeCloseTo(298.7);
        expect(end[1]).toBeCloseTo(298.7);
    });

    it('stays under the text on a page that is turned', () => {
        const [[x0, y0], [x1, y1]] = markLineOf('underline', quad, { ...page, rotation: 90 });
        // The text goes down, and its bottom is on the left.
        expect([x0, x1]).toEqual([x0, x0]);
        expect(x0).toBeCloseTo(101.3);
        expect([y0, y1]).toEqual([10, 60]);
    });

    it('stays in the text when it is very small', () => {
        const [start] = markLineOf('underline', [10, 101, 60, 101, 60, 100, 10, 100], page);
        expect(start[1]).toBeCloseTo(299.5);
    });
});

describe('findAt', () => {
    it('finds the last of two marks on the same text', () => {
        const page: PdfPageGeometry = { crop_box: [0, 0, 200, 400], rotation: 0 };
        const quads = [[10, 120, 60, 120, 60, 100, 10, 100]];
        const marks = (['highlight', 'underline'] as const).map((type) => ({ shape: { type, quads } }));
        expect(findAt(marks, [30, 290], page, 1)).toBe(marks[1]);
    });

    const square = (id: string, rect: PdfRect) => ({ id, shape: { type: 'square' as const, rect } });
    const items = [square('small', [50, 50, 60, 60]), square('large', [30, 30, 200, 200])];

    it('finds the smallest of what is there, with a target large enough to click', () => {
        const at = (x: number, y: number) => findAt(items, pdfToDisplayed([x, y], page), page, 24)?.id;
        expect([at(55, 55), at(45, 45), at(100, 100), at(300, 250)]).toEqual(['small', 'small', 'large', undefined]);
    });

    it('finds the redaction of a whole page at its border only', () => {
        const all = [{ id: 'page', shape: wholePage(page) }, ...items];
        const { width, height } = pdfDisplayedSize(page);
        expect(findAt(all, [width / 2, height - 5], page, 24)?.id).toBe('page');
        expect(findAt(all, [width - 40, height - 40], page, 24)).toBeUndefined();
        const inset = { shape: { type: 'redact-area' as const, rect: [20, 20, 280, 380] as PdfRect } };
        expect(findAt([inset], [150, 200], { crop_box: [0, 0, 300, 400], rotation: 0 }, 24)).toBe(inset);
    });

    it('finds a line along it, and not in the box around it', () => {
        const line = shapeBetween('line', [40, 40], [190, 190], page);
        if (!line) throw new Error('No line');
        const all = [...items, { id: 'line', shape: line }];
        expect(findAt(all, [100, 110], page, 24)?.id).toBe('line');
        expect(findAt(all, [100, 150], page, 24)?.id).not.toBe('line');
        expect(findAt(all, [205, 205], page, 24)?.id).not.toBe('line');

        // The nearest of two that are close to each other.
        const next = shapeBetween('line', [40, 48], [190, 198], page);
        if (!next) throw new Error('No line');
        expect(findAt([...all, { id: 'next', shape: next }], [100, 108], page, 24)?.id).toBe('next');
    });

    it('finds an arrow by its head, and keeps the head on the page', () => {
        const arrow = shapeBetween('arrow', [30, 100], [130, 100], page);
        if (!arrow) throw new Error('No arrow');
        const at = (x: number, y: number) => findAt([{ shape: arrow }], [x, y], page, 6);
        expect([at(120, 94), at(120, 106)]).toEqual([{ shape: arrow }, { shape: arrow }]);
        expect(at(60, 94)).toBeUndefined();
        const [, top] = displayedBounds(moveShape(arrow, [0, -1000], page), page);
        expect(top).toBeCloseTo(0);
    });

    it('finds an oval inside it and on its line, and not in the corners around it', () => {
        const oval = { type: 'circle' as const, rect: [100, 80, 300, 280] as PdfRect };
        const at = (x: number, y: number) => findAt([{ shape: oval }], [x, y], page, 24) !== undefined;
        // Displayed from 80 to 280, and from 10 to 210.
        expect([at(180, 110), at(80, 110), at(180, 10)]).toEqual([true, true, true]);
        expect([at(85, 15), at(275, 205)]).toEqual([false, false]);
    });
});

describe('drawings of many points', () => {
    const corners: PdfPoint[] = [[30, 30], [130, 30], [30, 130]]; // biome-ignore format: a line of points
    const drawn = (points: PdfPoint[], on = page) => points.map((point) => strokeThrough([point], on)[0]);
    const polygon = { type: 'polygon' as const, points: drawn(corners) };

    it.each(turns)('moves one and gives one of its points another place, on %j turned by %i', (geometry, rotation) => {
        const turned = turnPage(geometry, rotation);
        const shape = { type: 'polygon' as const, points: drawn(corners, turned) };
        const placeOf = (changed?: PdfAnnotationShape) =>
            changed?.type === 'polygon' ? changed.points.map((point) => pdfToDisplayed(point, turned)) : undefined;
        expect(placeOf(moveShape(shape, [5, 10], turned))).toEqual([[35, 40], [135, 40], [35, 140]]); // biome-ignore format: a line of points
        const handles = handlesOf(shape, turned);
        expect(handles.map(({ at }) => at)).toEqual(corners);
        expect(placeOf(handles[1].dragTo([140, -20]))).toEqual([[30, 30], [140, 0], [30, 130]]); // biome-ignore format: a line of points
    });

    it('finds a polygon by its lines and inside it, and connected lines only along them', () => {
        const at = (shape: PdfAnnotationShape, x: number, y: number) => findAt([{ shape }], [x, y], page, 10);
        expect([at(polygon, 60, 60), at(polygon, 80, 82), at(polygon, 30, 80)]).not.toContain(undefined);
        // In the box around it.
        expect(at(polygon, 120, 120)).toBeUndefined();
        const lines = { ...polygon, type: 'polyline' as const };
        expect(at(lines, 80, 82)).toBeDefined();
        expect([at(lines, 60, 60), at(lines, 30, 80)]).toEqual([undefined, undefined]);
    });

    it('keeps only the points that a stroke needs', () => {
        const line = Array.from({ length: 51 }, (_, index): PdfPoint => [40 + index, 40 + (index % 2) / 10]);
        const stroke = strokeThrough([...line, [90, 100]], page);
        expect(stroke.map((point) => pdfToDisplayed(point, page))).toEqual([[40, 40], [90, 40], [90, 100]]); // biome-ignore format: a line of points
        // A point that is off the page is on its edge.
        expect(strokeThrough([[-10, 50]], page)).toEqual([[20, 240]]);
    });

    it('draws a stroke with the number of points that can be stored', () => {
        const zigzag = Array.from({ length: 3000 }, (_, index): PdfPoint => [index / 10, index % 2 ? 40 : 41]);
        const stroke = strokeThrough(zigzag, page);
        expect(stroke.length).toBeLessThanOrEqual(1000);
        expect(displayedBounds({ type: 'ink', strokes: [stroke] }, page)[2]).toBeCloseTo(299.9);
    });

    it('fits a drawing between two corners, also a flat one and a dot', () => {
        const ink = (...strokes: PdfPoint[][]) => ({ type: 'ink' as const, strokes: strokes.map((s) => drawn(s)) });
        const fitted = (shape: ReturnType<typeof ink>, a: PdfPoint, b: PdfPoint) => {
            const fit = fitBetween(shape, a, b, page);
            return fit && displayedBounds(fit, page);
        };
        const two = ink([[10, 10], [30, 20]], [[20, 50]]); // biome-ignore format: a line of points
        expect(fitted(two, [140, 180], [100, 100])).toEqual([100, 100, 140, 180]);
        expect(fitted(two, [100, 100], [140, 101])).toBeUndefined();
        const flat = ink([[10, 10], [30, 10]]); // biome-ignore format: a line of points
        expect(fitted(flat, [100, 100], [140, 120])).toEqual([100, 110, 140, 110]);
        expect(fitted(ink([[10, 10]]), [100, 100], [140, 120])).toEqual([120, 110, 120, 110]);
        // Not a point of it goes off the page.
        const thin = ink([[10, 10], [12, 30]]); // biome-ignore format: a line of points
        expect(fitted(thin, [0, 50], [0, 100])).toEqual([0, 50, 2, 100]);
        // The corner that is dragged goes with the pointer.
        const resized = handlesOf(two, page)[2].dragTo([50, 90]);
        expect(resized && displayedBounds(resized, page)).toEqual([10, 10, 50, 90]);
        const longer = handlesOf(flat, page)[2].dragTo([50, 90]);
        expect(longer && displayedBounds(longer, page)).toEqual([10, 10, 50, 10]);
        expect(handlesOf(ink([[10, 10]]), page)).toEqual([]);
    });

    it('keeps a drawing upright on a page that is turned another way', () => {
        const turned = turnPage(page, 90);
        const letter: PdfPoint[] = [[10, 10], [10, 50], [30, 50]]; // biome-ignore format: a line of points
        const fit = fitBetween({ type: 'ink', strokes: [drawn(letter)] }, [100, 100], [120, 140], turned, page);
        if (fit?.type !== 'ink') throw new Error('No drawing');
        const places = fit.strokes[0].map((point) => pdfToDisplayed(point, turned));
        expect(places).toEqual([[100, 100], [100, 140], [120, 140]]); // biome-ignore format: a line of points
    });

    it('draws a dot, which has no length', () => {
        expect(strokesOf({ type: 'ink', strokes: [[[20, 290]]] }, page)).toEqual([[[0, 0], [0, 0]]]); // biome-ignore format: a line of points
    });
});
