import type { ReactNode } from 'react';

interface PageMetaProps {
    children: ReactNode;
}

/**
 * A full-width row at the bottom of the `PageHeader`, under the title and the actions: secondary
 * information or controls about the page (where it is used, the selected environment and model…).
 * Placed by `PageHeader` wherever the page writes it among the header's children.
 */
export function PageMeta({ children }: PageMetaProps) {
    return <div className="mt-3 flex w-full flex-wrap items-center gap-2 text-sm">{children}</div>;
}
