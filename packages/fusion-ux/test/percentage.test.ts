import { describe, expect, it } from 'vitest';
import { formatPercentage } from '../src/render/percentage.js';
import { generateSampleData } from '../src/render/textPreview.js';
import type { FragmentTemplate } from '../src/types.js';
import { validateTemplate } from '../src/validation/index.js';

describe('formatPercentage', () => {
    it.each([
        // Without a scale, the display of the fragments that already exist.
        [0.25, {}, '25.0%'],
        [0.5, {}, '50.0%'],
        [-0.5, {}, '-50.0%'],
        [0, {}, '0.0%'],
        [1, {}, '1.0%'],
        [25, {}, '25.0%'],
        [1234.5, { decimals: 2 }, '1234.50%'],
        [1.005, { decimals: 2 }, '1.00%'],
        [0.185, { decimals: 0 }, '19%'],
        // The schema accepts null, which means the default.
        [0.185, { decimals: null }, '18.5%'],
        // With one, no value is guessed.
        [0.5, { percentScale: 'percent' }, '0.5%'],
        [-0.25, { percentScale: 'percent', decimals: 2 }, '-0.25%'],
        [25, { percentScale: 'percent' }, '25.0%'],
        [0.5, { percentScale: 'fraction' }, '50.0%'],
        [1.2, { percentScale: 'fraction' }, '120.0%'],
        [1, { percentScale: 'fraction' }, '100.0%'],
    ] as const)('writes %d with %j as %s', (value, options, text) => {
        expect(formatPercentage(value, options as Parameters<typeof formatPercentage>[1])).toBe(text);
    });

    it('writes the number in the given language', () => {
        expect(formatPercentage(0.125, {}, 'fr')).toBe('12,5%');
    });
});

describe('percentScale in a template', () => {
    const template = (percentScale: string) => ({
        sections: [
            { title: 'Rates', fields: [{ label: 'Rate', key: 'rate', format: 'percent', percentScale }] },
            {
                title: 'Rows',
                layout: 'table',
                dataKey: 'rows',
                columns: [{ header: 'Rate', key: 'rate', format: 'percent', percentScale }],
            },
        ],
    });

    it.each(['fraction', 'percent'])('accepts %s on fields and columns', (scale) => {
        expect(validateTemplate(template(scale), ['rate', 'rows'])).toEqual({ valid: true, errors: [] });
    });

    it('rejects another scale', () => {
        expect(validateTemplate(template('ratio'), ['rate', 'rows']).valid).toBe(false);
    });

    it('generates a sample value of that scale', () => {
        expect(generateSampleData(template('fraction') as FragmentTemplate, ['rate'])).toEqual({ rate: 0.25 });
        expect(generateSampleData(template('percent') as FragmentTemplate, ['rate'])).toEqual({ rate: 25 });
    });
});
