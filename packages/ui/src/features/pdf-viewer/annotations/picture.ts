import { createContext } from 'react';

/** Whether what the annotations are on is a picture: it has one page, no text, and any color under the lines. */
export const PictureContext = createContext(false);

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
