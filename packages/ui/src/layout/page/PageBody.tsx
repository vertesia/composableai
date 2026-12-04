import type { ReactNode } from 'react';

interface PageBodyProps {
    children: ReactNode;
}

/**
 * The content area of a page: fills the height left under the page header and scrolls when its
 * content is taller. A child that fills the full height and scrolls itself (tabs, a table, an
 * editor) keeps the body from scrolling, with no option to set.
 *
 * Only works inside `PageLayout`, which gives it a bounded height.
 *
 * Rendered as a `<div>`: the app shell already renders the page's `<main>`.
 */
export function PageBody({ children }: PageBodyProps) {
    return (
        <div data-slot="page-body" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            {children}
        </div>
    );
}
