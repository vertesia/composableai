/**
 * Percentage formatting, shared by every renderer of a template
 */

import type { FieldTemplate } from '../types.js';

/**
 * The percentage a value stands for.
 *
 * Without a scale it is guessed: a number between -1 and 1 is taken for a fraction, so 0.25 is 25% but a
 * percentage below one, such as 0.5%, comes out as 50%. Templates that can hold such values name their scale.
 */
export function toPercentage(value: number, scale?: FieldTemplate['percentScale']): number {
    const isFraction = scale ? scale === 'fraction' : value < 1 && value > -1;
    return isFraction ? value * 100 : value;
}

/**
 * Format a value of a `percent` field or column
 */
export function formatPercentage(
    value: number,
    field: Pick<FieldTemplate, 'percentScale' | 'decimals'>,
    locale = 'en-US',
): string {
    // Not a destructuring default: the schema accepts null.
    const decimals = field.decimals ?? 1;
    // Rounded by toFixed: Intl rounds some halves the other way, and only writes the number in the locale here.
    const rounded = Number(toPercentage(value, field.percentScale).toFixed(decimals));
    const text = new Intl.NumberFormat(locale, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
        useGrouping: false,
    }).format(rounded);
    return `${text}%`;
}
