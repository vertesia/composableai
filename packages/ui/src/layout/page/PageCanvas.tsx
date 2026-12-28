import type { ReactNode } from 'react';

interface PageCanvasProps {
    children: ReactNode;
}

/**
 * The content area of a page, in place of `PageBody`, for content that sets its own gutters: it
 * runs from edge to edge under the page header (columns that scroll each on their own with a line
 * between them, a frame of its own). Fills the height left and scrolls like `PageBody`; it gives no
 * spacing, so the content gives all of it.
 *
 * Only works inside `PageLayout`, which gives it a bounded height.
 */
export function PageCanvas({ children }: PageCanvasProps) {
    return (
        <div data-slot="page-body" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            {children}
        </div>
    );
}
