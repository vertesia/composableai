import { Pill } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { NavLink } from '@vertesia/ui/router';
import { type ReactNode, useState } from 'react';

/** How many links show before "+N more". */
const SHOWN = 5;

export interface PropertyLink {
    /** Identifies the link. */
    value: string;
    label: string;
    href: string;
    /** Before the label (a kind of item). */
    icon?: ReactNode;
}

interface PropertyLinksProps {
    links: PropertyLink[];
}

/**
 * Links of a `PropertyList` as pills (the collections an object belongs to), the first five then "+N more". The list
 * is changed elsewhere: the whole line opens its editor (`PropertyItem` `onEdit`), not pill by pill.
 */
export function PropertyLinks({ links }: PropertyLinksProps) {
    const { t } = useUITranslation();
    const [showAll, setShowAll] = useState(false);

    const shown = showAll ? links : links.slice(0, SHOWN);
    const hidden = links.length - shown.length;

    return (
        <span className="flex flex-wrap items-center gap-1">
            {shown.map((link) => (
                // A darker grey on hover, as the tags: the pill is a link of its own, apart from the line around it.
                <Pill key={link.value} className="max-w-full border border-transparent hover:bg-border">
                    <LinkLabel link={link} />
                </Pill>
            ))}
            {hidden > 0 && (
                // A raw button: a pill-sized text control, which Button's sizes do not offer.
                <button
                    type="button"
                    onClick={() => setShowAll(true)}
                    className="h-6 cursor-pointer rounded-full px-2 text-xs text-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                    {t('layout.moreItems', { count: hidden })}
                </button>
            )}
        </span>
    );
}

/** A link's icon and label, to its page. */
function LinkLabel({ link }: { link: PropertyLink }) {
    return (
        <NavLink href={link.href} topLevelNav className="flex min-w-0 items-center gap-1 hover:underline">
            {link.icon}
            {/* Cut with "…" when the pill reaches its column's width; the full name on hover. */}
            <span className="truncate" title={link.label}>
                {link.label}
            </span>
        </NavLink>
    );
}
