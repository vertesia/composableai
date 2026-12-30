import { useEffect } from 'react';
import { isMountedInHost } from './assets';

/** Names the browser tab after the page. In the page of a host, the title stays the one of the host. */
export function usePageTitle(title: string) {
    useEffect(() => {
        if (isMountedInHost()) return;
        const previous = document.title;
        document.title = title;
        return () => {
            document.title = previous;
        };
    }, [title]);
}
