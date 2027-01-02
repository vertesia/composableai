/**
 * Conversion between the two coordinate systems used for a place on a PDF page. Every reader and writer of a place on
 * a page uses these functions, so that a mark is drawn, stored and applied at the same place.
 *
 * - **PDF space**: the page's own user space, as annotations in a PDF file use it. The origin is where the file puts
 *   it, `y` goes up, and the page's rotation and crop box are not applied.
 * - **Displayed space**: the page as a viewer shows it at 100%, in points (1/72 inch). The origin is the top left
 *   corner, `y` goes down, and the rotation, the crop box and the user unit are applied. Text layouts use it.
 *
 * Rotations are multiples of 90 degrees, so a rectangle stays a rectangle in both.
 */

export type PdfPageRotation = 0 | 90 | 180 | 270;

/** `[x, y]` */
export type PdfPoint = [number, number];

/** `[x0, y0, x1, y1]`, with `x0 <= x1` and `y0 <= y1`. */
export type PdfRect = [number, number, number, number];

/** What the conversion needs to know about a page. */
export interface PdfPageGeometry {
    /** The visible part of the page, in PDF space: its crop box, cut to its media box. */
    crop_box: PdfRect;
    /** Clockwise rotation at which the page is displayed. */
    rotation: PdfPageRotation;
    /** Points per unit of PDF space (`/UserUnit`). 1 when absent. */
    user_unit?: number;
}

/** Points per inch, for places given in inches from the top left corner of the page. */
export const PDF_POINTS_PER_INCH = 72;

/** Width and height of the page as displayed, in points. */
export function pdfDisplayedSize({ crop_box, rotation, user_unit = 1 }: PdfPageGeometry): {
    width: number;
    height: number;
} {
    const width = (crop_box[2] - crop_box[0]) * user_unit;
    const height = (crop_box[3] - crop_box[1]) * user_unit;
    return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

/** Where a point of PDF space is displayed. */
export function pdfToDisplayed([x, y]: PdfPoint, page: PdfPageGeometry): PdfPoint {
    const [x0, y0, x1, y1] = page.crop_box;
    const unit = page.user_unit ?? 1;
    switch (page.rotation) {
        case 0:
            return [(x - x0) * unit, (y1 - y) * unit];
        case 90:
            return [(y - y0) * unit, (x - x0) * unit];
        case 180:
            return [(x1 - x) * unit, (y - y0) * unit];
        case 270:
            return [(y1 - y) * unit, (x1 - x) * unit];
    }
}

/** The point of PDF space displayed at a place: the inverse of {@link pdfToDisplayed}. */
export function displayedToPdf([x, y]: PdfPoint, page: PdfPageGeometry): PdfPoint {
    const [x0, y0, x1, y1] = page.crop_box;
    const unit = page.user_unit ?? 1;
    const [u, v] = [x / unit, y / unit];
    switch (page.rotation) {
        case 0:
            return [x0 + u, y1 - v];
        case 90:
            return [x0 + v, y0 + u];
        case 180:
            return [x1 - u, y0 + v];
        case 270:
            return [x1 - v, y1 - u];
    }
}

/** Where a rectangle of PDF space is displayed. */
export function pdfRectToDisplayed(rect: PdfRect, page: PdfPageGeometry): PdfRect {
    return rectAround(pdfToDisplayed([rect[0], rect[1]], page), pdfToDisplayed([rect[2], rect[3]], page));
}

/** The rectangle of PDF space displayed at a place: the inverse of {@link pdfRectToDisplayed}. */
export function displayedRectToPdf(rect: PdfRect, page: PdfPageGeometry): PdfRect {
    return rectAround(displayedToPdf([rect[0], rect[1]], page), displayedToPdf([rect[2], rect[3]], page));
}

function rectAround(a: PdfPoint, b: PdfPoint): PdfRect {
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

/**
 * The longest side of a picture, in points: that of an A4 page. So the places do not depend on which copy of it is shown,
 * and notes, stamps and text have the size that they have on the page of a PDF.
 */
const LONGEST_SIDE = 842;

/** The space of the annotations of a picture, which starts at its bottom left corner, as that of a page. */
export function pictureGeometry({ width, height }: { width: number; height: number }): PdfPageGeometry {
    const toPoints = (pixels: number) => (pixels * LONGEST_SIDE) / Math.max(width, height);
    return { crop_box: [0, 0, toPoints(width), toPoints(height)], rotation: 0, user_unit: 1 };
}
