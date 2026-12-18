import type { ContentObjectItem } from '@vertesia/common';
import { cn } from '@vertesia/ui/core';
import { ObjectCover } from './ObjectCover';

interface ObjectCoverStackProps {
    /** The objects shown, the first in front; three at most are. Empty: three grey frames. */
    objects: ContentObjectItem[];
}

/** Where each of the three layers sits, front first: each one further up and towards the end. */
const LAYERS = ['inset-s-0 top-2 z-[3]', 'inset-s-1 top-1 z-[2]', 'inset-s-2 top-0 z-[1]'];

/**
 * A pile of three covers, the look of a group of objects (a collection) in a list row: the covers of its first
 * objects, the first in front, and a grey frame for each one it does not have. A fixed size, so every row lines
 * up: three 75px covers (16:9), each offset 4px from the one in front, about as big as an object row's cover.
 * Decorative: the row names the group. The covers show no duration: a pile stands for the group, not for each of
 * its objects.
 */
export function ObjectCoverStack({ objects }: ObjectCoverStackProps) {
    return (
        <div
            aria-hidden="true"
            data-slot="object-cover-stack"
            className="relative h-[51px] w-[83px] shrink-0 [&_[data-slot=object-cover-duration]]:hidden"
        >
            {LAYERS.map((position, index) => {
                const object = objects[index];
                return (
                    <div
                        // The layers are known by their place in the pile.
                        key={position}
                        className={cn('absolute w-[75px] rounded-md ring-2 ring-background', position)}
                    >
                        {object ? (
                            <ObjectCover object={object} />
                        ) : (
                            <div className="aspect-video w-full rounded-md border border-border bg-muted" />
                        )}
                    </div>
                );
            })}
        </div>
    );
}
