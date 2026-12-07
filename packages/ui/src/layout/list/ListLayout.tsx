import type { ReactNode } from 'react';

interface ListLayoutProps {
    /** The list's parts, in order: an error if any, its `ListToolbar`, then its `ListBody`. */
    children: ReactNode;
}

/**
 * A list page's list: its toolbar above its body, filling the room the page leaves. It owns the spacing between
 * them, so every list has the same, whatever page it sits in.
 */
export function ListLayout({ children }: ListLayoutProps) {
    return (
        <div data-slot="list-layout" className="flex min-h-0 flex-1 flex-col gap-2">
            {children}
        </div>
    );
}
