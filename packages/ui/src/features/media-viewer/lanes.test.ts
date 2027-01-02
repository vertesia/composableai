import { expect, it } from 'vitest';
import { assignLanes } from './lanes.js';

const lanesOf = (places: [left: number, width: number][], gap = 2) =>
    assignLanes(
        places.map(([left, width]) => ({ left, width })),
        gap,
    ).map(({ left, width, lane }) => [left, width, lane]);

it('puts what overlaps below, and uses the first lane where there is room again', () => {
    expect(
        lanesOf([
            [30, 10],
            [0, 20],
            [10, 15],
            [22, 5],
        ]),
    ).toEqual([
        [0, 20, 0],
        [10, 15, 1],
        [22, 5, 0],
        [30, 10, 0],
    ]);
});

it('keeps a space between two on a lane, and the longest of those with the same start first', () => {
    expect(
        lanesOf([
            [0, 10],
            [0, 20],
            [21, 5],
            [22, 5],
        ]),
    ).toEqual([
        [0, 20, 0],
        [0, 10, 1],
        [21, 5, 1],
        [22, 5, 0],
    ]);
    expect(lanesOf([])).toEqual([]);
});
