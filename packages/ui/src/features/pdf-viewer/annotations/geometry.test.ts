import {
    type PdfPageGeometry,
    type PdfPoint,
    type PdfRect,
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
    handlesOf,
    moveShape,
    noteAt,
    quadsOf,
    rectBetween,
    shapeBetween,
    stampAt,
    turnPage,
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
        const [quad, ...others] = quadsOf([pdfRectToDisplayed(upright, turned)], turned, geometry);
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
        const lines = quadsOf(pieces, page, page).map((quad) =>
            displayedBounds({ type: 'highlight', quads: [quad] }, page),
        );
        expect(lines).toEqual([
            [0, 0, 60, 10],
            [0, 14, 30, 24],
            [100, 14, 140, 24],
        ]);
    });
});

describe('findAt', () => {
    const square = (id: string, rect: PdfRect) => ({ id, shape: { type: 'square' as const, rect } });
    const items = [square('small', [50, 50, 60, 60]), square('large', [30, 30, 200, 200])];

    it('finds the smallest of what is there, with a target large enough to click', () => {
        const at = (x: number, y: number) => findAt(items, pdfToDisplayed([x, y], page), page, 24)?.id;
        expect([at(55, 55), at(45, 45), at(100, 100), at(300, 250)]).toEqual(['small', 'small', 'large', undefined]);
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
