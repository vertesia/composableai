/**
 * Moves an external image out of the link around it, to just after the link, and leaves the image's text in the
 * link. Such an image is a button until the user loads it (see `ExternalImageGate`), and a link must not contain
 * a button: the keyboard and a screen reader could not tell the two apart. The link also stays usable without
 * loading the image.
 */
import type { Element, ElementContent, Root } from 'hast';
import { SKIP, visit } from 'unist-util-visit';
import { externalImageHost } from './ExternalImageGate';
import { textOf } from './rehypeTableCellWrapping';

function takeExternalImages(parent: Element): Element[] {
    const images: Element[] = [];
    parent.children = parent.children.map((child): ElementContent => {
        if (child.type !== 'element') return child;
        if (child.tagName === 'img' && externalImageHost(String(child.properties.src ?? ''))) {
            images.push(child);
            return { type: 'text', value: String(child.properties.alt ?? ''), position: child.position };
        }
        images.push(...takeExternalImages(child));
        return child;
    });
    return images;
}

export function rehypeLinkedExternalImages() {
    return (tree: Root) => {
        visit(tree, 'element', (node: Element, index, parent) => {
            if (node.tagName !== 'a' || !parent || index === undefined) return;
            const images = takeExternalImages(node);
            if (images.length > 0 && !node.children.some((child) => textOf(child).trim())) {
                // Nothing names the link any more, so its address does.
                node.children.push({ type: 'text', value: String(node.properties.href ?? '') });
            }
            parent.children.splice(index + 1, 0, ...images);
            return [SKIP, index + 1 + images.length];
        });
    };
}
