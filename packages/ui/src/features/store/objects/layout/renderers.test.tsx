import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import renderers from './renderers';

describe('number cells', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('reuses one formatter per renderer and keeps column options separate', () => {
        const numberFormat = vi.spyOn(Intl, 'NumberFormat');
        const quantity = renderers.number(new URLSearchParams('decimals=0'));
        const price = renderers.number(new URLSearchParams('currency=USD&decimals=2'));
        expect(numberFormat).not.toHaveBeenCalled();

        const { container } = render(
            <table>
                <tbody>
                    <tr>
                        {quantity('1234.6', 0)}
                        {price(12.5, 1)}
                    </tr>
                    <tr>
                        {quantity(Infinity, 0)}
                        {price('invalid', 1)}
                    </tr>
                </tbody>
            </table>,
        );

        expect(Array.from(container.querySelectorAll('td'), (cell) => cell.textContent)).toEqual([
            '1,235',
            '$12.50',
            '0',
            '$0.00',
        ]);
        expect(numberFormat).toHaveBeenCalledTimes(2);
    });

    it.each(['currency=INVALID', 'decimals=-1'])('rejects %s only when rendering a cell', (options) => {
        const cell = renderers.number(new URLSearchParams(options));
        expect(() => cell(1, 0)).toThrow(RangeError);
    });
});
