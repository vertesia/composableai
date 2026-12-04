import type { ReactNode } from 'react';

interface PageDescriptionProps {
    children: ReactNode;
}

/**
 * A sentence under the `PageTitle` saying what the page is for. Always one line, so every page header
 * has the same height: a longer text (an object's summary) is cut with "…", the full text shows on hover.
 */
export function PageDescription({ children }: PageDescriptionProps) {
    return (
        <p
            className="mt-1 truncate text-[13px] leading-5 text-mixer-muted/15"
            title={typeof children === 'string' ? children : undefined}
        >
            {children}
        </p>
    );
}
