import { type RefObject, useEffect, useRef } from 'react';
import { isEscapeForContent } from './dialogBehavior';

/** Where the user may be typing or choosing. */
const FIELDS =
    'input:not([type="checkbox"], [type="radio"], [type="button"]), textarea, select, [contenteditable]:not([contenteditable="false"])';

interface OpenPanel {
    element: () => HTMLElement | null;
    close: () => void;
    /** Whether Escape in a field closes the panel. It must not where that would lose a draft. */
    closesWhileTyping: boolean;
}

/** The open panels, docked in the page or over it. The last one opened is the last. */
const openPanels: OpenPanel[] = [];

/**
 * Closes one panel, if Escape is for a panel: the last one opened of those that the focus is in, with the panels docked in
 * them, else the last one opened of all.
 */
export function closePanelOnEscape(event: KeyboardEvent) {
    if (isEscapeForContent(event)) return;
    const target = event.composedPath()[0];
    if (!(target instanceof Element)) return;
    const isTyping = target.closest(FIELDS) !== null;
    const panels = openPanels.filter((panel) => panel.closesWhileTyping || !isTyping);
    const withFocus = openPanels.filter((panel) => panel.element()?.contains(target));
    const related = panels.filter((panel) => withFocus.some((outer) => outer.element()?.contains(panel.element())));
    const panel = related.at(-1) ?? (withFocus.length === 0 ? panels.at(-1) : undefined);
    if (!panel) return;
    event.preventDefault();
    panel.close();
}

/** A menu, a list box or a dialog that is not a panel closes itself. */
function isInAnotherPopup(target: EventTarget) {
    const popup =
        target instanceof Element &&
        target.closest('[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]');
    return !!popup && !openPanels.some((panel) => panel.element() === popup);
}

function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || isInAnotherPopup(event.composedPath()[0])) return;
    closePanelOnEscape(event);
}

/** Closes a panel on Escape, from the panel or from the page, unless something else used the key first. */
export function useCloseOnEscape(
    panelRef: RefObject<HTMLElement | null>,
    onClose: () => void,
    { isOpen = true, closesWhileTyping = false } = {},
) {
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    useEffect(() => {
        if (!isOpen) return;
        const panel = { element: () => panelRef.current, close: () => onCloseRef.current(), closesWhileTyping };
        if (openPanels.length === 0) document.addEventListener('keydown', onKeyDown);
        openPanels.push(panel);
        return () => {
            openPanels.splice(openPanels.indexOf(panel), 1);
            if (openPanels.length === 0) document.removeEventListener('keydown', onKeyDown);
        };
    }, [isOpen, closesWhileTyping, panelRef]);
}
