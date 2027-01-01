import type { PdfPageGeometry, PdfPageRotation, PdfRect } from '@vertesia/common';

/** Where each page of a scrolled PDF starts, when pages can have different heights. */
export interface PdfPageLayout {
    /** Height of all the pages together, in CSS pixels. */
    height: number;
    /** Height given to a page (1-based), with its padding and its label. */
    pageHeight(page: number): number;
    /** Distance from the top of the list to a page (1-based). `2.5` is the middle of page 2. */
    topOf(page: number): number;
    /** The page at a distance from the top, with the part of it above that point: `2.5` is the middle of page 2. */
    pageAt(top: number): number;
}

export function createPageLayout(pageHeights: number[]): PdfPageLayout {
    const tops = [0];
    for (const height of pageHeights) tops.push(tops[tops.length - 1] + height);
    const count = pageHeights.length;
    const indexOf = (page: number) => Math.max(0, Math.min(Math.floor(page) - 1, count - 1));
    return {
        height: tops[count],
        pageHeight: (page) => pageHeights[indexOf(page)] ?? 0,
        topOf(page) {
            const index = indexOf(page);
            return tops[index] + (page - 1 - index) * (pageHeights[index] ?? 0);
        },
        pageAt(top) {
            // The last page that starts at or above `top`.
            let low = 0;
            let high = Math.max(0, count - 1);
            while (low < high) {
                const middle = Math.ceil((low + high) / 2);
                if (tops[middle] <= top) low = middle;
                else high = middle - 1;
            }
            const height = pageHeights[low];
            return low + 1 + (height ? (top - tops[low]) / height : 0);
        },
    };
}

/** Of a page in portrait, until the size of the pages is known. */
export const A4_ASPECT_RATIO = 210 / 297;

/** How far a user turned the pages, clockwise, on top of the rotation each page has in the file. */
export type PdfViewRotation = 0 | 90 | 180 | 270;

/** A page as the file displays it, before the user turns it. */
export interface PdfPageSize {
    /** Width over height. */
    aspectRatio: number;
    /** The rotation the page has in the file, in degrees clockwise. */
    rotation: number;
    /** Where the page is in its own space, to draw on it. Absent when the page could not be read. */
    geometry?: PdfPageGeometry;
}

/** Width over height of a page once turned. */
export function turnedAspectRatio({ aspectRatio }: PdfPageSize, rotation: PdfViewRotation): number {
    return rotation % 180 === 0 ? aspectRatio : 1 / aspectRatio;
}

interface PdfDocument {
    numPages: number;
    getPage: (page: number) => Promise<{
        rotate: number;
        /** The crop box, cut to the media box. */
        view: number[];
        userUnit: number;
        getViewport: (options: { scale: number }) => { width: number; height: number };
    }>;
}

/** Pages asked for at once, so that a long document does not keep the pdf.js worker from drawing (chosen). */
const PAGES_PER_READ = 50;

export async function readPageSize(pdf: PdfDocument, page: number): Promise<PdfPageSize> {
    const loaded = await pdf.getPage(page);
    const { width, height } = loaded.getViewport({ scale: 1 });
    return {
        aspectRatio: width / height,
        rotation: loaded.rotate,
        geometry: {
            crop_box: loaded.view as PdfRect,
            rotation: loaded.rotate as PdfPageRotation,
            user_unit: loaded.userUnit,
        },
    };
}

/** Reads the size of every page. A page that cannot be read gets the size of the first one. */
export async function readPageSizes(
    pdf: PdfDocument,
    first: PdfPageSize,
    /** Called as they come, with the sizes from the first page on. */
    onRead: (sizes: PdfPageSize[]) => void,
): Promise<void> {
    const sizes = [first];
    const unread = { ...first, geometry: undefined };
    while (sizes.length < pdf.numPages) {
        const start = sizes.length + 1;
        const count = Math.min(PAGES_PER_READ, pdf.numPages - sizes.length);
        const read = Array.from({ length: count }, (_, i) => readPageSize(pdf, start + i).catch(() => unread));
        sizes.push(...(await Promise.all(read)));
        onRead([...sizes]);
    }
}
