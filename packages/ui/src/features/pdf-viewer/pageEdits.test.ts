import { expect, it } from 'vitest';
import {
    arePagesChanged,
    leaveOutPages,
    movePages,
    type PdfPageEdit,
    pagesOfFile,
    partsOf,
    shiftPages,
    toChangedPages,
    togglePartStarts,
    turnPages,
} from './pageEdits.js';

const numbers = (pages: PdfPageEdit[]) => pages.map(({ page }) => page);
const five = pagesOfFile(5);

it('moves pages together before another one, in their order', () => {
    expect(numbers(movePages(five, new Set([4, 2]), 0, false))).toEqual([2, 4, 1, 3, 5]);
    expect(numbers(movePages(five, new Set([1, 2]), 4, true))).toEqual([3, 4, 5, 1, 2]);
    // Between themselves: nothing moves.
    expect(numbers(movePages(five, new Set([2, 3]), 2, false))).toEqual([1, 2, 3, 4, 5]);
});

it('moves pages by one place, and brings together first those that are apart', () => {
    expect(numbers(shiftPages(five, new Set([3]), -1))).toEqual([1, 3, 2, 4, 5]);
    expect(numbers(shiftPages(five, new Set([2, 3]), 1))).toEqual([1, 4, 2, 3, 5]);
    expect(numbers(shiftPages(five, new Set([2, 5]), -1))).toEqual([1, 2, 5, 3, 4]);
    expect(numbers(shiftPages(five, new Set([1, 4]), 1))).toEqual([2, 3, 1, 4, 5]);
    expect(numbers(shiftPages(five, new Set([1]), -1))).toEqual([1, 2, 3, 4, 5]);
    expect(numbers(shiftPages(five, new Set([5]), 1))).toEqual([1, 2, 3, 4, 5]);
    expect(shiftPages(five, new Set(), 1)).toBe(five);
});

it('tells the pages as the server takes them, and when nothing is left to change', () => {
    const turned = turnPages(five, new Set([2]), 270);
    expect(toChangedPages(leaveOutPages(turned, new Set([1, 4, 5])))).toEqual([{ page: 2, rotate: 270 }, { page: 3 }]);
    expect(arePagesChanged(five, 5)).toBe(false);
    expect(arePagesChanged(turned, 5)).toBe(true);
    expect(arePagesChanged(turnPages(turned, new Set([2]), 90), 5)).toBe(false);
    // The last pages are missing: the others are all at their place.
    expect(arePagesChanged(leaveOutPages(five, new Set([5])), 5)).toBe(true);
});

it('keeps the documents apart when their pages move or are left out', () => {
    const split = togglePartStarts(five, new Set([1, 3, 5]));
    const parts = (pages: PdfPageEdit[]) => partsOf(pages).map(numbers);
    expect(parts(split)).toEqual([[1, 2], [3, 4], [5]]);
    // The next page starts the document then.
    expect(parts(leaveOutPages(split, new Set([3])))).toEqual([[1, 2], [4], [5]]);
    expect(parts(leaveOutPages(split, new Set([1, 2])))).toEqual([[3, 4], [5]]);
    expect(parts(movePages(split, new Set([3]), 0, false))).toEqual([[3, 1, 2], [4], [5]]);
    // Between two documents: in the one of the page that it is next to.
    expect(parts(movePages(split, new Set([1]), 2, false))).toEqual([[2], [1, 3, 4], [5]]);
    expect(parts(movePages(split, new Set([1]), 1, true))).toEqual([[2, 1], [3, 4], [5]]);
    expect(parts(movePages(split, new Set([2]), 2, false))).toEqual([[1], [2, 3, 4], [5]]);
    // Dropped where it was.
    expect(movePages(split, new Set([3]), 2, true)).toEqual(split);
    expect(parts(shiftPages(split, new Set([5]), -1))).toEqual([
        [1, 2],
        [3, 5, 4],
    ]);
    expect(movePages(split, new Set([1, 2, 3, 4, 5]), 4, true)).toBe(split);
    expect(shiftPages(split, new Set([1, 2, 3, 4, 5]), 1)).toBe(split);
});

it('starts a document with each of the chosen pages, and joins them again', () => {
    const split = togglePartStarts(five, new Set([2, 3]));
    expect(arePagesChanged(split, 5)).toBe(true);
    expect(toChangedPages(split)).toEqual([1, 2, 3, 4, 5].map((page) => ({ page })));
    // One of them starts none yet.
    expect(partsOf(togglePartStarts(split, new Set([3, 4])))).toHaveLength(4);
    expect(togglePartStarts(split, new Set([2, 3]))).toEqual(five);
    expect(togglePartStarts(five, new Set([1]))).toEqual(five);
});
