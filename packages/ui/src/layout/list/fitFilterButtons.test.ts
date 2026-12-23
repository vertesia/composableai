import { describe, expect, it } from 'vitest';
import { fitFilterButtons, mergeButtonOrder } from './fitFilterButtons.js';

const items = [
    { key: 'status', width: 100 },
    { key: 'type', width: 100 },
    { key: 'date', width: 150 },
    { key: 'name', width: 80 },
];
// Search field 256, gap 8.
const base = { gap: 8, fixed: 256, others: 1, menu: 90, menuOwn: false, items };

describe('fitFilterButtons', () => {
    it('collapses nothing when every button fits, with no room kept for an empty Filter menu', () => {
        // 256 + 430 + 4 gaps = 718.
        expect(fitFilterButtons({ ...base, available: 718 })).toEqual([]);
    });

    it('keeps room for the Filter menu when it has groups of its own', () => {
        // Without name: 256 + 350 + menu 90 + 4 gaps = 728.
        expect(fitFilterButtons({ ...base, available: 728, menuOwn: true })).toEqual(['name']);
    });

    it('collapses the last buttons first, keeping room for the Filter menu that takes them', () => {
        // One pixel short of the 718 everything needs: name alone would leave 728 with the menu, too wide.
        expect(fitFilterButtons({ ...base, available: 717 })).toEqual(['date', 'name']);
        expect(fitFilterButtons({ ...base, available: 300 })).toEqual(['status', 'type', 'date', 'name']);
    });
});

describe('mergeButtonOrder', () => {
    it('keeps a collapsed button at its place and inserts a new one after the one before it on screen', () => {
        expect(mergeButtonOrder([], ['status', 'date'])).toEqual(['status', 'date']);
        expect(mergeButtonOrder(['status', 'date', 'name'], ['status', 'type', 'date'])).toEqual([
            'status',
            'type',
            'date',
            'name',
        ]);
    });
});
