import { useRef } from 'react';

/** The focused element, also inside a shadow root (`document.activeElement` is then its host). */
function getFocusedElement(): HTMLElement | null {
    let focused = document.activeElement;
    while (focused?.shadowRoot?.activeElement) {
        focused = focused.shadowRoot.activeElement;
    }
    return focused instanceof HTMLElement && focused !== document.body ? focused : null;
}

/** What opened the dialog. A menu item is gone once its menu closes, so the button of the menu stands for it. */
function findOpener(): HTMLElement | null {
    const focused = getFocusedElement();
    const menuLabel = focused?.closest('[role="menu"]')?.getAttribute('aria-labelledby');
    if (!focused || !menuLabel) return focused;
    const root = focused.getRootNode();
    const trigger = root instanceof ShadowRoot || root instanceof Document ? root.getElementById(menuLabel) : null;
    return trigger ?? focused;
}

/**
 * Gives the focus back to what opened a dialog. Radix does it only for a dialog with a `Trigger`, which a dialog opened
 * by a prop does not have. Returns the handler to pass as `onCloseAutoFocus`.
 */
export function useReturnFocus(isOpen: boolean) {
    const opener = useRef<HTMLElement | null>(null);
    const wasOpen = useRef(false);
    // While rendering: by the first effect, a field with `autoFocus` in the dialog has already taken the focus.
    if (isOpen && !wasOpen.current) opener.current = findOpener();
    wasOpen.current = isOpen;

    return (event: Event) => {
        event.preventDefault();
        // The user may have moved on while the dialog was closing.
        if (!getFocusedElement() && opener.current?.isConnected) opener.current.focus();
    };
}

/**
 * Whether Escape is for something in the dialog and must leave the dialog open. Radix listens before the content does,
 * so it cannot see that the content will handle the key: a field that uses Escape, for example to cancel an edit, says so
 * with `data-handles-escape`.
 */
export function isEscapeForContent(event: KeyboardEvent) {
    const target = event.composedPath()[0];
    // A cmdk search field always says that it is expanded: its list does not close on Escape.
    return (
        target instanceof Element &&
        target.closest(
            '[data-handles-escape], .monaco-editor, [role="combobox"][aria-expanded="true"]:not([cmdk-input])',
        ) !== null
    );
}
