/** A facet value's label as a button or a chip writes it: without the count of the facet ("completed (12)" → "completed"). */
/**
 * Leaves out the count a facet's label renderer writes (marked `data-facet-count`): a button or a chip says the
 * value, the list of values gives the counts.
 */
export const HIDE_FACET_COUNT = '[&_[data-facet-count]]:hidden';

export function withoutFacetCount<T>(label: T): T | string {
    return typeof label === 'string' ? label.replace(/\s*\(\d+\)$/, '').trim() : label;
}
