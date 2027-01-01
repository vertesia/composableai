import type { PdfViewRotation } from './pageLayout.js';

/** A page of the PDF being edited: its number in the file, and by how much it was turned clockwise since. */
export interface PdfPageEdit {
    page: number;
    rotation: PdfViewRotation;
}

/** A page of the changed PDF, in the order of the list: its number in the file, and how it is turned from there. */
export interface PdfChangedPage {
    page: number;
    rotate?: 90 | 180 | 270;
}

export const pagesOfFile = (count: number): PdfPageEdit[] =>
    Array.from({ length: count }, (_, i) => ({ page: i + 1, rotation: 0 }));

export const turnPages = (pages: PdfPageEdit[], selected: ReadonlySet<number>, by: 90 | 270): PdfPageEdit[] =>
    pages.map((item) =>
        selected.has(item.page) ? { ...item, rotation: ((item.rotation + by) % 360) as PdfViewRotation } : item,
    );

export const leaveOutPages = (pages: PdfPageEdit[], selected: ReadonlySet<number>): PdfPageEdit[] =>
    pages.filter(({ page }) => !selected.has(page));

/** Puts the selected pages together, in their order, before the one that is at `index`. */
export function movePages(pages: PdfPageEdit[], selected: ReadonlySet<number>, index: number): PdfPageEdit[] {
    const isSelected = ({ page }: PdfPageEdit) => selected.has(page);
    const stays = (item: PdfPageEdit) => !isSelected(item);
    return [...pages.slice(0, index).filter(stays), ...pages.filter(isSelected), ...pages.slice(index).filter(stays)];
}

/** Puts the selected pages one place earlier or later, together. */
export function shiftPages(pages: PdfPageEdit[], selected: ReadonlySet<number>, by: -1 | 1): PdfPageEdit[] {
    const places = pages.flatMap(({ page }, i) => (selected.has(page) ? [i] : []));
    if (places.length === 0) return pages;
    const first = places[0];
    const last = places[places.length - 1];
    const areTogether = last - first === places.length - 1;
    // Pages that are apart first come together, where the first or the last of them is.
    if (!areTogether) return movePages(pages, selected, by < 0 ? first : last + 1);
    return movePages(pages, selected, by < 0 ? Math.max(0, first - 1) : Math.min(pages.length, last + 2));
}

export const arePagesChanged = (pages: PdfPageEdit[], count: number): boolean =>
    pages.length !== count || pages.some(({ page, rotation }, i) => page !== i + 1 || rotation !== 0);

export const toChangedPages = (pages: PdfPageEdit[]): PdfChangedPage[] =>
    pages.map(({ page, rotation }) => (rotation === 0 ? { page } : { page, rotate: rotation }));
