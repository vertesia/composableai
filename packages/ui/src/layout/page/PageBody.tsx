import type { ReactNode } from 'react';

interface PageBodyProps {
    children: ReactNode;
}

/**
 * The content area of a page: fills the height left under the page header and scrolls when its
 * content is taller. A child that fills the full height and scrolls itself (a list with its toolbar,
 * an editor) keeps the body from scrolling, with no option to set.
 *
 * It gives its content the page's gutters, the same as a tab of `PageTabs`: a page with tabs and a
 * page without line up, and no page adds its own spacing. Content that lays out its own gutters
 * (columns separated by a line, a frame edge to edge) goes in `PageCanvas` instead.
 *
 * Only works inside `PageLayout`, which gives it a bounded height.
 *
 * Rendered as a `<div>`: the app shell already renders the page's `<main>`.
 */
export function PageBody({ children }: PageBodyProps) {
    return (
        <div data-slot="page-body" className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-2 pb-4">
            {children}
        </div>
    );
}
