import type { PdfPageGeometry } from '@vertesia/common';
import { createContext } from 'react';

/** Whether what the annotations are on is a picture: it has one page, no text, and any color under the lines. */
export const PictureContext = createContext(false);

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

/** The relative luminance of a color, as WCAG 2 defines it. */
function luminanceOf(color: string): number {
    const [r, g, b] = [1, 3, 5].map((start) => {
        const part = Number.parseInt(color.slice(start, start + 2), 16) / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** White or black: the one that a line of this color stands out from. One of the two is then seen on any picture. */
export const outlineOf = (color: string) => (1.05 / (luminanceOf(color) + 0.05) >= 3 ? '#ffffff' : '#000000');
