import { Switch } from '@vertesia/ui/core';
import { useRef, useState } from 'react';
import { usePropertyEditor } from './PropertyEditContext.js';
import { saveErrorMessage } from './saveErrorMessage.js';

interface EditableBooleanProps {
    value: boolean;
    /** The field's name, for screen readers. */
    label: string;
    /** Saves the new value. Rejecting puts the switch back and shows the message under it. */
    onSave: (value: boolean) => Promise<unknown>;
}

/**
 * A yes-or-no value of a `PropertyList`, edited in place: a small switch, saved on click. As high as a line
 * of the list. It shows the new position at once, and goes back if the save fails.
 */
export function EditableBoolean({ value, label, onSave }: EditableBooleanProps) {
    // The position while a save is on its way; the saved value otherwise.
    const [pending, setPending] = useState<boolean>();
    const [error, setError] = useState<string>();
    // Its line (label included) gives the switch the focus, without turning it: a turn saves at once.
    const boxRef = useRef<HTMLSpanElement>(null);
    usePropertyEditor(() => boxRef.current?.querySelector<HTMLElement>('[role=switch]')?.focus());

    const toggle = async (next: boolean) => {
        setPending(next);
        setError(undefined);
        try {
            await onSave(next);
        } catch (err: unknown) {
            setError(saveErrorMessage(err));
        } finally {
            setPending(undefined);
        }
    };

    return (
        <>
            <span ref={boxRef}>
                <Switch
                    size="sm"
                    value={pending ?? value}
                    onChange={(next) => void toggle(next)}
                    disabled={pending !== undefined}
                    aria-label={label}
                    className="align-middle"
                />
            </span>
            {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
        </>
    );
}
