import type { ContentObject } from '@vertesia/common';
import { useRef } from 'react';

/** What a media player loads from: the object, its file and its version, and the renditions it may use. */
function mediaKey(object: ContentObject | undefined): string {
    if (!object) return '';
    const renditions = (object.metadata as { renditions?: { name?: string; content?: { source?: string } }[] })
        ?.renditions;
    return [
        object.id,
        object.content?.source,
        object.content?.etag,
        object.content?.type,
        object.metadata?.type,
        ...(renditions ?? []).map((rendition) => `${rendition.name}:${rendition.content?.source}`),
    ].join('|');
}

/**
 * The same object as long as what its media is loaded from has not changed. A page reloads the object after
 * any edit (a tag, a property): a new object, the same file. Without this, the player would load its media again
 * (a playing video would restart) each time.
 */
export function useStableMediaObject<T extends ContentObject | undefined>(object: T): T {
    const stable = useRef(object);
    const key = mediaKey(object);
    const stableKey = useRef(key);
    if (stableKey.current !== key) {
        stableKey.current = key;
        stable.current = object;
    }
    return stable.current;
}
