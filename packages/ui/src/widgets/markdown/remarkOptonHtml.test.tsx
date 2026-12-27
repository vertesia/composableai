// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MarkdownRenderer } from './MarkdownRenderer.js';
import { parseSafeHtmlTable } from './remarkOptonHtml.js';

afterEach(cleanup);

const APPLE_10K_OPTON_MARKDOWN = [
    '## Note 4 – Financial Instruments',
    '',
    'Cash, Cash Equivalents and Marketable Securities',
    '',
    '<table> <tr><th></th><th colspan="7">2023</th></tr> <tr><th></th><th>Adjusted Cost</th><th>Unrealized Gains</th><th>Unrealized Losses</th><th>Fair Value</th><th>Cash and Cash Equivalents</th><th>Current Marketable Securities</th><th>Non-Current Marketable Securities</th></tr> <tr><td>Cash</td><td>\\$ 28,359</td><td>\\$ —</td><td>\\$ —</td><td>\\$ 28,359</td><td>\\$ 28,359</td><td>\\$ —</td><td>\\$ —</td></tr> <tr><td colspan="8">Level 1:</td></tr> <tr><td>Money market funds</td><td>481</td><td>—</td><td>—</td><td>481</td><td>481</td><td>—</td><td>—</td></tr> <tr><td colspan="8">Level 2 <sup>(1)</sup>:</td></tr> <tr><td>U.S. Treasury securities</td><td>19,406</td><td>—</td><td>(1,292)</td><td>18,114</td><td>—</td><td>5,468</td><td>12,646</td></tr> </table>',
].join('\n');

describe('remarkOptonHtml & MarkdownRenderer Opton HTML tables', () => {
    it('renders Opton financial HTML tables with colspan, sup, and unescaped currency', () => {
        const { container } = render(<MarkdownRenderer>{APPLE_10K_OPTON_MARKDOWN}</MarkdownRenderer>);

        const table = container.querySelector('table');
        expect(table).not.toBeNull();
        // Wrapped in MarkdownTable's horizontal scroll container
        expect(table?.parentElement?.className).toContain('overflow-x-auto');

        const th2023 = container.querySelector('th[colspan="7"]');
        expect(th2023?.textContent).toBe('2023');

        const level2Cell = container.querySelectorAll('td[colspan="8"]')[1];
        expect(level2Cell?.textContent).toBe('Level 2 (1):');
        expect(level2Cell?.querySelector('sup')?.textContent).toBe('(1)');

        // Escaped \$ in HTML cells renders cleanly as $
        const allCells = Array.from(container.querySelectorAll('td')).map((td) => td.textContent);
        expect(allCells).toContain('$ 28,359');
        expect(allCells).toContain('$ —');
        expect(allCells.some((text) => text?.includes('\\$'))).toBe(false);

        // No raw <table> markup leaked into visible text
        expect(container.textContent).not.toContain('<table>');
        expect(container.textContent).not.toContain('<tr>');
    });

    it('supports rowspan, scope, align, thead/tbody/tfoot, entities, and inline br/sub/sup', () => {
        const md = [
            '<table>',
            '<thead><tr><th scope="col" rowspan="2">Item</th><th scope="col" align="right">Q1 &amp; Q2</th></tr></thead>',
            '<tbody><tr><td>H<sub>2</sub>O<br/>Line 2</td><td align="right">&pound;1,250 &mdash; net</td></tr></tbody>',
            '</table>',
            '',
            'Footnote<sup>(2)</sup> and CO<sub>2</sub><br>Next line.',
        ].join('\n');

        const { container } = render(<MarkdownRenderer>{md}</MarkdownRenderer>);

        expect(container.querySelector('th[rowspan="2"][scope="col"]')?.textContent).toBe('Item');
        expect(container.querySelector('th[data-align="right"]')?.textContent).toBe('Q1 & Q2');
        expect(container.querySelector('th[data-align="right"]')?.className).toContain('md-align-right');
        expect(container.querySelector('tbody td sub')?.textContent).toBe('2');
        expect(container.querySelector('tbody td br')).not.toBeNull();
        expect(container.querySelector('tbody td[data-align="right"]')?.textContent).toBe('£1,250 — net');

        const paragraph = container.querySelector('p');
        expect(paragraph?.querySelector('sup')?.textContent).toBe('(2)');
        expect(paragraph?.querySelector('sub')?.textContent).toBe('2');
        expect(paragraph?.querySelector('br')).not.toBeNull();
    });

    it('strips scripts, event handlers, styles, iframes, images, and links inside HTML tables (XSS-safe)', () => {
        const malicious = [
            '<table onclick="alert(1)" style="background:red">',
            '<tr><th colspan="999" onmouseover="evil()">Safe</th><script>alert("xss")</script></tr>',
            '<tr><td><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">click</a><iframe src="https://evil.test"></iframe>Hello</td></tr>',
            '</table>',
        ].join('');

        const { container } = render(<MarkdownRenderer>{malicious}</MarkdownRenderer>);

        expect(container.querySelector('script')).toBeNull();
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('iframe')).toBeNull();
        expect(container.querySelector('a')).toBeNull();
        expect(container.querySelector('table')?.getAttribute('onclick')).toBeNull();
        expect(container.querySelector('table')?.getAttribute('style')).toBeNull();
        // colspan > 100 is rejected
        expect(container.querySelector('th')?.getAttribute('colspan')).toBeNull();
        expect(container.querySelector('th')?.getAttribute('onmouseover')).toBeNull();
        expect(container.textContent).not.toContain('alert("xss")');
        expect(container.textContent).toContain('Safe');
        expect(container.textContent).toContain('Hello');
    });

    it('ignores non-table HTML blocks so arbitrary raw HTML remains inert', () => {
        expect(parseSafeHtmlTable('<div><script>alert(1)</script></div>')).toBeNull();
        const { container } = render(<MarkdownRenderer>{'<script>alert(1)</script>'}</MarkdownRenderer>);
        expect(container.querySelector('script')).toBeNull();
    });
});
