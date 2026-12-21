import { cn } from '@vertesia/ui/core';
import type { ReactNode } from 'react';

interface PageLayoutProps {
    children: ReactNode;
}

/**
 * The frame of a page: takes the full height of the app's main area. The page header keeps its
 * natural height and `PageBody` takes the rest.
 *
 * A `PagePanel` is docked on the right under the header, next to the body, which narrows. The header
 * keeps the full width: its actions stay where they are when a panel opens or closes. The panel may
 * be rendered by a component of the page (an object preview, for example):
 * each part is placed by its role (`data-slot`), not by where it sits in the page's code. The
 * header and the body stay the same elements with or without a panel, so opening one does not
 * reset the page (list state, scroll position).
 *
 * No styling props: a page that needs one shows a missing component, not a missing option. Its slot
 * (`page-layout`) lets a part of the page react to an open panel, as a details column that steps aside.
 */
export function PageLayout({ children }: PageLayoutProps) {
    return (
        <div
            data-slot="page-layout"
            className={cn(
                'grid h-full min-h-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)]',
                '[&>[data-slot=page-header]]:col-span-2 [&>[data-slot=page-header]]:col-start-1 [&>[data-slot=page-header]]:row-start-1',
                '[&>[data-slot=page-body]]:col-start-1 [&>[data-slot=page-body]]:row-start-2',
                '[&>[data-slot=page-tabs]]:col-start-1 [&>[data-slot=page-tabs]]:row-start-2',
                '[&>[data-slot=page-panel]]:col-start-2 [&>[data-slot=page-panel]]:row-start-2',
            )}
        >
            {children}
        </div>
    );
}
