import { type ReactNode, useMemo, useState } from 'react';
import { ListSelectionSlotContext } from './ListSelectionSlot';

interface ListLayoutProps {
    /** The list's parts, in order: an error if any, its `ListToolbar`, then its `ListBody`. */
    children: ReactNode;
}

/**
 * A list page's list: its toolbar above its body, filling the room the page leaves. It owns the spacing between
 * them, so every list has the same, whatever page it sits in. While items are selected, the body's selection bar
 * takes the toolbar's place.
 */
export function ListLayout({ children }: ListLayoutProps) {
    const [slot, setSlot] = useState<HTMLElement | null>(null);
    const selection = useMemo(() => ({ slot, setSlot }), [slot]);
    return (
        <ListSelectionSlotContext.Provider value={selection}>
            <div data-slot="list-layout" className="flex min-h-0 flex-1 flex-col gap-2">
                {children}
            </div>
        </ListSelectionSlotContext.Provider>
    );
}
