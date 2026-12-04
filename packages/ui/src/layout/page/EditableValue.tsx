import { useUITranslation } from '@vertesia/ui/i18n';
import { type ReactNode, useRef, useState } from 'react';
import { EditHint } from './EditHint.js';
import { InlineTextEditor } from './InlineTextEditor.js';

interface EditableValueProps {
    /** The text the editor starts from (the raw value, not its formatted display). */
    value: string;
    /** The field's name, for screen readers ("Edit Location", the editor's label). */
    label: string;
    /** Saves the new text. Rejecting keeps the editor open with the message (a value that does not parse). */
    onSave: (text: string) => Promise<unknown>;
    /** The value as it shows when not edited. */
    children: ReactNode;
    /** A date or a date and time: edited in the browser's date field. */
    inputType?: 'text' | 'date' | 'datetime-local';
}

/**
 * The box of an editable value when it is not edited: highlighted like a field on hover. As high as the
 * one-line editor (28px), with 4px pulled back on each side, so the line keeps its height.
 */
export const EDITABLE_VALUE_TRIGGER =
    'group/edit -mx-2 -my-1 block w-[calc(100%+1rem)] cursor-text rounded-md border border-transparent px-[7px] py-[3px] text-start wrap-break-word hover:bg-muted focus-visible:border-info focus-visible:outline-none';

/**
 * A value of a `PropertyList` that can be edited in place, like an editable title: hovering highlights it
 * like a field (grey surface, text cursor), a click or Enter turns it into a one-line field. Both states take
 * the line's height, so the list does not move.
 */
export function EditableValue({ value, label, onSave, children, inputType }: EditableValueProps) {
    const { t } = useUITranslation();
    const [isEditing, setIsEditing] = useState(false);
    const triggerRef = useRef<HTMLButtonElement>(null);

    if (isEditing) {
        return (
            <InlineTextEditor
                value={value}
                onSave={onSave}
                label={label}
                variant="field"
                inputType={inputType}
                onClose={() => {
                    setIsEditing(false);
                    requestAnimationFrame(() => triggerRef.current?.focus());
                }}
            />
        );
    }

    return (
        <button ref={triggerRef} type="button" onClick={() => setIsEditing(true)} className={EDITABLE_VALUE_TRIGGER}>
            {children}
            <EditHint />
            <span className="sr-only">, {t('layout.editField', { label })}</span>
        </button>
    );
}
