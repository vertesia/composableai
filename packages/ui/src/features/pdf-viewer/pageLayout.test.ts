import type { PdfPageGeometry } from '@vertesia/common';
import { describe, expect, it, vi } from 'vitest';
import { createPageLayout, type PdfPageSize, readPageSizes, turnedAspectRatio } from './pageLayout';

describe('createPageLayout', () => {
    const layout = createPageLayout([100, 300, 50]);

    it('places pages of different heights one after the other', () => {
        expect([1, 2, 3].map(layout.topOf)).toEqual([0, 100, 400]);
        expect([1, 2, 3].map(layout.pageHeight)).toEqual([100, 300, 50]);
        expect(layout.height).toBe(450);
    });

    it('converts a point inside a page both ways', () => {
        expect(layout.topOf(2.5)).toBe(250);
        expect(layout.pageAt(250)).toBe(2.5);
        for (const top of [0, 99, 100, 399, 400, 449]) expect(layout.topOf(layout.pageAt(top))).toBeCloseTo(top);
    });

    it('has a position without any page', () => {
        const empty = createPageLayout([]);
        expect([empty.height, empty.topOf(1), empty.pageAt(0)]).toEqual([0, 0, 1]);
    });
});

describe('readPageSizes', () => {
    it('reads every page, and gives one it cannot read the size of the first', async () => {
        const getPage = vi.fn(async (page: number) => {
            if (page === 3) throw new Error('damaged');
            return {
                rotate: page === 2 ? 90 : 0,
                view: [10, 20, 410, page === 2 ? 820 : 620],
                userUnit: 1,
                getViewport: () => ({ width: page === 2 ? 800 : 600, height: 400 }),
            };
        });
        const geometry = { crop_box: [10, 20, 410, 620], rotation: 0, user_unit: 1 } as const satisfies PdfPageGeometry;
        const first: PdfPageSize = {
            aspectRatio: 1.5,
            rotation: 0,
            geometry: { ...geometry, crop_box: [0, 0, 600, 400] },
        };
        const onRead = vi.fn();
        await readPageSizes({ numPages: 120, getPage }, first, onRead);
        expect(onRead.mock.calls.map(([read]) => read.length)).toEqual([51, 101, 120]);
        const [sizes] = onRead.mock.lastCall ?? [];
        expect(sizes.slice(0, 3)).toEqual([
            first,
            { aspectRatio: 2, rotation: 90, geometry: { crop_box: [10, 20, 410, 820], rotation: 90, user_unit: 1 } },
            // Nothing can be drawn at a place of a page that was not read.
            { ...first, geometry: undefined },
        ]);
        expect(getPage.mock.calls.map(([page]) => page)).toEqual(Array.from({ length: 119 }, (_, i) => i + 2));
    });
});

it('swaps the sides of a page turned a quarter', () => {
    const size = { aspectRatio: 0.5, rotation: 0 };
    expect([0, 90, 180, 270].map((r) => turnedAspectRatio(size, r as 0 | 90 | 180 | 270))).toEqual([0.5, 2, 0.5, 2]);
});
