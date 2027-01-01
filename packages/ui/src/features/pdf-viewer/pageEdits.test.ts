import { expect, it } from 'vitest';
import {
    arePagesChanged,
    leaveOutPages,
    movePages,
    type PdfPageEdit,
    pagesOfFile,
    shiftPages,
    toChangedPages,
    turnPages,
} from './pageEdits.js';

const numbers = (pages: PdfPageEdit[]) => pages.map(({ page }) => page);
const five = pagesOfFile(5);

it('moves pages together before another one, in their order', () => {
    expect(numbers(movePages(five, new Set([4, 2]), 0))).toEqual([2, 4, 1, 3, 5]);
    expect(numbers(movePages(five, new Set([1, 2]), 5))).toEqual([3, 4, 5, 1, 2]);
    // Between themselves: nothing moves.
    expect(numbers(movePages(five, new Set([2, 3]), 2))).toEqual([1, 2, 3, 4, 5]);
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
