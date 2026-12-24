/**
 * Moves an external image out of the link around it, to just after the link, and leaves the image's text in the
 * link. Such an image is a button until the user loads it (see `ExternalImageGate`), and a link must not contain
 * a button: the keyboard and a screen reader could not tell the two apart. The link also stays usable without
 * loading the image.
 */
import type { Element, ElementContent, Root } from 'hast';
import { SKIP, visit } from 'unist-util-visit';
import { externalImageHost } from './ExternalImageGate';

function takeExternalImages(parent: Element, linkHref: string): Element[] {
    const images: Element[] = [];
    parent.children = parent.children.map((child): ElementContent => {
        if (child.type !== 'element') return child;
        if (child.tagName === 'img' && externalImageHost(String(child.properties.src ?? ''))) {
            images.push(child);
            return { type: 'text', value: String(child.properties.alt || linkHref), position: child.position };
        }
        images.push(...takeExternalImages(child, linkHref));
        return child;
    });
    return images;
}

export function rehypeLinkedExternalImages() {
    return (tree: Root) => {
        visit(tree, 'element', (node: Element, index, parent) => {
            if (node.tagName !== 'a' || !parent || index === undefined) return;
            const images = takeExternalImages(node, String(node.properties.href ?? ''));
            parent.children.splice(index + 1, 0, ...images);
            return [SKIP, index + 1 + images.length];
        });
    };
}
