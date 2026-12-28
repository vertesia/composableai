import { createContext, useContext } from 'react';

/**
 * Where a list's selection bar shows: the element its `ListToolbar` keeps for it, so the bar takes the toolbar's
 * place while items are selected. Set by `ListLayout`; `null` outside one, or until its toolbar is mounted.
 */
export const ListSelectionSlotContext = createContext<{
    slot: HTMLElement | null;
    setSlot: (slot: HTMLElement | null) => void;
} | null>(null);

export function useListSelectionSlot() {
    return useContext(ListSelectionSlotContext);
}
