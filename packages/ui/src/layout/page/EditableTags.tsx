import { Pill } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Plus, X } from 'lucide-react';
import { type KeyboardEvent, useRef, useState } from 'react';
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
                    <Pill
                        key={tag}
                        // A border of the same width as "+ Add"'s, so both are exactly 24px; room for the cross.
                        className="gap-0.5 border border-transparent pe-1"
                    >
                        {tag}
                        <button
                            type="button"
                            onClick={() => void save(value.filter((current) => current !== tag))}
                            disabled={isSaving}
                            aria-label={t('layout.removeFromList', { item: tag, label })}
                            className="flex size-4 cursor-pointer items-center justify-center rounded-full opacity-60 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default"
                        >
                            <X className="size-3" aria-hidden="true" />
                        </button>
                    </Pill>
                ))}
                {isAdding ? (
                    <input
                        // biome-ignore lint/a11y/noAutofocus: opened on purpose by the "+" button, to type at once.
                        autoFocus
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={onKeyDown}
                        onBlur={() => {
                            void add().then(() => setIsAdding(false));
                        }}
                        disabled={isSaving}
                        aria-label={t('layout.addToList', { label })}
                        placeholder={t('layout.addPlaceholder')}
                        className="h-6 w-32 rounded-full border border-info bg-background px-2 text-xs outline-none"
                    />
                ) : (
                    <button
                        type="button"
                        onClick={() => setIsAdding(true)}
                        aria-label={t('layout.addToList', { label })}
                        className="flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border px-2 text-xs text-muted hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                        <Plus className="size-3.5" aria-hidden="true" />
                        {t('layout.add')}
                    </button>
                )}
            </span>
            {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
        </div>
    );
}
