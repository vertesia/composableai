import { Identifier } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { NavLink } from '@vertesia/ui/router';
import { Check, Copy } from 'lucide-react';
import { type MouseEvent, useEffect, useState } from 'react';

interface CopyableIdProps {
    id: string;
    /** The item's full page: the id then links to it, and only the icon copies. */
    href?: string;
}

/**
 * The full id of an item (an object, a collection), in the monospace face, then a copy icon. With `href`,
 * the id opens the item's full page; the icon copies it. Neither click opens the row. The icon turns into a
 * check for a moment, and the copy is announced to screen readers.
 */
export function CopyableId({ id, href }: CopyableIdProps) {
    const { t } = useUITranslation();
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        if (!copied) return;
        const timer = setTimeout(() => setCopied(false), 1500);
        return () => clearTimeout(timer);
    }, [copied]);

    const copy = (event: MouseEvent) => {
        event.stopPropagation();
        navigator.clipboard.writeText(id).then(
            () => setCopied(true),
            (error: unknown) => console.error('Failed to copy the id', error),
        );
    };

    // The id alone, in the monospace face: its look says what it is, without an "ID" prefix.
    const label = (
        <span className="truncate">
            <Identifier>{id}</Identifier>
        </span>
    );

    return (
        <span className="my-0.5 flex max-w-full items-center gap-1 text-xs leading-4 text-muted">
            {href ? (
                // biome-ignore lint/a11y/useKeyWithClickEvents: only keeps the click from opening the row; the link inside is the control.
                // biome-ignore lint/a11y/noStaticElementInteractions: same, NavLink takes no click handler of its own.
                <span className="flex min-w-0" onClick={(event) => event.stopPropagation()}>
                    <NavLink
                        href={href}
                        className="flex min-w-0 items-center gap-1 rounded-sm hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                        {label}
                    </NavLink>
                </span>
            ) : (
                <span className="flex min-w-0 items-center gap-1">{label}</span>
            )}
            {/* The copy icon copies; it turns into a check once it has. A raw button: an icon inline with the id's
                text, which Button's base styles (padding, sized icons) would not let it be. */}
            <button
                type="button"
                onClick={copy}
                aria-label={t('store.copyObjectId', { id })}
                className="shrink-0 cursor-pointer rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
                {copied ? (
                    <Check className="size-3 text-success" aria-hidden="true" />
                ) : (
                    <Copy className="size-3" aria-hidden="true" />
                )}
            </button>
            <span className="sr-only" aria-live="polite">
                {copied ? t('store.objectIdCopied') : ''}
            </span>
        </span>
    );
}
