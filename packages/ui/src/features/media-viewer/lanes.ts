/**
 * Puts what overlaps on lanes below each other: each on the first one where there is room, from left to right. They are
 * returned in that order.
 */
export function assignLanes<T extends { left: number; width: number }>(
    places: readonly T[],
    gap: number,
): (T & { lane: number })[] {
    /** Where there is room on each lane. */
    const ends: number[] = [];
    return [...places]
        .sort((a, b) => a.left - b.left || b.width - a.width)
        .map((place) => {
            const free = ends.findIndex((end) => end <= place.left);
            const lane = free < 0 ? ends.length : free;
            ends[lane] = place.left + place.width + gap;
            return { ...place, lane };
        });
}
