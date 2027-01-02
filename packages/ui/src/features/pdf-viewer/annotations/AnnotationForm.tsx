import { Button, Input, Textarea } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Move } from 'lucide-react';
import { type RefObject, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { isFocusLost } from './focus.js';
import { MentionTextarea } from './MentionTextarea.js';
import { hasMentionStart, mentionsIn } from './mentions.js';
import { TimeField } from './TimeField.js';
import { formatTime, PlayerContext, parseTime } from './time.js';
import type { PdfAnnotation, PdfAnnotationMention, PdfAnnotations, PdfAnnotationTime } from './types.js';
import { ANNOTATION_COLORS, type AnnotationEditor, type WrittenText } from './useAnnotationEditor.js';

interface AnnotationFormProps {
    /** None for a reply, which has no color. */
    shape?: PdfAnnotation['shape'];
    /** Shown in the field while it is empty. */
    label: string;
    text: string;
    mentions?: PdfAnnotationMention[];
    isRequired: boolean;
    color?: string;
    /** Of one on a video or a sound. */
    time?: PdfAnnotationTime;
    /** Of a redaction mark, which has a reason and no color. */
    reason?: { text: string; maxLength?: number; choices?: string[] };
    maxLength?: number;
    onFindPeople?: PdfAnnotations['onFindPeople'];
    /** Told whether it has something to save, and that it has not once it closes. */
    onUnsavedChange: (isUnsaved: boolean) => void;
    onSave: (changes: WrittenText) => Promise<unknown>;
    onCancel: () => void;
    /** Starts to draw the annotation at another place, for those that are on a page. */
    onChangePlace?: () => void;
    placeLabel?: string;
    placeRef?: RefObject<HTMLButtonElement | null>;
}

/**
 * A field of the form. Until the user changes it, it follows what is saved: someone else can save another value meanwhile.
 */
function useField<T>(saved: T) {
    const [edit, setEdit] = useState<{ value: T; from: T }>();
    const hasChanges = edit !== undefined && edit.value !== saved;
    return {
        value: edit ? edit.value : saved,
        set: (value: T) => setEdit((current) => ({ value, from: current ? current.from : saved })),
        /** From here it follows no more, although it has the same value. */
        touch: () => setEdit((current) => current ?? { value: saved, from: saved }),
        isTouched: edit !== undefined,
        hasChanges,
        /** Whether it would replace a value that the user did not start from. */
        isConflict: hasChanges && edit.from !== saved,
    };
}

/** The field of the text in the form. */
const FIELD = '[data-field]';

export function AnnotationForm({
    shape,
    label,
    text: savedText,
    mentions: savedMentions = [],
    isRequired,
    color: savedColor,
    time: savedTime,
    reason: savedReason,
    maxLength,
    onFindPeople,
    onUnsavedChange,
    onSave,
    onCancel,
    onChangePlace,
    placeLabel,
    placeRef,
}: AnnotationFormProps) {
    const { t } = useUITranslation();
    const written = useField(savedText);
    const text = written.value;
    const setText = written.set;
    /** Those that were chosen, also when their name is not in the text any more. */
    const [chosen, setChosen] = useState(savedMentions);
    const mentions = written.isTouched
        ? [...chosen, ...savedMentions.filter(({ user }) => !chosen.some((other) => other.user === user))]
        : savedMentions;
    const { value: color, set: setColor, ...colorField } = useField(savedColor);
    const { value: reason, set: setReason, ...reasonField } = useField(savedReason?.text ?? '');
    const start = useField(savedTime ? formatTime(savedTime.start) : '');
    const end = useField(savedTime?.end === undefined ? '' : formatTime(savedTime.end));
    // One that the user did not change keeps its precision.
    const startTime = start.hasChanges ? parseTime(start.value) : savedTime?.start;
    const endTime = end.hasChanges ? parseTime(end.value) : savedTime?.end;
    const isEndMissing = !end.value.trim();
    const time = startTime === undefined ? undefined : { start: startTime, ...(isEndMissing ? {} : { end: endTime }) };
    const duration = useContext(PlayerContext)?.getDuration();
    let startError: string | undefined;
    if (savedTime && startTime === undefined) startError = t('pdf.timeInvalid');
    else if (start.hasChanges && startTime !== undefined && duration !== undefined && startTime > duration)
        startError = t('pdf.startAfterEnd', { time: formatTime(Math.floor(duration * 1000) / 1000) });
    let endError: string | undefined;
    if (savedTime && !isEndMissing) {
        if (endTime === undefined) endError = t('pdf.timeInvalid');
        else if (startTime !== undefined && endTime <= startTime) endError = t('pdf.endBeforeStart');
    }
    const [isSaving, setIsSaving] = useState(false);
    /** Whether saving would replace what someone else saved. */
    const isChanged = !isSaving && [written, colorField, reasonField, start, end].some(({ isConflict }) => isConflict);
    /** Who is told: a person can be chosen for a name that was there before. */
    const usersOf = (written: string, chosen: readonly PdfAnnotationMention[] = []) =>
        mentionsIn(written, chosen)
            .map(({ user }) => user)
            .join();
    const hasChanges =
        written.hasChanges ||
        colorField.hasChanges ||
        reasonField.hasChanges ||
        start.hasChanges ||
        end.hasChanges ||
        (written.isTouched && usersOf(text, mentions) !== usersOf(savedText, savedMentions));
    const isUnsaved = isSaving || hasChanges;
    useLayoutEffect(() => {
        onUnsavedChange(isUnsaved);
        return () => onUnsavedChange(false);
    }, [isUnsaved, onUnsavedChange]);
    const formRef = useRef<HTMLFormElement>(null);
    const name = useId();
    const stamps = [
        t('pdf.stampApproved'),
        t('pdf.stampRejected'),
        t('pdf.stampReviewed'),
        t('pdf.stampDraft'),
        t('pdf.stampConfidential'),
    ];
    const colorNames: Record<keyof typeof ANNOTATION_COLORS, string> = {
        yellow: t('pdf.yellow'),
        green: t('pdf.green'),
        blue: t('pdf.blue'),
        red: t('pdf.red'),
    };

    useEffect(() => {
        const field = formRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(FIELD);
        field?.focus();
        field?.setSelectionRange(field.value.length, field.value.length);
        formRef.current?.scrollIntoView({ block: 'nearest' });
    }, []);

    // The button that saves was off meanwhile, and lost the focus. The form is still here when it was not saved.
    useEffect(() => {
        if (!isSaving && isFocusLost()) formRef.current?.querySelector<HTMLElement>(FIELD)?.focus();
    }, [isSaving]);

    const isStamp = shape?.type === 'stamp';
    const isMissing = (isRequired && !text.trim()) || startError !== undefined || endError !== undefined;
    // What is typed while it is saved would not be.
    const field = {
        dir: 'auto',
        value: text,
        maxLength,
        readOnly: isSaving,
        'aria-label': label,
        'aria-required': isRequired || undefined,
        placeholder: label,
    };
    return (
        <form
            ref={formRef}
            // Escape cancels; the layer around the viewer stays open.
            data-handles-escape
            className="flex flex-col gap-2"
            onKeyDown={(event) => {
                // One that ends a composition is not for the form.
                if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (!isSaving) onCancel();
            }}
            onSubmit={async (event) => {
                event.preventDefault();
                if (isSaving || isMissing) return;
                setIsSaving(true);
                await onSave({
                    text: text.trim(),
                    mentions: mentionsIn(text, mentions),
                    ...(savedTime ? { time } : {}),
                    ...(savedReason ? { reason: reason.trim() } : { color }),
                });
                setIsSaving(false);
            }}
        >
            {isChanged && (
                <div role="alert">
                    <p className="text-attention">{t('pdf.changedMeanwhile')}</p>
                    {savedReason?.text && (
                        <p dir="auto" className="font-medium wrap-break-word">
                            {savedReason.text}
                        </p>
                    )}
                    <p dir="auto" className="whitespace-pre-wrap wrap-break-word">
                        {savedText}
                    </p>
                </div>
            )}
            {savedTime && (
                <div className="grid grid-cols-2 gap-2">
                    <TimeField
                        label={t('pdf.startTime')}
                        value={start.value}
                        onChange={start.set}
                        error={startError}
                        readOnly={isSaving}
                    />
                    <TimeField
                        label={t('pdf.endTime')}
                        placeholder={t('pdf.endTimePlaceholder')}
                        value={end.value}
                        onChange={end.set}
                        error={endError}
                        readOnly={isSaving}
                    />
                </div>
            )}
            {savedReason && (
                <ReasonField
                    value={reason}
                    onChange={setReason}
                    maxLength={savedReason.maxLength}
                    choices={savedReason.choices}
                    readOnly={isSaving}
                />
            )}
            {isStamp ? (
                <Input {...field} data-field clearable={false} onChange={setText} />
            ) : onFindPeople ? (
                <MentionTextarea
                    {...field}
                    data-field
                    rows={2}
                    onValueChange={setText}
                    mentions={mentions}
                    onMention={(mention) => {
                        written.touch();
                        setChosen((current) => [...current.filter(({ user }) => user !== mention.user), mention]);
                    }}
                    onFindPeople={onFindPeople}
                />
            ) : (
                <Textarea {...field} data-field rows={2} onChange={(event) => setText(event.target.value)} />
            )}
            {isStamp && onFindPeople && hasMentionStart(text) && (
                <p role="status" className="text-sm text-muted">
                    {t('pdf.stampMention')}
                </p>
            )}
            {isStamp && (
                <fieldset className="flex flex-wrap gap-1" disabled={isSaving}>
                    <legend className="sr-only">{t('pdf.commonStamps')}</legend>
                    {stamps.map((stamp) => (
                        <Button key={stamp} variant="outline" size="xs" onClick={() => setText(stamp)}>
                            {stamp}
                        </Button>
                    ))}
                </fieldset>
            )}
            <div className="flex flex-wrap items-center gap-1">
                {shape && !savedReason && (
                    <fieldset className="flex gap-1" disabled={isSaving}>
                        <legend className="sr-only">{t('pdf.color')}</legend>
                        {(Object.keys(ANNOTATION_COLORS) as (keyof typeof ANNOTATION_COLORS)[]).map((key) => (
                            <label key={key} title={colorNames[key]} className="cursor-pointer">
                                <input
                                    type="radio"
                                    name={name}
                                    className="peer sr-only"
                                    aria-label={colorNames[key]}
                                    checked={color === ANNOTATION_COLORS[key]}
                                    onChange={() => setColor(ANNOTATION_COLORS[key])}
                                />
                                <span
                                    className="block size-6 rounded-full border border-border peer-checked:ring-2 peer-checked:ring-info peer-checked:ring-offset-1 peer-checked:ring-offset-background peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-ring"
                                    style={{ backgroundColor: ANNOTATION_COLORS[key] }}
                                />
                            </label>
                        ))}
                    </fieldset>
                )}
                {onChangePlace && (
                    <Button
                        ref={placeRef}
                        variant="ghost"
                        size="xs"
                        title={t('pdf.changePlace')}
                        aria-label={placeLabel}
                        isDisabled={isSaving}
                        onClick={() => {
                            // What is written stays.
                            if (!hasChanges) onCancel();
                            onChangePlace();
                        }}
                    >
                        <Move />
                    </Button>
                )}
                <div className="ms-auto flex gap-1">
                    <Button variant="outline" size="xs" isDisabled={isSaving} onClick={onCancel}>
                        {t('modal.cancel')}
                    </Button>
                    <Button type="submit" size="xs" isDisabled={isSaving || isMissing}>
                        {t('modal.save')}
                    </Button>
                </div>
            </div>
        </form>
    );
}

interface ReasonFieldProps {
    value: string;
    onChange: (reason: string) => void;
    /** Without it, the field has a name for screen readers only. */
    label?: string;
    maxLength?: number;
    choices?: string[];
    readOnly?: boolean;
    /** On one line with its label. */
    isInline?: boolean;
}

/** The reason of the marks that the user makes, as long as this is displayed. */
export function NewReasonField({
    editor,
    ...props
}: { editor: AnnotationEditor } & Pick<ReasonFieldProps, 'readOnly' | 'isInline'>) {
    const { t } = useUITranslation();
    const { annotations, showNewReason } = editor;
    const { maxReasonLength, reasons } = annotations?.redactions ?? {};
    useEffect(() => showNewReason(), [showNewReason]);
    return (
        <ReasonField
            {...props}
            label={t('pdf.newRedactionReason')}
            value={editor.newReason}
            onChange={editor.setNewReason}
            maxLength={maxReasonLength}
            choices={reasons}
        />
    );
}

/** Why something is redacted: one of the choices, or another one. */
export function ReasonField({ value, onChange, label, maxLength, choices = [], readOnly, isInline }: ReasonFieldProps) {
    const { t } = useUITranslation();
    const id = useId();
    return (
        <div className={isInline ? 'flex min-w-0 flex-wrap items-center gap-1' : 'flex flex-col gap-1'}>
            {label && (
                <label htmlFor={id} className="text-xs text-muted">
                    {label}
                </label>
            )}
            <div className={isInline ? 'w-40' : undefined}>
                <Input
                    id={id}
                    dir="auto"
                    value={value}
                    onChange={onChange}
                    clearable={false}
                    maxLength={maxLength}
                    readOnly={readOnly}
                    size={isInline ? 'sm' : undefined}
                    aria-label={label ? undefined : t('pdf.redactionReason')}
                    placeholder={t('pdf.redactionReason')}
                />
            </div>
            {choices.length > 0 && !readOnly && (
                <div className="flex flex-wrap gap-1">
                    {choices.map((choice) => (
                        <Button
                            key={choice}
                            variant={choice === value ? 'secondary' : 'outline'}
                            size="xs"
                            className="h-auto max-w-full whitespace-normal wrap-anywhere text-start"
                            aria-label={t('pdf.useReason', { reason: choice })}
                            // Not left out once it is chosen: it has the focus.
                            aria-pressed={choice === value}
                            onClick={() => onChange(choice)}
                        >
                            {choice}
                        </Button>
                    ))}
                </div>
            )}
        </div>
    );
}
