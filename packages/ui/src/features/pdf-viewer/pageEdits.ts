import type { PdfViewRotation } from './pageLayout.js';

/** A page of the PDF being edited: its number in the file, and by how much it was turned clockwise since. */
export interface PdfPageEdit {
    page: number;
    rotation: PdfViewRotation;
    /** Whether a new document starts with it. Never said of the first page of the list. */
    startsPart?: true;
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
    withParts(
        pages.filter(({ page }) => !selected.has(page)),
        partOfEach(pages),
    );

/** The part that each page is in, by the number of the page. */
function partOfEach(pages: PdfPageEdit[]): Map<number, number> {
    let part = 0;
    return new Map(pages.map(({ page, startsPart }) => [page, startsPart ? ++part : part]));
}

/** Marks the pages that a part starts with. Those of one part are together in the list. */
const withParts = (pages: PdfPageEdit[], parts: Map<number, number>): PdfPageEdit[] =>
    pages.map((item, i) => {
        const starts = i > 0 && parts.get(item.page) !== parts.get(pages[i - 1].page);
        if (starts === !!item.startsPart) return item;
        const { page, rotation } = item;
        return starts ? { page, rotation, startsPart: true } : { page, rotation };
    });

/** Puts the selected pages together, in their order, next to the page at `index`. They go in the part of that page. */
export function movePages(
    pages: PdfPageEdit[],
    selected: ReadonlySet<number>,
    index: number,
    isAfter: boolean,
): PdfPageEdit[] {
    const isSelected = ({ page }: PdfPageEdit) => selected.has(page);
    const stays = (item: PdfPageEdit) => !isSelected(item);
    if (!pages.some(stays)) return pages;
    const parts = partOfEach(pages);
    const joined = parts.get(pages[index].page) ?? 0;
    for (const page of selected) parts.set(page, joined);
    const at = index + (isAfter ? 1 : 0);
    return withParts(
        [...pages.slice(0, at).filter(stays), ...pages.filter(isSelected), ...pages.slice(at).filter(stays)],
        parts,
    );
}

/** Puts the selected pages one place earlier or later, together. */
export function shiftPages(pages: PdfPageEdit[], selected: ReadonlySet<number>, by: -1 | 1): PdfPageEdit[] {
    const places = pages.flatMap(({ page }, i) => (selected.has(page) ? [i] : []));
    if (places.length === 0) return pages;
    const first = places[0];
    const last = places[places.length - 1];
    const areTogether = last - first === places.length - 1;
    // Pages that are apart first come together, where the first or the last of them is.
    if (!areTogether) return movePages(pages, selected, by < 0 ? first : last, by > 0);
    const next = by < 0 ? first - 1 : last + 1;
    return pages[next] ? movePages(pages, selected, next, by > 0) : pages;
}

/** Whether a part starts with each of the selected pages. The first page of all always starts one. */
export const startParts = (pages: PdfPageEdit[], selected: ReadonlySet<number>): boolean =>
    pages.slice(1).every(({ page, startsPart }) => startsPart || !selected.has(page));

/** Starts a part with each of the selected pages, or joins it with the one before when they all start one. */
export function togglePartStarts(pages: PdfPageEdit[], selected: ReadonlySet<number>): PdfPageEdit[] {
    const starts = !startParts(pages, selected);
    return pages.map((item, i) => {
        if (i === 0 || !selected.has(item.page) || !!item.startsPart === starts) return item;
        const { page, rotation } = item;
        return starts ? { page, rotation, startsPart: true } : { page, rotation };
    });
}

export function partsOf(pages: PdfPageEdit[]): PdfPageEdit[][] {
    const parts: PdfPageEdit[][] = [];
    for (const item of pages) {
        if (item.startsPart || parts.length === 0) parts.push([]);
        parts[parts.length - 1].push(item);
    }
    return parts;
}

export const arePagesChanged = (pages: PdfPageEdit[], count: number): boolean =>
    pages.length !== count ||
    pages.some(({ page, rotation, startsPart }, i) => page !== i + 1 || rotation !== 0 || startsPart);

export const toChangedPages = (pages: PdfPageEdit[]): PdfChangedPage[] =>
    pages.map(({ page, rotation }) => (rotation === 0 ? { page } : { page, rotate: rotation }));
