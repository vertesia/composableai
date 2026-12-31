import { Button, cn, DeleteModal, FormItem, Input, Textarea } from '@vertesia/ui/core';
import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { Move, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { UserInfo } from '../../user/index.js';
import { isFocusLost } from './focus.js';
import { toolOf } from './geometry.js';
import type { PdfAnnotation } from './types.js';
import { ANNOTATION_COLORS, type AnnotationEditor, DEFAULT_COLORS, showsText } from './useAnnotationEditor.js';

interface AnnotationListProps {
    editor: AnnotationEditor;
    /** Shows a page, for the annotation that the user chose. */
    onShowPage: (page: number) => void;
    className?: string;
}

/** What an annotation is, in the language of the user. */
function useAnnotationName() {
    const { t } = useUITranslation();
    return ({ shape, page }: Pick<PdfAnnotation, 'shape' | 'page'>) => {
        const names = {
            highlight: t('pdf.highlight'),
            square: t('pdf.rectangle'),
            circle: t('pdf.oval'),
            line: t('pdf.line'),
            arrow: t('pdf.arrow'),
            text: t('pdf.note'),
            freetext: t('pdf.textBox'),
            stamp: t('pdf.stamp'),
            other: t('pdf.otherAnnotation'),
        };
        const type = shape.type === 'other' ? shape.type : toolOf(shape);
        return `${names[type]} · ${t('pdf.pageNumber', { pageNumber: page })}`;
    };
}

/** The annotations of the document in the order of its pages, to read and change them without the pointer. */
export function AnnotationList({ editor, onShowPage, className }: AnnotationListProps) {
    const { t } = useUITranslation();
    const nameOf = useAnnotationName();
    const { annotations, draft } = editor;
    const listRef = useRef<HTMLElement>(null);
    const [idToDelete, setIdToDelete] = useState<string>();
    const deletedId = useRef<string>(undefined);
    const items = [...(annotations?.items ?? [])].sort((a, b) => a.page - b.page);
    const earlier = items.filter(({ isOnEarlierFile }) => isOnEarlierFile);
    const current = items.filter(({ isOnEarlierFile }) => !isOnEarlierFile);

    // The button that opened the dialog is gone with its annotation.
    useEffect(() => {
        if (!idToDelete) return;
        return () => {
            if (deletedId.current === idToDelete) listRef.current?.focus();
        };
    }, [idToDelete]);

    // So is the form of a new text once it is saved or dropped.
    const hasDraft = draft !== undefined;
    useEffect(() => {
        if (!hasDraft) return;
        return () => {
            if (isFocusLost()) listRef.current?.focus();
        };
    }, [hasDraft]);

    const renderItem = (annotation: PdfAnnotation) => (
        <AnnotationItem
            key={annotation.id}
            editor={editor}
            annotation={annotation}
            onShowPage={onShowPage}
            onDelete={() => setIdToDelete(annotation.id)}
        />
    );
    return (
        <section
            ref={listRef}
            tabIndex={-1}
            aria-label={t('pdf.annotations')}
            className={cn(
                'flex flex-col gap-2 overflow-y-auto p-2 text-sm outline-none',
                'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                className,
            )}
        >
            {annotations?.notice && <p className="text-attention">{annotations.notice}</p>}
            {draft && (
                <div className="flex flex-col gap-2 rounded-md border border-info p-2">
                    <span className="font-medium">{nameOf(draft)}</span>
                    <AnnotationForm
                        shape={draft.shape}
                        text=""
                        color={draft.color}
                        maxLength={annotations?.maxTextLength}
                        onSave={editor.finishDraft}
                        onCancel={() => void editor.finishDraft()}
                    />
                </div>
            )}
            {items.length === 0 && !draft && <p className="text-muted">{t('pdf.noAnnotations')}</p>}
            {current.length > 0 && <ul className="flex flex-col gap-2">{current.map(renderItem)}</ul>}
            {earlier.length > 0 && (
                <>
                    <h3 className="font-medium">{t('pdf.onEarlierFile')}</h3>
                    <p className="text-xs text-muted">{t('pdf.onEarlierFileHelp')}</p>
                    <ul className="flex flex-col gap-2">{earlier.map(renderItem)}</ul>
                </>
            )}
            <DeleteModal
                idToDelete={idToDelete}
                title={t('pdf.deleteAnnotation')}
                content={t('pdf.deleteAnnotationConfirm')}
                // The dialog of another one may have been opened before this one was deleted.
                setIdToDelete={(id) => setIdToDelete((current) => (current === idToDelete ? id : current))}
                deleteApi={async (id) => {
                    const annotation = items.find((item) => item.id === id);
                    if (!annotation) return;
                    await editor.remove(annotation);
                    deletedId.current = id;
                }}
            />
        </section>
    );
}

interface AnnotationItemProps {
    editor: AnnotationEditor;
    annotation: PdfAnnotation;
    onShowPage: (page: number) => void;
    onDelete: () => void;
}

function AnnotationItem({ editor, annotation, onShowPage, onDelete }: AnnotationItemProps) {
    const { t } = useUITranslation();
    const { formatDateTime } = useLocaleFormat();
    const { id, page, shape, text, author, updatedAt, isOnEarlierFile, canEdit, canDelete } = annotation;
    const isSelected = editor.selectedId === id;
    const isEdited = editor.editedId === id;
    const itemRef = useRef<HTMLLIElement>(null);
    const editRef = useRef<HTMLButtonElement>(null);

    // Chosen on its page: the item may be out of view in the list.
    useEffect(() => {
        if (isSelected) itemRef.current?.scrollIntoView({ block: 'nearest' });
    }, [isSelected]);

    // The surface on the page had the focus.
    const moveRef = useRef<HTMLButtonElement>(null);
    const isMoved = editor.moving?.id === id;
    useEffect(() => {
        if (!isMoved) return;
        return () => {
            if (isFocusLost()) moveRef.current?.focus();
        };
    }, [isMoved]);

    // The form had the focus.
    const wasEdited = useRef(false);
    useEffect(() => {
        if (wasEdited.current && !isEdited && isFocusLost()) editRef.current?.focus();
        wasEdited.current = isEdited;
    }, [isEdited]);

    const name = useAnnotationName()(annotation);
    const color = annotation.color ?? (shape.type === 'other' ? undefined : DEFAULT_COLORS[shape.type]);
    const label = (action: string) => `${action}: ${name}`;
    const canShow = !isOnEarlierFile && shape.type !== 'other';
    return (
        <li
            ref={itemRef}
            className={cn('flex flex-col gap-1 rounded-md border p-2', isSelected ? 'border-info' : 'border-border')}
        >
            <div className="flex items-center gap-1">
                <span
                    aria-hidden="true"
                    className="size-3 shrink-0 rounded-full border border-border"
                    style={{ backgroundColor: color }}
                />
                {canShow ? (
                    <Button
                        variant="unstyled"
                        size="none"
                        className="min-h-6 min-w-0 flex-1 justify-start whitespace-normal text-start wrap-break-word"
                        aria-current={isSelected || undefined}
                        onClick={() => {
                            editor.reveal(annotation);
                            onShowPage(page);
                        }}
                    >
                        {name}
                    </Button>
                ) : (
                    <span className="min-w-0 flex-1 font-medium wrap-break-word">{name}</span>
                )}
                {canEdit && canShow && (
                    <Button
                        ref={moveRef}
                        variant="ghost"
                        size="xs"
                        title={t('pdf.changePlace')}
                        aria-label={label(t('pdf.changePlace'))}
                        onClick={() => {
                            onShowPage(page);
                            editor.start(toolOf(shape), annotation);
                        }}
                    >
                        <Move />
                    </Button>
                )}
                {canEdit && (
                    <Button
                        ref={editRef}
                        variant="ghost"
                        size="xs"
                        title={t('pdf.editAnnotation')}
                        aria-label={label(t('pdf.editAnnotation'))}
                        // One text at a time: another one that is being written would be lost.
                        isDisabled={editor.isWriting && !isEdited}
                        onClick={() => editor.startEdit(id)}
                    >
                        <Pencil />
                    </Button>
                )}
                {canDelete && (
                    <Button
                        variant="ghost"
                        size="xs"
                        title={t('pdf.deleteAnnotation')}
                        aria-label={label(t('pdf.deleteAnnotation'))}
                        onClick={onDelete}
                    >
                        <Trash2 className="text-destructive" />
                    </Button>
                )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted wrap-anywhere">
                <UserInfo userRef={author} showTitle size="sm" />
                {updatedAt && <span>{formatDateTime(updatedAt)}</span>}
            </div>
            {isEdited ? (
                <AnnotationForm
                    shape={shape}
                    text={text ?? ''}
                    color={color}
                    maxLength={editor.annotations?.maxTextLength}
                    onSave={async (changes) => {
                        const isSaved = await editor.change(annotation, changes);
                        if (isSaved) editor.endEdit(id);
                    }}
                    onCancel={() => editor.endEdit(id)}
                />
            ) : (
                text && (
                    <p dir="auto" className="whitespace-pre-wrap wrap-break-word">
                        {text}
                    </p>
                )
            )}
        </li>
    );
}

interface AnnotationFormProps {
    shape: PdfAnnotation['shape'];
    text: string;
    color?: string;
    maxLength?: number;
    onSave: (changes: { text: string; color?: string }) => Promise<unknown>;
    onCancel: () => void;
}

/** The field of the text in the form. */
const FIELD = '[data-field]';

function AnnotationForm({
    shape,
    text: savedText,
    color: savedColor,
    maxLength,
    onSave,
    onCancel,
}: AnnotationFormProps) {
    const { t } = useUITranslation();
    const [text, setText] = useState(savedText);
    const [color, setColor] = useState(savedColor);
    const [isSaving, setIsSaving] = useState(false);
    /** What the user started from: someone else can save another text or color meanwhile. */
    const [opened] = useState({ text: savedText, color: savedColor });
    const isChanged = !isSaving && (savedText !== opened.text || savedColor !== opened.color);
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

    const isStamp = shape.type === 'stamp';
    const isMissing = showsText(shape) && !text.trim();
    // What is typed while it is saved would not be.
    const field = {
        dir: 'auto',
        value: text,
        maxLength,
        readOnly: isSaving,
        'aria-required': showsText(shape) || undefined,
    };
    return (
        <form
            ref={formRef}
            // Escape cancels; the layer around the viewer stays open.
            data-handles-escape
            className="flex flex-col gap-2"
            onKeyDown={(event) => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                if (!isSaving) onCancel();
            }}
            onSubmit={async (event) => {
                event.preventDefault();
                if (isSaving || isMissing) return;
                setIsSaving(true);
                await onSave({ text: text.trim(), color });
                setIsSaving(false);
            }}
        >
            {isChanged && (
                <div role="alert">
                    <p className="text-attention">{t('pdf.changedMeanwhile')}</p>
                    <p dir="auto" className="whitespace-pre-wrap wrap-break-word">
                        {savedText}
                    </p>
                </div>
            )}
            <FormItem label={t('pdf.annotationText')} required={showsText(shape)}>
                {isStamp ? (
                    <Input {...field} data-field clearable={false} onChange={setText} />
                ) : (
                    <Textarea {...field} data-field rows={3} onChange={(event) => setText(event.target.value)} />
                )}
            </FormItem>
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
            <div className="flex justify-end gap-1">
                <Button variant="outline" size="xs" isDisabled={isSaving} onClick={onCancel}>
                    {t('modal.cancel')}
                </Button>
                <Button type="submit" size="xs" isDisabled={isSaving || isMissing}>
                    {t('modal.save')}
                </Button>
            </div>
        </form>
    );
}
