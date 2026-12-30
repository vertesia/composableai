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
    findAt,
    moveRect,
    noteAt,
    quadsOf,
    rectBetween,
    turnPage,
} from './geometry.js';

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
        expect(noteAt([100, 100], page)).toEqual([110, 180, 130, 200]);
        expect(noteAt([0, 0], page)).toEqual([20, 270, 40, 290]);
        expect(moveRect([110, 180, 130, 200], [5, 10], page)).toEqual([115, 170, 135, 190]);
        expect(moveRect([110, 180, 130, 200], [1000, 1000], page)).toEqual([360, 10, 380, 30]);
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
});
