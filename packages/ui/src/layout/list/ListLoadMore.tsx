import { Spinner, useIntersectionObserver } from '@vertesia/ui/core';
import { useRef } from 'react';

/**
 * The end of a list that has more rows to load: a spinner, which asks for the next rows when it scrolls into
 * view. Shown by the page only while there are more rows and some are already shown (a first load has its own
 * placeholder rows). The toolbar holds the count: the end of the list needs no message.
 *
 * `onLoadMore` decides whether a load may start (none running): the spinner asks again after each render of
 * the page, so a page of rows too short to push it out of view still loads the next one.
 */
export function ListLoadMore({ onLoadMore }: { onLoadMore: () => void }) {
    const ref = useRef<HTMLDivElement>(null);
    useIntersectionObserver(ref, onLoadMore, { deps: [onLoadMore] });
    return (
        <div ref={ref} data-slot="list-load-more" className="flex w-full justify-center">
            <Spinner size="xl" />
        </div>
    );
}
