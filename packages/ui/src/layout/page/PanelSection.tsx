import { ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';

interface PanelSectionProps {
    /** The section's name, shown in its header. */
    title: string;
    /** Open when the panel shows. */
    defaultOpen?: boolean;
    /** Its anchor: a link to `#<id>` (or the page, from the address) can open it and scroll to it. */
    id?: string;
    /**
     * Small buttons at the end of its header line (a view switch, a copy), shown while it is open. Outside the
     * clickable header, so a click on them does not fold the section.
     */
    actions?: ReactNode;
    /**
     * The content. Rendered the first time the section opens, then kept: a section that loads data
     * (text, collections) only asks for it when the user wants to see it.
     */
    children: ReactNode;
}

/**
 * A collapsible section of a `PagePanel` body: a header with a chevron, and its content below.
 * A native `<details>`: keyboard (Enter, Space) and screen readers work without script.
 */
export function PanelSection({ title, defaultOpen = false, id, actions, children }: PanelSectionProps) {
    const [opened, setOpened] = useState(defaultOpen);
    return (
        <details
            id={id}
            data-slot="panel-section"
            open={defaultOpen}
            onToggle={(event) => event.currentTarget.open && setOpened(true)}
            // The space above its header: 12px, or 0 for a first section its container sets `--section-top` on.
            className="group/section relative border-t border-border pt-[var(--section-top,0.75rem)]"
        >
            <summary className="-mx-2 flex cursor-pointer list-none items-center gap-1 rounded-md px-2 py-1 font-heading text-sm font-semibold hover:bg-mixer-muted/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <ChevronRight
                    className="size-4 shrink-0 text-muted transition-transform group-open/section:rotate-90"
                    aria-hidden="true"
                />
                {title}
            </summary>
            {actions && (
                // Level with the header line (as far down as the space above it, 28px high), at its end.
                <div className="absolute inset-e-0 top-[var(--section-top,0.75rem)] hidden h-7 items-center gap-1 group-open/section:flex">
                    {actions}
                </div>
            )}
            {/* A list in a section scrolls with the page: its toolbar does not stick (it would cover the rows). */}
            {opened && <div className="pt-2 pb-1 [&_[data-slot=list-toolbar]]:static">{children}</div>}
        </details>
    );
}
