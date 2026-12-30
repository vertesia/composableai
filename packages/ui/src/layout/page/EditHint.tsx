import { ChevronDown, Pencil } from 'lucide-react';

interface EditHintProps {
    /** `pencil` for a value typed in place, `menu` for one picked from a menu. */
    kind?: 'pencil' | 'menu';
    /** Next to body text, or next to a title (larger, further from it). */
    size?: 'text' | 'title';
}

const SIZE_CLASSES: Record<NonNullable<EditHintProps['size']>, string> = {
    text: 'ms-1.5 size-3.5 align-[-0.125em]',
    // i18n-ok: class names
    title: 'ms-2 size-4 align-[-0.1em]',
};

/**
 * The icon after a value that can be edited in place, inside its trigger (a `group/edit`): shown on hover (of the
 * value, or of its `PropertyItem` line) and keyboard focus. Part of the text's flow, after its last word, so it never covers it; its room is kept
 * while hidden, so nothing moves when it shows.
 */
export function EditHint({ kind = 'pencil', size = 'text' }: EditHintProps) {
    const Icon = kind === 'menu' ? ChevronDown : Pencil;
    return (
        <Icon
            aria-hidden="true"
            className={`inline-block shrink-0 self-center text-muted opacity-0 transition-opacity group-hover/edit:opacity-100 group-hover/property:opacity-100 group-focus-visible/edit:opacity-100 ${SIZE_CLASSES[size]}`}
        />
    );
}
