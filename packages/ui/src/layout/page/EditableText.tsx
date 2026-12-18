import { useUITranslation } from '@vertesia/ui/i18n';
import { Pencil } from 'lucide-react';
import { type MouseEvent, type ReactNode, useRef, useState } from 'react';
import { InlineTextEditor } from './InlineTextEditor.js';
import { usePropertyEditor } from './PropertyEditContext.js';

interface EditableTextProps {
    /** The text the editor starts from (the raw text, not its display). */
    value: string;
    /** The field's name, for screen readers ("Edit Description", the editor's label). */
    label: string;
    /** Saves the new text. Rejecting keeps the editor open with the message. */
    onSave: (text: string) => Promise<unknown>;
    /** The text as it shows when not edited: it may hold links and a "Show more" button. */
    children: ReactNode;
    /** Emptying the text saves it empty, rather than cancelling. */
    allowEmpty?: boolean;
}

/**
 * A text of several lines edited in place, in a text area that grows with it: the text is highlighted like a
 * field on hover, and a click on it (not on one of its links or buttons) opens the editor. The display can hold
 * links, so it is not one big button: a pencil, shown on hover and focus, is the keyboard's way in.
 */
export function EditableText({ value, label, onSave, children, allowEmpty }: EditableTextProps) {
    const { t } = useUITranslation();
    const [isEditing, setIsEditing] = useState(false);
    const pencilRef = useRef<HTMLButtonElement>(null);
    // Its line (label included) opens the editor too.
    usePropertyEditor(isEditing ? undefined : () => setIsEditing(true));

    if (isEditing) {
        return (
            <InlineTextEditor
                value={value}
                onSave={onSave}
                label={label}
                variant="textArea"
                allowEmpty={allowEmpty}
                onClose={() => {
                    setIsEditing(false);
                    requestAnimationFrame(() => pencilRef.current?.focus());
                }}
            />
        );
    }

    const openUnlessControl = (event: MouseEvent<HTMLDivElement>) => {
        // A link or a button of the text does its own thing.
        if ((event.target as Element).closest('a, button')) return;
        setIsEditing(true);
    };

    return (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the pencil below is the keyboard's way to the editor.
        // biome-ignore lint/a11y/noStaticElementInteractions: same; the text holds links, it cannot be a button.
        <div
            onClick={openUnlessControl}
            className="group/editable relative -mx-2 -my-1 cursor-text rounded-md border border-transparent py-[3px] ps-[7px] pe-8 hover:bg-muted focus-within:border-info group-data-editable/property:hover:bg-transparent! group-data-editable/property:cursor-pointer!"
        >
            {children}
            {/* 1px from the top: centred on the first line (3px of padding, then a 20px line), whatever the
                number of lines. */}
            <button
                ref={pencilRef}
                type="button"
                onClick={() => setIsEditing(true)}
                aria-label={t('layout.editField', { label })}
                className="absolute top-px inset-e-1 flex size-6 cursor-pointer items-center justify-center rounded-sm text-muted opacity-0 group-hover/editable:opacity-100 group-hover/property:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none"
            >
                <Pencil className="size-3.5" aria-hidden="true" />
            </button>
        </div>
    );
}
