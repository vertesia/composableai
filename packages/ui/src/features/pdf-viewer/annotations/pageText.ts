import type { PdfPageRotation } from '@vertesia/common';

/** A place in the text of a page. */
export interface TextPlace {
    node: Text;
    offset: number;
}

function textNodesOf(textLayer: Element): Text[] {
    const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        if (node.data.trim()) nodes.push(node);
    }
    return nodes;
}

/** The rotation at which a page shows a text upright: pdf.js gives the angle of the text on the page itself. */
function uprightRotationOf(node: Text): PdfPageRotation {
    const angle = Number.parseFloat(node.parentElement?.style.getPropertyValue('--rotate') ?? '') || 0;
    return ((((Math.round(-angle / 90) % 4) + 4) % 4) * 90) as PdfPageRotation;
}

/** Where the part of a range that is on a page is drawn. The range itself also gives the boxes around the text. */
export function textRectsIn(range: Range, textLayer: Element): { rect: DOMRect; uprightRotation: PdfPageRotation }[] {
    return textNodesOf(textLayer).flatMap((node) => {
        if (!range.intersectsNode(node)) return [];
        const start = node === range.startContainer ? range.startOffset : 0;
        const end = node === range.endContainer ? range.endOffset : node.length;
        if (!node.data.slice(start, end).trim()) return [];
        const part = document.createRange();
        part.setStart(node, start);
        part.setEnd(node, end);
        const uprightRotation = uprightRotationOf(node);
        return [...part.getClientRects()].flatMap((rect) =>
            rect.width > 0 && rect.height > 0 ? [{ rect, uprightRotation }] : [],
        );
    });
}

/** The text of the part of a range that is on a page, on one line. */
export function textIn(range: Range, textLayer: Element): string {
    const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let text = '';
    while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!range.intersectsNode(node)) continue;
        if (node instanceof Text) {
            const start = node === range.startContainer ? range.startOffset : 0;
            const end = node === range.endContainer ? range.endOffset : node.length;
            text += node.data.slice(start, end);
        } else if (node.nodeName === 'BR') {
            // The end of a line.
            text += ' ';
        }
    }
    return text.replace(/\s+/g, ' ').trim();
}

function distanceTo({ left, top, right, bottom }: DOMRect, x: number, y: number): number {
    return Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
}

function nearestOf<T>(items: T[], rectOf: (item: T) => DOMRect | undefined, x: number, y: number): T | undefined {
    let nearest: { item: T; distance: number } | undefined;
    for (const item of items) {
        const rect = rectOf(item);
        if (!rect?.width || !rect.height) continue;
        const distance = distanceTo(rect, x, y);
        if (!nearest || distance < nearest.distance) nearest = { item, distance };
    }
    return nearest?.item;
}

/**
 * The character of a page that is the nearest to a point of the window, also when the point is scrolled out of view, where
 * the browser finds no caret. None on a page without text, such as a scan.
 */
export function nearestText(textLayer: Element, x: number, y: number): TextPlace | undefined {
    const node = nearestOf(textNodesOf(textLayer), (text) => text.parentElement?.getBoundingClientRect(), x, y);
    if (!node) return undefined;
    const range = document.createRange();
    const rectAt = (offset: number) => {
        range.setStart(node, offset);
        range.setEnd(node, offset + 1);
        return range.getBoundingClientRect();
    };
    return { node, offset: nearestOf([...Array(node.length).keys()], rectAt, x, y) ?? 0 };
}

/** The word at a place, in any script. */
function wordAt({ node, offset }: TextPlace): { start: number; end: number } {
    const words = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(node.data);
    const word = words.containing(Math.max(0, Math.min(offset, node.length - 1)));
    return word ? { start: word.index, end: word.index + word.segment.length } : { start: 0, end: node.length };
}

/** The word at a place, to read it out. */
export function wordTextAt(place: TextPlace): string {
    const { start, end } = wordAt(place);
    return place.node.data.slice(start, end);
}

/** The words from one place to another, in either order. */
export function wordsBetween(a: TextPlace, b: TextPlace): Range {
    const isBefore =
        a.node === b.node
            ? a.offset <= b.offset
            : (a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const [first, last] = isBefore ? [a, b] : [b, a];
    const range = document.createRange();
    range.setStart(first.node, wordAt(first).start);
    range.setEnd(last.node, wordAt(last).end);
    return range;
}
