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
            // On a very short screen, the header shows it in a tooltip by the title instead.
            className="mt-1 truncate text-[13px] leading-5 text-mixer-muted/15 shorter:hidden"
            title={typeof children === 'string' ? children : undefined}
        >
            {children}
        </p>
    );
}
