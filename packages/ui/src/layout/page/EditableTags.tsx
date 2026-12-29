import { useUITranslation } from '@vertesia/ui/i18n';
import { type KeyboardEvent, useRef, useState } from 'react';
import { AddPillButton, RemovablePill } from './EditablePills.js';
import { usePropertyEditor } from './PropertyEditContext.js';
import { saveErrorMessage } from './saveErrorMessage.js';

interface EditableTagsProps {
    value: string[];
    /** The field's name, for screen readers. */
    label: string;
    /** Saves the new list. Rejecting keeps the list as it was and shows the message. */
    onSave: (tags: string[]) => Promise<unknown>;
}

/**
 * A list of words edited in place, one at a time: each pill has a cross that removes it, and "+ Add" opens a small
 * field to add some (Enter adds, a comma separates several; Escape closes). Each change is saved at once.
 */
export function EditableTags({ value, label, onSave }: EditableTagsProps) {
    const { t } = useUITranslation();
    const [isAdding, setIsAdding] = useState(false);
    const [draft, setDraft] = useState('');
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState<string>();

    // One save at a time: the field loses the focus while it is disabled for a save, and that blur would add the
    // same words again, in a second save racing the first.
    const savingRef = useRef(false);
    // Its line (label included) opens the field to add, as "+ Add" does.
    usePropertyEditor(isAdding ? undefined : () => setIsAdding(true));

    const save = async (next: string[]) => {
        if (savingRef.current) return false;
        savingRef.current = true;
        setIsSaving(true);
        setError(undefined);
        try {
            await onSave(next);
            return true;
        } catch (err: unknown) {
            setError(saveErrorMessage(err));
            return false;
        } finally {
            savingRef.current = false;
            setIsSaving(false);
        }
    };

    const add = async () => {
        if (savingRef.current) return;
        const added = draft
            .split(',')
            .map((tag) => tag.trim())
            .filter((tag) => tag && !value.includes(tag));
        if (added.length === 0) {
            setDraft('');
            return;
        }
        if (await save([...value, ...new Set(added)])) setDraft('');
    };

    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            void add();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            setDraft('');
            setIsAdding(false);
        }
    };

    return (
        <div>
            <span className="flex flex-wrap items-center gap-1">
                {value.map((tag) => (
                    <RemovablePill
                        key={tag}
                        item={tag}
                        label={label}
                        disabled={isSaving}
                        onRemove={() => void save(value.filter((current) => current !== tag))}
                    >
                        {tag}
                    </RemovablePill>
                ))}
                {isAdding ? (
                    <input
                        // biome-ignore lint/a11y/noAutofocus: opened on purpose by the "+" button, to type at once.
                        autoFocus
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={onKeyDown}
                        data-handles-escape
                        onBlur={() => {
                            void add().then(() => setIsAdding(false));
                        }}
                        disabled={isSaving}
                        aria-label={t('layout.addToList', { label })}
                        placeholder={t('layout.addPlaceholder')}
                        className="h-6 w-32 rounded-full border border-info bg-background px-2 text-xs outline-none"
                    />
                ) : (
                    <AddPillButton label={label} onClick={() => setIsAdding(true)} />
                )}
            </span>
            {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
        </div>
    );
}
