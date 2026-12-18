import { cn, Identifier, VTooltip } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { NavLink } from '@vertesia/ui/router';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { type MouseEvent, useEffect, useState } from 'react';

interface CopyableIdProps {
    id: string;
    /** The item's full page: the id then links to it, and only the icon copies. */
    href?: string;
    /** `href` is a path of the whole app, not of the module the list is in (a run's page, from the store). */
    topLevelNav?: boolean;
    /** Shows only the end of the id after a tilde ("~bb60975"), as the platform's short ids, for a row where the
     *  full id would weigh too much. The full id stays in the link's name and the copy. */
    short?: boolean;
}

/**
 * The full id of an item (an object, a collection), in the monospace face, then a copy icon shown on hover.
 * With `href`, the id opens the item's full page, which an "open" icon right after it and an "Open full page"
 * tooltip say; the copy icon
 * copies it. Neither click opens the row. The copy icon turns into a check for a moment, its tooltip from
 * "Copy" to "Copied!", and the copy is announced to screen readers.
 */
export function CopyableId({ id, href, topLevelNav, short }: CopyableIdProps) {
    const { t } = useUITranslation();
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        if (!copied) return;
        const timer = setTimeout(() => setCopied(false), 1500);
        return () => clearTimeout(timer);
    }, [copied]);

    const copy = (event: MouseEvent) => {
        event.stopPropagation();
        // Keeps the tooltip open (a click on its trigger closes it): it turns into "Copied!".
        event.preventDefault();
        navigator.clipboard.writeText(id).then(
            () => setCopied(true),
            (error: unknown) => console.error('Failed to copy the id', error),
        );
    };

    // The id alone, in the monospace face: its look says what it is, without an "ID" prefix.
    // Short: the last 7 characters, as `shortId` writes the platform's short ids.
    const shown = short && id.length > 7 ? `~${id.slice(-7)}` : id;
    const label =
        shown === id ? (
            <span className="truncate">
                <Identifier>{id}</Identifier>
            </span>
        ) : (
            // Read as the full id (the link's name), not as a tilde and its end.
            <span className="truncate">
                <span aria-hidden="true">
                    <Identifier>{shown}</Identifier>
                </span>
                <span className="sr-only">{id}</span>
            </span>
        );

    return (
        <span className="group/copyable-id my-0.5 flex max-w-full items-center gap-1 text-xs leading-4 text-muted">
            {href ? (
                // The tooltip names what the click does, as the preview's button. It sits on the wrapper: NavLink
                // passes neither the ref nor the events a tooltip trigger needs.
                <VTooltip description={t('misc.openFullPage')} asChild>
                    {/* biome-ignore lint/a11y/useKeyWithClickEvents: only keeps the click from opening the row; the link inside is the control. */}
                    {/* biome-ignore lint/a11y/noStaticElementInteractions: same, NavLink takes no click handler of its own. */}
                    <span className="flex min-w-0" onClick={(event) => event.stopPropagation()}>
                        <NavLink
                            href={href}
                            topLevelNav={topLevelNav}
                            className="flex min-w-0 items-center gap-1 rounded-sm hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                        >
                            {label}
                            {/* Says the id opens the full page: the icon of the preview's "Open full page". Raised a
                            little: its arrow leaves the square low, which reads as below the text. */}
                            <ExternalLink className="-mt-0.5 size-3 shrink-0" aria-hidden="true" />
                        </NavLink>
                    </span>
                </VTooltip>
            ) : (
                <span className="flex min-w-0 items-center gap-1">{label}</span>
            )}
            {/* The copy icon copies; it turns into a check once it has, and its tooltip from "Copy" to "Copied!".
                A raw button: an icon inline with the id's text, which Button's base styles (padding, sized icons)
                would not let it be. */}
            <VTooltip description={copied ? t('misc.copied') : t('misc.copy')} asChild>
                <button
                    type="button"
                    // The tooltip closes when its trigger is pressed: kept open, to say the copy is done.
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={copy}
                    aria-label={t('store.copyObjectId', { id })}
                    // Hidden until the id is hovered or focused, its place kept so nothing moves; it slides in from
                    // the id's side as it shows (the right, in a right-to-left language). Always shown where there is
                    // no hover (touch) and while it says the copy is done.
                    className={cn(
                        '-translate-x-1 rtl:translate-x-1 shrink-0 cursor-pointer rounded-sm opacity-0 transition-[opacity,translate] duration-150 hover:text-foreground focus-visible:translate-x-0 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring group-hover/copyable-id:translate-x-0 group-hover/copyable-id:opacity-100 motion-reduce:transition-none [@media(hover:none)]:translate-x-0 [@media(hover:none)]:opacity-100',
                        copied && 'translate-x-0 opacity-100',
                    )}
                >
                    {copied ? (
                        <Check className="size-3 text-success" aria-hidden="true" />
                    ) : (
                        <Copy className="size-3" aria-hidden="true" />
                    )}
                </button>
            </VTooltip>
            <span className="sr-only" aria-live="polite">
                {copied ? t('store.objectIdCopied') : ''}
            </span>
        </span>
    );
}
