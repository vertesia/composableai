import { useRef } from 'react';

/** The focused element, also inside a shadow root (`document.activeElement` is then its host). */
function getFocusedElement(): HTMLElement | null {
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

/**
 * Whether Escape is for something in the dialog and must leave the dialog open. Radix listens before the content does,
 * so it cannot see that the content will handle the key: a field that uses Escape, for example to cancel an edit, says so
 * with `data-handles-escape`.
 */
export function isEscapeForContent(event: KeyboardEvent) {
    const target = event.composedPath()[0];
    if (!(target instanceof Element)) return false;
    // The search box of an editor opens also in a text that is only read.
    if (target.closest('.monaco-editor')?.querySelector('.find-widget.visible')) return true;
    // A cmdk search field always says that it is expanded: its list does not close on Escape.
    return target.closest('[data-handles-escape], [role="combobox"][aria-expanded="true"]:not([cmdk-input])') !== null;
}
