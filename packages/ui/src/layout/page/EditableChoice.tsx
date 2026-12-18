import {
    cn,
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger,
} from '@vertesia/ui/core';
import { type ReactNode, useState } from 'react';
import { EDITABLE_VALUE_TRIGGER } from './EditableValue.js';
import { EditHint } from './EditHint.js';
import { usePropertyEditor } from './PropertyEditContext.js';
import { saveErrorMessage } from './saveErrorMessage.js';

interface EditableChoiceProps {
    /** The current value, one of `options`. */
    value: string;
    /** The values allowed, in order, with what each shows in the menu. */
    options: { value: string; label: string }[];
    /** The field's name, for screen readers. */
    label: string;
    /** Saves the value picked. Rejecting shows the message under the value. */
    onSave: (value: string) => Promise<unknown>;
    /** The value as it shows when not edited. */
    children: ReactNode;
}

/**
 * A value of a `PropertyList` picked from a closed list, in place: the value, highlighted like a field on
 * hover, opens a menu of the allowed values; picking one saves it. The line keeps its height.
 */
export function EditableChoice({ value, options, label, onSave, children }: EditableChoiceProps) {
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState<string>();
    // Its line (label included) opens the menu, which stays under the value (its trigger).
    const [menuOpen, setMenuOpen] = useState(false);
    usePropertyEditor(isSaving ? undefined : () => setMenuOpen(true));

    const pick = async (next: string) => {
        if (next === value) return;
        setIsSaving(true);
        setError(undefined);
        try {
            await onSave(next);
        } catch (err: unknown) {
            setError(saveErrorMessage(err));
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <>
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
                <DropdownMenuTrigger asChild disabled={isSaving}>
                    <button
                        type="button"
                        className={cn(EDITABLE_VALUE_TRIGGER, 'cursor-pointer disabled:opacity-50')}
                        aria-label={`${label}: ${options.find((option) => option.value === value)?.label ?? value}`}
                    >
                        {children}
                        <EditHint kind="menu" />
                    </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-48 p-1">
                    <DropdownMenuRadioGroup value={value} onValueChange={(next) => void pick(next)}>
                        {options.map((option) => (
                            <DropdownMenuRadioItem key={option.value} value={option.value} className="px-3 py-2">
                                {option.label}
                            </DropdownMenuRadioItem>
                        ))}
                    </DropdownMenuRadioGroup>
                </DropdownMenuContent>
            </DropdownMenu>
            {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
        </>
    );
}
