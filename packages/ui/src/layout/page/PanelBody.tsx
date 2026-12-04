import type { ReactNode } from 'react';

interface PanelBodyProps {
    children: ReactNode;
}

/** The content of a `PagePanel`: fills the height under the panel header and scrolls on its own. */
export function PanelBody({ children }: PanelBodyProps) {
    return (
        <div data-slot="panel-body" className="min-h-0 flex-1 overflow-y-auto p-4">
            {children}
        </div>
    );
}
