import { createContext, useContext, useEffect, useRef } from 'react';

/** How an editable value tells its `PropertyItem` how to open it: registered on mount, removed on unmount. */
export const PropertyEditContext = createContext<((open: () => void) => () => void) | null>(null);

/**
 * Lets the label of the `PropertyItem` around an editable value open it, as an HTML label gives its field the focus:
 * a click on the label then does what `open` does (the field, the menu). Without `open` (nothing to open), the label
 * stays plain text.
 */
export function usePropertyEditor(open: (() => void) | undefined) {
    const register = useContext(PropertyEditContext);
    // The latest `open`, without registering again on each render.
    const openRef = useRef(open);
    openRef.current = open;
    const canOpen = !!open;
    useEffect(() => {
        if (!register || !canOpen) return;
        return register(() => openRef.current?.());
    }, [register, canOpen]);
}
