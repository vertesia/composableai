import type { CSSProperties } from 'react';
import type { PdfViewRotation } from './pageLayout.js';

/** Turns a box drawn for the page as the file displays it, from the top left corner, onto the page as the user turned it. */
const TRANSFORMS: Record<PdfViewRotation, string | undefined> = {
    0: undefined,
    90: 'rotate(90deg) translateY(-100%)',
    180: 'rotate(180deg) translate(-100%, -100%)',
    270: 'rotate(270deg) translateX(-100%)',
};

/** The box of what is drawn for a page as the file displays it, turned like the page, which is drawn `width` by `height`. */
export function turnedBox(rotation: PdfViewRotation, width: number, height: number): CSSProperties | undefined {
    if (rotation === 0) return undefined;
    const box = rotation === 180 ? { width, height } : { width: height, height: width };
    return { ...box, inset: '0 auto auto 0', transformOrigin: '0 0', transform: TRANSFORMS[rotation] };
}
