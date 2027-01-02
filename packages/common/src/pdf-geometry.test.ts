import { describe, expect, it } from 'vitest';
import {
    displayedRectToPdf,
    displayedToPdf,
    type PdfPageGeometry,
    type PdfPageRotation,
    pdfDisplayedSize,
    pdfRectToDisplayed,
    pdfToDisplayed,
    pictureGeometry,
} from './pdf-geometry.js';

/** A page cropped away from its origin: 300 wide, 400 high. */
const page = (rotation: PdfPageRotation, user_unit?: number): PdfPageGeometry => ({
    crop_box: [100, 50, 400, 450],
    rotation,
    user_unit,
});
const ROTATIONS: PdfPageRotation[] = [0, 90, 180, 270];

describe('PDF page geometry', () => {
    // The top left corner of the unrotated page is (100, 450) in PDF space. Turned clockwise, it goes to the top right,
    // then the bottom right, then the bottom left.
    it.each([
        [0, [0, 0]],
        [90, [400, 0]],
        [180, [300, 400]],
        [270, [0, 300]],
    ] as const)('turns the top left corner of the page clockwise by %i degrees', (rotation, expected) => {
        expect(pdfToDisplayed([100, 450], page(rotation))).toEqual(expected);
    });

    it('swaps width and height on a quarter turn, and applies the user unit', () => {
        expect(ROTATIONS.map((rotation) => pdfDisplayedSize(page(rotation)))).toEqual([
            { width: 300, height: 400 },
            { width: 400, height: 300 },
            { width: 300, height: 400 },
            { width: 400, height: 300 },
        ]);
        expect(pdfDisplayedSize(page(90, 2))).toEqual({ width: 800, height: 600 });
    });

    it.each(ROTATIONS.flatMap((rotation) => [1, 2.5].map((unit) => [rotation, unit] as const)))(
        'comes back to the same place at %i degrees with a user unit of %d',
        (rotation, unit) => {
            const geometry = page(rotation, unit);
            const point = displayedToPdf(pdfToDisplayed([137.25, 81.5], geometry), geometry);
            expect(point[0]).toBeCloseTo(137.25, 9);
            expect(point[1]).toBeCloseTo(81.5, 9);

            const rect = displayedRectToPdf(pdfRectToDisplayed([120, 60, 180, 75], geometry), geometry);
            for (const [i, value] of [120, 60, 180, 75].entries()) expect(rect[i]).toBeCloseTo(value, 9);
        },
    );

    it.each(ROTATIONS)('keeps the corners of a rectangle in order at %i degrees', (rotation) => {
        const [x0, y0, x1, y1] = pdfRectToDisplayed([120, 60, 180, 75], page(rotation));
        const turned = rotation === 90 || rotation === 270;
        expect([x1 - x0, y1 - y0]).toEqual(turned ? [15, 60] : [60, 15]);
    });
});

it('gives a picture the same space whichever copy of it is shown', () => {
    const space = { crop_box: [0, 0, 842, 421], rotation: 0, user_unit: 1 };
    expect(pictureGeometry({ width: 4000, height: 2000 })).toEqual(space);
    expect(pictureGeometry({ width: 1596, height: 798 })).toEqual(space);
    expect(pictureGeometry({ width: 1000, height: 2000 }).crop_box).toEqual([0, 0, 421, 842]);
});
