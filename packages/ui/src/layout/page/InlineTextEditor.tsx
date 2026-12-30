import { Button } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Check, X } from 'lucide-react';
import { type KeyboardEvent, type MouseEvent, useEffect, useId, useRef, useState } from 'react';
import { saveErrorMessage } from './saveErrorMessage.js';

interface InlineTextEditorProps {
    value: string;
    /** Saves the new text (trimmed, changed, not empty). Rejecting keeps the editor open with the message. */
    onSave: (text: string) => Promise<unknown>;
    onClose: () => void;
    /** The field's accessible name. */
    label: string;
    /**
     * - `title`: one line, as high as a page title (`PageTitle`);
     * - `wrappingTitle`: a text area that grows with the text, its lines as high as the title's, for a title
     *   that wraps (`PanelTitle`); Enter still saves;
     * - `field`: one line of body text, as high as the line it replaces (`EditableValue`);
     * - `textArea`: several lines of body text, growing with them (`EditableText`). Enter starts a new line;
     *   Cmd or Ctrl and Enter saves, like blur.
     */
    variant: 'title' | 'wrappingTitle' | 'field' | 'textArea';
    /** For a `field`: the browser's date or date-time field instead of free text (its own picker, typed dates). */
    inputType?: 'text' | 'date' | 'datetime-local';
    /** Emptying the text saves it empty (a description can be cleared). Otherwise it cancels. */
    allowEmpty?: boolean;
}

const FIELD_CLASSES: Record<InlineTextEditorProps['variant'], string> = {
    // i18n-ok: class names
    title: 'h-9 w-full rounded-md border border-info bg-background px-[7px] font-heading text-xl font-semibold outline-none',
    wrappingTitle:
        '-my-1 block w-full resize-none rounded-md border border-info bg-background px-[7px] py-[3px] font-heading text-xl font-semibold leading-7 outline-none field-sizing-content',
    // The line is 20px: 28px high, with 4px pulled back on each side, the field takes exactly its place.
    field: '-my-1 block h-7 w-full rounded-md border border-info bg-background px-[7px] text-sm outline-none',
    // Lines as high as the text's (20px), the box as the display's, so the text does not move when it opens.
    textArea:
        '-my-1 block min-h-[4.25rem] w-full resize-none rounded-md border border-info bg-background px-[7px] py-[3px] text-sm leading-5 outline-none field-sizing-content',
};

/** Keeps the focus in the input when a button is clicked, so the click does not blur (and save). */
function keepFocus(event: MouseEvent) {
    event.preventDefault();
}

/**
 * The edit mode of a text shown in place (`PageTitle`, `PanelTitle`, `EditableValue`): a field the size of the
 * text it replaces, with Save and Cancel floating under it so nothing moves. Enter or blur saves, Escape
 * cancels. An unchanged text, or an empty one (unless `allowEmpty`), closes without saving; a failed save stays
 * open and shows the error.
 */
export function InlineTextEditor({
    value,
    onSave,
    onClose,
    label,
    variant,
    inputType = 'text',
    allowEmpty = false,
}: InlineTextEditorProps) {
    const { t } = useUITranslation();
    const [draft, setDraft] = useState(value);
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState<string>();
    const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
    const errorId = useId();
    // Set once the editor is closing, so a blur fired on the way out (cancel, unmount) never saves.
    const isClosingRef = useRef(false);

    const close = () => {
        isClosingRef.current = true;
        onClose();
    };

    useEffect(() => {
        inputRef.current?.select();
    }, []);

    const save = async () => {
        if (isSaving || isClosingRef.current) return;
        const name = draft.trim();
        if ((!name && !allowEmpty) || name === value) {
            close();
            return;
        }
        setIsSaving(true);
        setError(undefined);
        try {
            await onSave(name);
            close();
        } catch (err: unknown) {
            setError(saveErrorMessage(err));
            setIsSaving(false);
            inputRef.current?.focus();
        }
    };

    const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        // In a text area, Enter writes a new line: Cmd or Ctrl and Enter saves.
        if (event.key === 'Enter' && variant === 'textArea' && !event.metaKey && !event.ctrlKey) return;
        if (event.key === 'Enter') {
            event.preventDefault();
            void save();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            close();
        }
    };

    const field = {
        ref: inputRef,
        value: draft,
        onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
        onKeyDown,
        'data-handles-escape': true,
        onBlur: () => void save(),
        disabled: isSaving,
        'aria-label': label,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': error ? errorId : undefined,
    };

    return (
        <div className="relative -mx-2">
            {variant === 'wrappingTitle' || variant === 'textArea' ? (
                <textarea {...field} rows={1} className={FIELD_CLASSES[variant]} />
            ) : (
                <input {...field} type={inputType} className={FIELD_CLASSES[variant]} />
            )}
            {error && (
                <p
                    id={errorId}
                    className="absolute top-full inset-s-0 z-20 mt-1 rounded-lg border border-border bg-popover px-2 py-1.5 text-xs text-destructive shadow-md"
                >
                    {error}
                </p>
            )}
            {/* Floating over what follows, each with its own shadow, so they never read as part of the list under
                the field. Save is the primary action, Cancel the secondary one (outline). */}
            <div className="absolute top-full inset-e-1 z-20 mt-2 flex gap-1">
                <Button
                    variant="primary"
                    size="xs"
                    title={t('modal.save')}
                    className="aspect-square px-0 shadow-md"
                    onMouseDown={keepFocus}
                    onClick={() => void save()}
                    isLoading={isSaving}
                >
                    {!isSaving && <Check />}
                </Button>
                <Button
                    variant="outline"
                    size="xs"
                    title={t('modal.cancel')}
                    className="aspect-square px-0 shadow-md"
                    onMouseDown={keepFocus}
                    onClick={close}
                    isDisabled={isSaving}
                >
                    <X />
                </Button>
            </div>
        </div>
    );
}
