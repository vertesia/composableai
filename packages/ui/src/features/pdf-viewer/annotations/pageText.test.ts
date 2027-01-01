import { afterEach, describe, expect, it } from 'vitest';
import { nearestText, textIn, textRectsIn, wordsBetween } from './pageText.js';

/** A layer of text whose spans are lines, 20 high, 10 for each character. */
function textLayer(...lines: string[]) {
    const layer = document.createElement('div');
    const nodes = lines.map((line, index) => {
        const span = document.createElement('span');
        span.textContent = line;
        span.getBoundingClientRect = () => new DOMRect(0, index * 20, line.length * 10, 20);
        layer.append(span);
        return span.firstChild as Text;
    });
    document.body.append(layer);
    return { layer, nodes };
}

describe('the text of a page', () => {
    afterEach(() => {
        document.body.replaceChildren();
        Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
        Reflect.deleteProperty(Range.prototype, 'getClientRects');
    });

    it('highlights whole words, in either order', () => {
        const { nodes } = textLayer('The first line', 'and the second');
        const range = wordsBetween({ node: nodes[1], offset: 5 }, { node: nodes[0], offset: 6 });
        expect([range.startContainer, range.startOffset]).toEqual([nodes[0], 4]);
        expect([range.endContainer, range.endOffset]).toEqual([nodes[1], 7]);
        expect(wordsBetween({ node: nodes[0], offset: 5 }, { node: nodes[0], offset: 5 }).toString()).toBe('first');
    });

    it('reads only the selected part of the text of the page, without the blanks', () => {
        const { layer, nodes } = textLayer('The first line', '   ', 'and the second');
        const other = textLayer('Another page');
        const read: string[] = [];
        Range.prototype.getClientRects = function (this: Range) {
            read.push(this.toString());
            return [new DOMRect(0, 0, 10, 10), new DOMRect(0, 0, 0, 10)] as unknown as DOMRectList;
        };
        const range = document.createRange();
        range.setStart(nodes[0], 4);
        range.setEnd(nodes[2], 3);
        expect(textRectsIn(range, layer)).toHaveLength(2);
        expect(read).toEqual(['first line', 'and']);
        expect(textRectsIn(range, other.layer)).toEqual([]);
    });

    it('reads the selected text on one line', () => {
        const { layer, nodes } = textLayer('The first line', 'and the  second', ', joined', 'Not selected');
        nodes[0].parentElement?.after(document.createElement('br'));
        const range = document.createRange();
        range.setStart(nodes[0], 4);
        range.setEnd(nodes[2], 8);
        expect(textIn(range, layer)).toBe('first line and the second, joined');
        expect(textIn(range, textLayer('Another page').layer)).toBe('');
    });

    it('tells how to turn the page to read each part of the text', () => {
        const angles = ['', '-90deg', '90deg', '180deg', '-179.6deg', '12deg'];
        const { layer, nodes } = textLayer(...angles.map((angle) => `Text ${angle}`));
        for (const [index, angle] of angles.entries()) {
            if (angle) nodes[index].parentElement?.style.setProperty('--rotate', angle);
        }
        Range.prototype.getClientRects = () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList;
        const range = document.createRange();
        range.selectNodeContents(layer);
        expect(textRectsIn(range, layer).map(({ uprightRotation }) => uprightRotation)).toEqual([
            0, 90, 270, 180, 180, 0,
        ]);
    });

    it('finds the nearest text to a click beside it', () => {
        const { layer, nodes } = textLayer('The first line', 'and the second');
        Range.prototype.getBoundingClientRect = function (this: Range) {
            const line = this.startContainer === nodes[0] ? 0 : 1;
            return new DOMRect(this.startOffset * 10, line * 20, 10, 20);
        };
        expect(nearestText(layer, 55, 300)).toEqual({ node: nodes[1], offset: 5 });
        expect(nearestText(layer, 500, 0)).toEqual({ node: nodes[0], offset: nodes[0].length - 1 });
        expect(nearestText(document.createElement('div'), 0, 0)).toBeUndefined();
    });
});
