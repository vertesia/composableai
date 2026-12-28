import type { ReactNode } from 'react';

/** How many items the list holds ("1,204 objects"), first in its toolbar's actions. */
export function ListCount({ children }: { children: ReactNode }) {
    return (
        <span data-slot="list-count" className="whitespace-nowrap text-sm text-muted">
            {children}
        </span>
    );
}
