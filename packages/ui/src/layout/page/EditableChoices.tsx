import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@vertesia/ui/core';
import { useRef, useState } from 'react';
import { AddPillButton, RemovablePill } from './EditablePills.js';
import { usePropertyEditor } from './PropertyEditContext.js';
import { saveErrorMessage } from './saveErrorMessage.js';

interface EditableChoicesProps {
    /** The values picked, each one of `options` (a value no longer offered still shows, by its value). */
    value: string[];
    /** The values allowed, in order, with what each shows. */
    options: { value: string; label: string }[];
    /** The field's name, for screen readers. */
    label: string;
    /** Saves the new list. Rejecting keeps the list as it was and shows the message. */
    onSave: (values: string[]) => Promise<unknown>;
}

/**
 * Several values of a `PropertyList` picked from a closed list, in place: each one a pill with a cross that removes
 * it, and "+ Add" opening a menu of the values not picked yet. Each change is saved at once. The free-text
 * counterpart is `EditableTags`.
 */
export function EditableChoices({ value, options, label, onSave }: EditableChoicesProps) {
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState<string>();
    // One save at a time: a second click while the first is on its way would save from a stale list.
    const savingRef = useRef(false);

    const save = async (next: string[]) => {
        if (savingRef.current) return;
        savingRef.current = true;
        setIsSaving(true);
        setError(undefined);
        try {
            await onSave(next);
        } catch (err: unknown) {
            setError(saveErrorMessage(err));
        } finally {
            savingRef.current = false;
            setIsSaving(false);
        }
    };

    const labelOf = (item: string) => options.find((option) => option.value === item)?.label ?? item;
    const remaining = options.filter((option) => !value.includes(option.value));
    // Its line (label included) opens the menu of "+ Add", while there is something left to add.
    const [menuOpen, setMenuOpen] = useState(false);
    usePropertyEditor(remaining.length > 0 && !isSaving ? () => setMenuOpen(true) : undefined);

    return (
        <div>
            <span className="flex flex-wrap items-center gap-1">
                {value.map((item) => (
                    <RemovablePill
                        key={item}
                        item={labelOf(item)}
                        label={label}
                        disabled={isSaving}
                        onRemove={() => void save(value.filter((current) => current !== item))}
                    >
                        {labelOf(item)}
                    </RemovablePill>
                ))}
                {remaining.length > 0 && (
                    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
                        <DropdownMenuTrigger asChild disabled={isSaving}>
                            <AddPillButton label={label} />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="max-h-72 min-w-48 overflow-y-auto p-1">
                            {remaining.map((option) => (
                                <DropdownMenuItem
                                    key={option.value}
                                    className="px-3 py-2"
                                    onSelect={() => void save([...value, option.value])}
                                >
                                    {option.label}
                                </DropdownMenuItem>
                            ))}
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
            </span>
            {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
        </div>
    );
}
