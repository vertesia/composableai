import type { ContentObjectItem } from '@vertesia/common';
import { createContext, type ReactNode, useContext, useMemo } from 'react';

/** How a list shows two objects that belong together, such as a document and a version of it for other readers. */
export interface ObjectCompanions {
    /** The list shows its companion instead. It still counts as loaded. */
    isHidden: (object: ContentObjectItem) => boolean;
    /** What the row or the card of an object tells about its companion, if anything. */
    renderBadge: (object: ContentObjectItem) => ReactNode;
}

/** Provided by a page that knows which objects belong together. Without it, a list shows every object alone. */
export const ObjectCompanionContext = createContext<ObjectCompanions | undefined>(undefined);

export function useObjectCompanions(): ObjectCompanions | undefined {
    return useContext(ObjectCompanionContext);
}

/** The objects that a list shows: those which their companion does not stand for. */
export function useShownObjects<T extends ContentObjectItem>(loaded: T[]): T[] {
    const companions = useObjectCompanions();
    return useMemo(
        () => (companions ? loaded.filter((object) => !companions.isHidden(object)) : loaded),
        [companions, loaded],
    );
}
