import { useRef } from 'react';

/** The focused element, also inside a shadow root (`document.activeElement` is then its host). */
export function getFocusedElement(): HTMLElement | null {
    let focused = document.activeElement;
    while (focused?.shadowRoot?.activeElement) {
        focused = focused.shadowRoot.activeElement;
    }
    return focused instanceof HTMLElement && focused !== document.body ? focused : null;
}

/** What opened the dialog, then the button of the menu or popover it was in, which may be gone when the dialog closes. */
function findOpeners(): HTMLElement[] {
    const focused = getFocusedElement();
    if (!focused) return [];
    const root = focused.getRootNode();
    if (!(root instanceof ShadowRoot || root instanceof Document)) return [focused];
    // Radix names a menu after its button, and links the button of a popover to the popover.
    const menuLabel = focused.closest('[role="menu"]')?.getAttribute('aria-labelledby');
    const popoverId = focused.closest('[role="dialog"]')?.id;
    const trigger = menuLabel
        ? root.getElementById(menuLabel)
        : popoverId && root.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(popoverId)}"]`);
    return trigger ? [focused, trigger] : [focused];
}

/**
 * Gives the focus back to what opened a dialog. Radix does it only for a dialog with a `Trigger`, which a dialog opened
 * by a prop does not have. Returns what to call once it is closed.
 */
export function useReturnFocus(isOpen: boolean) {
    const openers = useRef<HTMLElement[]>([]);
    const wasOpen = useRef(false);
    // While rendering: by the first effect, a field with `autoFocus` in the dialog has already taken the focus.
    if (isOpen && !wasOpen.current) openers.current = findOpeners();
    wasOpen.current = isOpen;

    return () => {
        // The user may have moved on while the dialog was closing.
        if (!getFocusedElement()) openers.current.find((opener) => opener.isConnected)?.focus();
    };
}

/**
 * Whether a click or the focus outside a dialog went to a popup of its content. Radix knows the popups that React renders;
 * another one (the hover of an editor) says so with `data-dialog-popup`.
 */
export function isInDialogPopup(event: Event) {
    return event.target instanceof Element && event.target.closest('[data-dialog-popup]') !== null;
}

/** Where Escape was pressed. A message appears over the page: Escape in one is as Escape on the page. */
export function getEscapeTarget(event: KeyboardEvent): EventTarget {
    const target = event.composedPath()[0];
    return target instanceof Element && target.closest('[data-over-layers]') ? document.body : target;
}

/**
 * Whether Escape is for something in the dialog and must leave the dialog open. Radix listens before the content does,
 * so it cannot see that the content will handle the key: a field that uses Escape, for example to cancel an edit, says so
 * with `data-handles-escape`. The `dialog` itself may say so too, for a dialog around it.
 */
export function isEscapeForContent(event: KeyboardEvent, dialog?: Element | null) {
    const target = getEscapeTarget(event);
    if (!(target instanceof Element)) return false;
    // The focus is around an open full-screen layer once the focused control of the layer is gone.
    if (target.querySelector('[role="dialog"][data-handles-escape]')) return true;
    // The search box of an editor opens also in a text that is only read.
    if (target.closest('.monaco-editor')?.querySelector('.find-widget.visible')) return true;
    // A cmdk search field always says that it is expanded: its list does not close on Escape.
    const handler = target.closest('[data-handles-escape], [role="combobox"][aria-expanded="true"]:not([cmdk-input])');
    return handler !== null && handler !== dialog;
}

const leftToContent = new WeakSet<Event>();

/** Leaves the dialog open on Escape: Radix closes it unless the event is prevented, which is not a use of the key. */
export function leaveEscapeToContent(event: KeyboardEvent) {
    leftToContent.add(event);
    event.preventDefault();
}

/** Whether something used the key already. */
export function isKeyUsed(event: KeyboardEvent) {
    return event.defaultPrevented && !leftToContent.has(event);
}
