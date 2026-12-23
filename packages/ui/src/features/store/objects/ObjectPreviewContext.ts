import type { ContentObjectItem } from '@vertesia/common';
import { createContext, useContext } from 'react';

export interface ObjectPreview {
    /** The id of the object shown in the preview, or null when the preview is closed. */
    objectId: string | null;
    /**
     * Shows an object in the preview. The list passes the item it has, so the page can show it at once
     * while it loads the full object.
     */
    show: (object: ContentObjectItem) => void;
    /**
     * Told by the list which objects come before and after the previewed one, so the page can offer
     * "previous" and "next" (undefined at either end of the list, or when the object is not in it).
     */
    setNeighbors?: (neighbors: ObjectPreviewNeighbors) => void;
    /**
     * Where an object's full page is, for the lists to link to it from its id: the page knows its routes (an
     * object another project shares has a read-only page of its own). Without it, an id only copies.
     */
    pageHref?: (object: ContentObjectItem) => string;
}

export interface ObjectPreviewNeighbors {
    previous?: ContentObjectItem;
    next?: ContentObjectItem;
}

/**
 * Lets a page own the object preview of the lists it contains.
 *
 * Without a provider, `DocumentSearchResults` opens its preview in an overlay panel. When a page
 * provides one, the list hands the previewed object to the page instead and renders no panel, so
 * the page decides where the preview goes (for example in a panel docked next to the list) and how
 * it is kept (for example in the URL). The list only needs the id: to highlight the row and to move
 * to the previous or next object with the arrow keys.
 */
export const ObjectPreviewContext = createContext<ObjectPreview | undefined>(undefined);

export function useObjectPreview(): ObjectPreview | undefined {
    return useContext(ObjectPreviewContext);
}
