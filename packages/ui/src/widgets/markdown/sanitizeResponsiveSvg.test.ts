import { describe, expect, it } from 'vitest';
import { sanitizeResponsiveSvg } from './ArtifactContentRenderer';

function parse(markup: string): HTMLDivElement {
    const container = document.createElement('div');
    container.innerHTML = markup;
    return container;
}

describe('sanitizeResponsiveSvg', () => {
    it('makes the SVG responsive', () => {
        const svg = parse(sanitizeResponsiveSvg('<svg width="400" height="300"><rect/></svg>')).querySelector('svg');
        expect(svg?.getAttribute('viewBox')).toBe('0 0 400 300');
        expect(svg?.getAttribute('width')).toBeNull();
        expect(svg?.getAttribute('style')).toContain('width:100%');
        expect(svg?.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
    });

    it('sanitizes after rewriting, so nothing the rewrite produces escapes the sanitizer', () => {
        // Unsanitized, the rewrite stops at the `>` inside the attribute and leaves the rest as live markup.
        const hostile =
            '<svg aria-label="a><img src=x onerror=alert(1)>" onload="alert(2)"><script>alert(3)</script>' +
            '<foreignObject><iframe src="javascript:alert(4)"></iframe></foreignObject></svg>';
        const out = parse(sanitizeResponsiveSvg(hostile));
        expect(out.querySelector('img, script, iframe, foreignObject')).toBeNull();
        const handlers = Array.from(out.querySelectorAll('*')).flatMap((element) =>
            element.getAttributeNames().filter((name) => name.toLowerCase().startsWith('on')),
        );
        expect(handlers).toEqual([]);
    });
});
