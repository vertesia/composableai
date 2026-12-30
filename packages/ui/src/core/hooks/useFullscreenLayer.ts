import { inertOthers } from 'aria-hidden';
import { type HTMLAttributes, type RefObject, useEffect, useRef } from 'react';
import {
    getEscapeTarget,
    getFocusedElement,
    isEscapeForContent,
    isKeyUsed,
} from '../components/libs/dialogBehavior.js';
import { usePortalContainer } from './PortalContainerProvider.js';

/**
 * Where messages (`data-over-layers`) and the panels of `Portal` appear. Not every live region: what is around one stays in
 * reach, and so does what is added there.
 */
const KEPT = '[data-over-layers], [id="--tailwind-portal"]';

/** The element or, when it is in a shadow root of its own, the element of `page` that has it. */
function partOf(page: Node, element: HTMLElement): HTMLElement | undefined {
    if (page.contains(element)) return element;
    const root = element.getRootNode();
    return root instanceof ShadowRoot ? partOf(page, root.host as HTMLElement) : undefined;
}

/**
 * Makes the page behind the layer inert, in the document and in each shadow root around the layer. What is added later
 * to the container of popups stays usable, as it comes from the layer, and so does each message.
 */
function inertBehind(layer: HTMLElement, portalContainer: HTMLElement | undefined): () => void {
    const releases: (() => void)[] = [];
    let current: HTMLElement = layer;
    while (true) {
        const root = current.getRootNode();
        const isShadow = root instanceof ShadowRoot;
        const page = isShadow ? root : document.body;
        const kept = [...page.querySelectorAll<HTMLElement>(KEPT)];
        const popups = portalContainer && partOf(page, portalContainer);
        if (popups) kept.push(popups);
        const others = kept.filter((element) => !element.contains(current) && !current.contains(element));
        // The type of the parent leaves out shadow roots, which work: only their children are read.
        releases.push(inertOthers([current, ...others], page as unknown as HTMLElement));
        for (const container of others) {
            // A message on the page now is in a frame that the next one uses.
            if (container.matches('[data-over-layers]')) continue;
            const inside = others.filter((element) => element !== container && container.contains(element));
            releases.push(inertOthers(inside, container));
        }
        if (!isShadow) break;
        current = root.host as HTMLElement;
    }
    return () => {
        for (const release of releases) release();
    };
}

/** The elements around the layer, across shadow roots. */
function ancestorsOf(layer: HTMLElement): HTMLElement[] {
    const { parentElement } = layer;
    const root = layer.getRootNode();
    const parent = parentElement ?? (root instanceof ShadowRoot ? (root.host as HTMLElement) : null);
    return parent ? [parent, ...ancestorsOf(parent)] : [];
}

/** Takes what is around the layer, such as the panel of a tab, out of the order of Tab: it cannot be inert. */
function skipAncestors(layer: HTMLElement): () => void {
    const skipped = ancestorsOf(layer).filter((element) => element.tabIndex >= 0 && element.hasAttribute('tabindex'));
    const values = skipped.map((element) => element.getAttribute('tabindex') ?? '');
    for (const element of skipped) element.setAttribute('tabindex', '-1');
    return () => {
        skipped.forEach((element, index) => {
            element.setAttribute('tabindex', values[index]);
        });
    };
}

interface FullscreenLayerOptions {
    /** The name of the layer for screen readers. */
    label: string;
    isOpen?: boolean;
    /** Called on Escape, unless something in the layer uses the key, and when the page hides the layer. */
    onClose?: () => void;
    returnFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * What a layer that covers the whole page needs for the keyboard and screen readers: it takes the focus, the page behind
 * it cannot be reached while it is open, and Escape closes it. The focus then goes back to `returnFocusRef`, or to where
 * it was. Returns the attributes of the layer. It has no `aria-modal`, which would hide its popups, drawn elsewhere.
 */
export function useFullscreenLayer(
    layerRef: RefObject<HTMLElement | null>,
    { label, isOpen = true, onClose, returnFocusRef }: FullscreenLayerOptions,
): HTMLAttributes<HTMLElement> {
    const portalContainer = usePortalContainer();
    const latest = useRef({ onClose, returnFocusRef });
    latest.current = { onClose, returnFocusRef };
    useEffect(() => {
        const layer = layerRef.current;
        if (!isOpen || !layer) return;
        const previous = getFocusedElement();
        const releases = [inertBehind(layer, portalContainer), skipAncestors(layer)];
        // A field with `autoFocus` in the layer has it already.
        if (!layer.contains(previous)) layer.focus();

        // On the document: the focus is around the layer after the focused control of the layer is gone.
        const isForLayer = (event: KeyboardEvent) => {
            const target = getEscapeTarget(event);
            if (event.key !== 'Escape' || !(target instanceof Node)) return false;
            const isAround = target === document.body || (target !== layer && target.contains(layer));
            // A layer in this one closes first.
            if (isAround) return !layer.querySelector('[role="dialog"][data-handles-escape]');
            return layer.contains(target) && !isEscapeForContent(event, layer);
        };
        // Told before the content handles the key: the field that uses it may be gone after.
        let isClosing = false;
        const onKeyDownCapture = (event: KeyboardEvent) => {
            isClosing = isForLayer(event);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (isClosing && !isKeyUsed(event)) latest.current.onClose?.();
        };
        document.addEventListener('keydown', onKeyDownCapture, true);
        document.addEventListener('keydown', onKeyDown);
        // Going back in the history can show another tab of the page, and keep the one of the layer, hidden.
        const observer = new ResizeObserver(() => {
            if (!layer.checkVisibility()) latest.current.onClose?.();
        });
        observer.observe(layer);
        return () => {
            observer.disconnect();
            document.removeEventListener('keydown', onKeyDownCapture, true);
            document.removeEventListener('keydown', onKeyDown);
            for (const release of releases) release();
            const target = latest.current.returnFocusRef?.current ?? previous;
            if (target?.isConnected) target.focus();
        };
    }, [isOpen, layerRef, portalContainer]);

    if (!isOpen) return {};
    return {
        role: 'dialog',
        'aria-label': label,
        tabIndex: -1,
        // A dialog around the layer stays open.
        ...{ 'data-handles-escape': true },
    };
}
