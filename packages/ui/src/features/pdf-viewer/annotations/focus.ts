import { type RefObject, useEffect, useRef } from 'react';

/** Whether what had the focus is gone, which leaves a user of the keyboard at the start of the document. */
export function isFocusLost(): boolean {
    return !document.activeElement || document.activeElement === document.body;
}

/** Gives the focus to an element when a form that had it closes. */
export function useFocusAfter(isOpen: boolean, ref: RefObject<HTMLElement | null>) {
    const wasOpen = useRef(false);
    useEffect(() => {
        if (wasOpen.current && !isOpen && isFocusLost()) ref.current?.focus();
        wasOpen.current = isOpen;
    }, [isOpen, ref]);
}
