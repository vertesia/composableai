import { Pill } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Plus, X } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

/**
 * The parts of a list of values edited in place (`EditableTags`, `EditableChoices`): a pill with a cross that removes
 * it, and the "+ Add" button. Internal to the page family.
 */

/** A value as a pill, with a cross that removes it from the list `label` names. */
export function RemovablePill({
    children,
    item,
    label,
    disabled,
    onRemove,
}: {
    /** What the pill shows. */
    children: ReactNode;
    /** The value's name in the cross's accessible name ("Remove Invoice from Allowed types"). */
    item: string;
    label: string;
    disabled: boolean;
    onRemove: () => void;
}) {
    const { t } = useUITranslation();
    return (
        <Pill
            // A border of the same width as "+ Add"'s, so both are exactly 24px; room for the cross. Never wider than
            // its column: a long value is cut with "…" (by what it shows). A darker grey on hover: the pill holds a
            // control (its cross).
            className="max-w-full gap-0.5 border border-transparent pe-1 hover:bg-border"
        >
            {/* Cut with "…" when the pill reaches its column's width. */}
            <span className="min-w-0 truncate">{children}</span>
            <button
                type="button"
                onClick={onRemove}
                disabled={disabled}
                aria-label={t('layout.removeFromList', { item, label })}
                className="flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full opacity-60 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default"
            >
                <X className="size-3" aria-hidden="true" />
            </button>
        </Pill>
    );
}

/**
 * "+ Add", at the end of the pills, adding to the list `label` names. The other props reach the button, so it can be
 * a menu's trigger.
 */
export function AddPillButton({ label, ...props }: { label: string } & ComponentProps<'button'>) {
    const { t } = useUITranslation();
    return (
        <button
            type="button"
            aria-label={t('layout.addToList', { label })}
            className="flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border px-2 text-xs text-muted hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
            {...props}
        >
            <Plus className="size-3.5" aria-hidden="true" />
            {t('layout.add')}
        </button>
    );
}
