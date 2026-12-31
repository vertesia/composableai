import { Button, cn, DeleteModal, errorMessage, Input, Textarea, useToast } from '@vertesia/ui/core';
import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { Check, Download, LocateFixed, Move, Pencil, RotateCcw, Trash2, Upload } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useAcknowledgeOnRender } from '../../notifications/NotificationAcknowledgement.js';
import { UserInfo } from '../../user/index.js';
import { isFocusLost, useFocusAfter } from './focus.js';
import { toolOf } from './geometry.js';
import { MentionTextarea } from './MentionTextarea.js';
import { hasMentionStart, mentionsIn, textParts } from './mentions.js';
import type { PdfAnnotation, PdfAnnotationMention, PdfAnnotationReply, PdfAnnotations } from './types.js';
import {
    ANNOTATION_COLORS,
    type AnnotationEditor,
    DEFAULT_COLORS,
    showsText,
    type WrittenText,
} from './useAnnotationEditor.js';

interface AnnotationListProps {
    editor: AnnotationEditor;
    /** Shows a page, for the annotation that the user chose. */
    onShowPage: (page: number) => void;
    /** Once the PDF is read. */
    pageCount?: number;
    className?: string;
}

/** Next to a name, in digits: the month in letters does not fit in every language. */
const SHORT_DATE: Intl.DateTimeFormatOptions = { dateStyle: 'short', timeStyle: 'short' };

/** Actions that show when their item is pointed at, has the focus or is selected. Always where there is a touch screen. */
const actionsClass = (isShown: boolean) =>
    cn(
        'flex shrink-0 items-center',
        !isShown && 'opacity-0 any-pointer-coarse:opacity-100',
        'group-hover/item:opacity-100 group-focus-within/item:opacity-100',
    );

/** A text as it was written, with the names that it mentions. */
function CommentText({ text, mentions }: { text: string; mentions?: PdfAnnotationMention[] }) {
    return (
        <p dir="auto" className="whitespace-pre-wrap wrap-break-word">
            {textParts(text, mentions).map((part, index) =>
                part.isMention ? (
                    <span key={index} className="font-medium text-info">
                        {part.text}
                    </span>
                ) : (
                    part.text
                ),
            )}
        </p>
    );
}

/** What is on the screen of an annotation, for the notifications of its comments. Without a mention or a reply it has none. */
function occurrenceOf({ id, updatedAt, mentions, replies = [] }: PdfAnnotation) {
    if (!mentions?.length && replies.length === 0) return undefined;
    const times = [updatedAt, ...replies.map((reply) => reply.updatedAt ?? reply.createdAt)];
    const latest = Math.max(...times.map((time) => (time ? Date.parse(time) : 0)));
    return { type: 'annotation', id, as_of: new Date(latest).toISOString() };
}

/** What an annotation is, in the language of the user. */
function useAnnotationName() {
    const { t } = useUITranslation();
    return ({ shape, page }: Pick<PdfAnnotation, 'shape' | 'page'>) => {
        const names = {
            highlight: t('pdf.highlight'),
            underline: t('pdf.underline'),
            strikeout: t('pdf.strikeout'),
            square: t('pdf.rectangle'),
            circle: t('pdf.oval'),
            line: t('pdf.line'),
            arrow: t('pdf.arrow'),
            polyline: t('pdf.connectedLines'),
            polygon: t('pdf.polygon'),
            ink: t('pdf.freehand'),
            text: t('pdf.note'),
            freetext: t('pdf.textBox'),
            stamp: t('pdf.stamp'),
            other: t('pdf.otherAnnotation'),
        };
        const type = shape.type === 'other' ? shape.type : toolOf(shape);
        return `${names[type]} · ${t('pdf.pageNumber', { pageNumber: page })}`;
    };
}

/** Who wrote an annotation or a reply, and when. Of an imported one, also who did elsewhere. */
function Byline({
    author,
    time,
    importedFrom,
    children,
}: Pick<PdfAnnotation, 'author' | 'importedFrom'> & { time?: string; children?: ReactNode }) {
    const { t } = useUITranslation();
    const { formatDateTime } = useLocaleFormat();
    return (
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-xs text-muted wrap-anywhere">
            {importedFrom && (
                <>
                    <bdi>{importedFrom.author ?? t('pdf.unknownAuthor')}</bdi>
                    {importedFrom.createdAt && <span>{formatDateTime(importedFrom.createdAt, SHORT_DATE)}</span>}
                    <span>{t('pdf.importedBy')}</span>
                </>
            )}
            <UserInfo userRef={author} showTitle size="sm" />
            {time && <span>{formatDateTime(time, SHORT_DATE)}</span>}
            {children}
        </div>
    );
}

/** Takes the annotations of the document to a file, and those of a file to the document. */
interface FileActionsProps {
    annotations: PdfAnnotations;
    /** Drawings are added as drafts, which imported ones are not. */
    addsDrafts: boolean;
    pageCount?: number;
}

function FileActions({ annotations, addsDrafts, pageCount }: FileActionsProps) {
    const { t } = useUITranslation();
    const toast = useToast();
    const { canAdd, items, onExport, onImport } = annotations;
    const inputRef = useRef<HTMLInputElement>(null);
    const [isBusy, setIsBusy] = useState(false);
    const canImport = onImport !== undefined && canAdd;
    const canExport = onExport !== undefined && items.some(({ isDraft }) => !isDraft);
    if (!canImport && !canExport) return null;
    const importLabel = addsDrafts ? t('pdf.importNotAsDrafts') : t('pdf.importAnnotations');
    const run = async (action: () => Promise<unknown>, failure: string) => {
        setIsBusy(true);
        try {
            await action();
        } catch (error: unknown) {
            toast({ title: failure, description: errorMessage(error), status: 'error' });
        }
        setIsBusy(false);
    };
    const importFrom = async (file: File) => {
        if (!onImport || !pageCount) return;
        const { added, existing, refused, failure } = await onImport(file, pageCount);
        const others = [
            existing > 0 && t('pdf.importExisting', { number: existing }),
            refused > 0 && t('pdf.importRefused', { number: refused }),
            failure !== undefined && errorMessage(failure),
        ];
        toast({
            title: t('pdf.annotationsImported', { count: added }),
            description: others.filter(Boolean).join(' '),
            status: failure !== undefined ? 'error' : refused > 0 ? 'warning' : 'success',
        });
    };
    return (
        <div className="ms-auto flex">
            {canImport && (
                <>
                    <input
                        ref={inputRef}
                        type="file"
                        hidden
                        accept=".xfdf,application/vnd.adobe.xfdf"
                        onChange={({ target }) => {
                            const file = target.files?.[0];
                            // The same file can be chosen again.
                            target.value = '';
                            if (file) void run(() => importFrom(file), t('pdf.notImported'));
                        }}
                    />
                    <Button
                        variant="ghost"
                        size="xs"
                        title={importLabel}
                        aria-label={importLabel}
                        // It keeps the focus: a button that is off would lose it.
                        aria-disabled={isBusy || !pageCount}
                        onClick={() => !isBusy && pageCount && inputRef.current?.click()}
                    >
                        <Upload />
                    </Button>
                </>
            )}
            {canExport && (
                <Button
                    variant="ghost"
                    size="xs"
                    title={t('pdf.exportAnnotations')}
                    aria-label={t('pdf.exportAnnotations')}
                    aria-disabled={isBusy}
                    onClick={() => !isBusy && void run(onExport, t('pdf.notExported'))}
                >
                    <Download />
                </Button>
            )}
        </div>
    );
}

/** The annotations of the document in the order of its pages, to read and change them without the pointer. */
export function AnnotationList({ editor, onShowPage, pageCount, className }: AnnotationListProps) {
    const { t } = useUITranslation();
    const nameOf = useAnnotationName();
    const { annotations, draft, showsResolved } = editor;
    const listRef = useRef<HTMLElement>(null);
    /** What the user is asked to confirm: an annotation, or one of its replies. */
    const [toDelete, setToDelete] = useState<{ annotation: PdfAnnotation; reply?: PdfAnnotationReply }>();
    const idToDelete = toDelete && (toDelete.reply ?? toDelete.annotation).id;
    const deletedId = useRef<string>(undefined);
    const items = [...editor.shown].sort((a, b) => a.page - b.page);
    const resolvedCount = annotations?.items.filter(({ isResolved }) => isResolved).length ?? 0;
    const earlier = items.filter(({ isOnEarlierFile }) => isOnEarlierFile);
    const current = items.filter(({ isOnEarlierFile }) => !isOnEarlierFile);

    // The button that opened the dialog is gone with its annotation.
    useEffect(() => {
        if (!idToDelete) return;
        return () => {
            if (deletedId.current === idToDelete) listRef.current?.focus();
        };
    }, [idToDelete]);

    // So is the button that resolved one, when those are not shown.
    const resolvedId = useRef<string>(undefined);
    useEffect(() => {
        const id = resolvedId.current;
        if (!id || editor.shown.some((item) => item.id === id)) return;
        resolvedId.current = undefined;
        if (isFocusLost()) listRef.current?.focus();
    }, [editor.shown]);

    // So is what the user worked on, when it was a new text or when someone else resolved or deleted it meanwhile.
    useFocusAfter(editor.isWriting || editor.moving !== undefined, listRef);

    // Someone may have replied since the dialog opened.
    const replyCount = annotations?.items.find(({ id }) => id === idToDelete)?.replies?.length ?? 0;
    let confirmation = t('pdf.deleteAnnotationConfirm');
    if (toDelete?.reply) confirmation = t('pdf.deleteReplyConfirm');
    else if (replyCount > 0) confirmation = t('pdf.deleteWithRepliesConfirm', { count: replyCount });

    const renderItem = (annotation: PdfAnnotation) => (
        <AnnotationItem
            key={annotation.id}
            editor={editor}
            annotation={annotation}
            onShowPage={onShowPage}
            onDelete={(reply) => setToDelete({ annotation, reply })}
            onResolve={async (isResolved) => {
                resolvedId.current = isResolved ? annotation.id : undefined;
                const isSaved = await editor.resolve(annotation, isResolved);
                if (!isSaved) resolvedId.current = undefined;
            }}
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
                        label={showsText(draft.shape) ? t('pdf.annotationText') : t('pdf.addComment')}
                        text=""
                        isRequired={showsText(draft.shape)}
                        color={draft.color}
                        maxLength={annotations?.maxTextLength}
                        onFindPeople={annotations?.onFindPeople}
                        onUnsavedChange={editor.setIsUnsaved}
                        onSave={editor.finishDraft}
                        onCancel={() => void editor.finishDraft()}
                    />
                </div>
            )}
            <div className="flex flex-wrap items-start gap-1 empty:hidden">
                {annotations?.canAdd && annotations.onPublish && (
                    <Button
                        variant={editor.addsDrafts ? 'secondary' : 'outline'}
                        size="xs"
                        className="h-auto self-start text-start whitespace-normal"
                        aria-pressed={editor.addsDrafts}
                        onClick={() => editor.setAddsDrafts(!editor.addsDrafts)}
                    >
                        {t('pdf.addAsDrafts')}
                    </Button>
                )}
                {resolvedCount > 0 && (
                    <Button
                        variant={showsResolved ? 'secondary' : 'outline'}
                        size="xs"
                        className="h-auto self-start text-start whitespace-normal"
                        aria-pressed={showsResolved}
                        onClick={() => editor.setShowsResolved(!showsResolved)}
                    >
                        {t('pdf.showResolved', { number: resolvedCount })}
                    </Button>
                )}
                {annotations && (
                    <FileActions annotations={annotations} addsDrafts={editor.addsDrafts} pageCount={pageCount} />
                )}
            </div>
            {items.length === 0 && !draft && (
                <p className="text-muted">{resolvedCount > 0 ? t('pdf.noOpenAnnotations') : t('pdf.noAnnotations')}</p>
            )}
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
                title={toDelete?.reply ? t('pdf.deleteReply') : t('pdf.deleteAnnotation')}
                content={confirmation}
                // The dialog of another one may have been opened before this one was deleted. It only closes.
                setIdToDelete={() => setToDelete((current) => (current === toDelete ? undefined : current))}
                deleteApi={async (id) => {
                    if (!toDelete) return;
                    const { annotation, reply } = toDelete;
                    if (reply) await editor.removeReply(annotation, reply);
                    else await editor.remove(annotation);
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
    onDelete: (reply?: PdfAnnotationReply) => void;
    onResolve: (isResolved: boolean) => Promise<void>;
}

function AnnotationItem({ editor, annotation, onShowPage, onDelete, onResolve }: AnnotationItemProps) {
    const { t } = useUITranslation();
    const { formatDateTime } = useLocaleFormat();
    const { id, page, shape, text, mentions, author, updatedAt, importedFrom, isOnEarlierFile, canEdit, canDelete } =
        annotation;
    const { replies = [], isResolved = false, resolvedBy, resolvedAt, canReply, isDraft = false } = annotation;
    const isSelected = editor.selectedId === id;
    const isEdited = editor.editedId === id;
    const itemRef = useRef<HTMLLIElement>(null);
    const editRef = useRef<HTMLButtonElement>(null);
    useAcknowledgeOnRender(occurrenceOf(annotation), itemRef);

    // Chosen on its page: the item may be out of view in the list.
    // biome-ignore lint/correctness/useExhaustiveDependencies: the selected one can be revealed again
    useEffect(() => {
        if (isSelected) itemRef.current?.scrollIntoView({ block: 'nearest' });
    }, [isSelected, editor.revealCount]);

    // The surface on the page had the focus.
    const moveRef = useRef<HTMLButtonElement>(null);
    const isMoved = editor.moving?.id === id;
    useEffect(() => {
        if (!isMoved) return;
        return () => {
            if (isFocusLost()) (moveRef.current ?? editRef.current)?.focus();
        };
    }, [isMoved]);

    useFocusAfter(isEdited, editRef);
    const replyRef = useRef<HTMLButtonElement>(null);
    const written = editor.writtenReply?.annotationId === id ? editor.writtenReply : undefined;
    const isReplying = written !== undefined && !written.reply;
    const isDeleted = written?.reply && !replies.some((reply) => reply.id === written.reply?.id);
    const shownReplies = written?.reply && isDeleted ? [...replies, written.reply] : replies;
    useFocusAfter(isReplying, replyRef);
    useFocusAfter(isDraft, editRef);
    const [isResolving, setIsResolving] = useState(false);
    const [isPublishing, setIsPublishing] = useState(false);
    // What is being written on it could not be saved once it is resolved.
    const isHeldBack = !isResolved && (isEdited || written !== undefined);
    // What everyone would see is not saved yet.
    const isPublishable = !isPublishing && !isHeldBack && !editor.isUnsaved && !editor.isMoving;

    const name = useAnnotationName()(annotation);
    const color = annotation.color ?? (shape.type === 'other' ? undefined : DEFAULT_COLORS[shape.type]);
    const label = (action: string) => `${action}: ${name}`;
    const canShow = !isOnEarlierFile && shape.type !== 'other';
    const goTo = () => {
        editor.reveal(annotation);
        onShowPage(page);
    };
    return (
        <li
            ref={itemRef}
            className={cn(
                'group/item flex flex-col gap-1 rounded-md border p-2',
                isSelected ? 'border-info' : 'border-border',
            )}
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
                        onClick={goTo}
                    >
                        {name}
                    </Button>
                ) : (
                    <span className="min-w-0 flex-1 font-medium wrap-break-word">{name}</span>
                )}
                <div className={actionsClass(isSelected || isEdited)}>
                    {canShow && (
                        <Button
                            variant="ghost"
                            size="xs"
                            title={t('pdf.goToAnnotation')}
                            aria-label={label(t('pdf.goToAnnotation'))}
                            onClick={goTo}
                        >
                            <LocateFixed />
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
                            isDisabled={editor.isUnsaved && !isEdited}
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
                            onClick={() => onDelete()}
                        >
                            <Trash2 className="text-muted" />
                        </Button>
                    )}
                </div>
            </div>
            <Byline author={author} time={updatedAt} importedFrom={importedFrom} />
            {isEdited ? (
                <AnnotationForm
                    shape={shape}
                    label={showsText(shape) ? t('pdf.annotationText') : t('pdf.addComment')}
                    text={text ?? ''}
                    mentions={mentions}
                    isRequired={showsText(shape)}
                    color={color}
                    maxLength={editor.annotations?.maxTextLength}
                    onFindPeople={editor.annotations?.onFindPeople}
                    onUnsavedChange={editor.setIsUnsaved}
                    onSave={async (changes) => {
                        const isSaved = await editor.change(annotation, changes);
                        if (isSaved) editor.endEdit(id);
                    }}
                    onCancel={() => editor.endEdit(id)}
                    placeLabel={label(t('pdf.changePlace'))}
                    placeRef={moveRef}
                    onChangePlace={
                        canShow
                            ? () => {
                                  onShowPage(page);
                                  editor.start(toolOf(shape), annotation);
                              }
                            : undefined
                    }
                />
            ) : (
                text && <CommentText text={text} mentions={mentions} />
            )}
            {shownReplies.length > 0 && (
                <ul
                    aria-label={label(t('pdf.replies'))}
                    className="flex flex-col gap-2 border-s-2 border-border ps-2 pt-1"
                >
                    {shownReplies.map((reply, index) => (
                        <ReplyItem
                            key={reply.id}
                            editor={editor}
                            annotation={annotation}
                            reply={reply}
                            label={(action) => label(`${action} ${index + 1}`)}
                            onDelete={() => onDelete(reply)}
                        />
                    ))}
                </ul>
            )}
            {isReplying && (
                <AnnotationForm
                    label={t('pdf.writeReply')}
                    text=""
                    isRequired
                    maxLength={editor.annotations?.maxTextLength}
                    onFindPeople={editor.annotations?.onFindPeople}
                    onUnsavedChange={editor.setIsUnsaved}
                    onSave={async (written) => {
                        if (await editor.saveReply(annotation, written)) editor.endReply(id);
                    }}
                    onCancel={() => editor.endReply(id)}
                />
            )}
            {isDraft && (
                <div className="flex flex-wrap items-center gap-x-2">
                    <span className="text-xs text-attention">{t('pdf.draft')}</span>
                    {canEdit && editor.annotations?.onPublish && (
                        <Button
                            variant="outline"
                            size="xs"
                            aria-label={label(t('pdf.publish'))}
                            // It keeps the focus: a button that is off would lose it.
                            aria-disabled={!isPublishable}
                            onClick={async () => {
                                if (!isPublishable) return;
                                setIsPublishing(true);
                                await editor.publish(annotation);
                                setIsPublishing(false);
                            }}
                        >
                            {t('pdf.publish')}
                        </Button>
                    )}
                </div>
            )}
            {isResolved && (
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted wrap-anywhere">
                    <span className="text-success">{t('pdf.resolved')}</span>
                    {resolvedBy && <UserInfo userRef={resolvedBy} showTitle size="sm" />}
                    {resolvedAt && <span>{formatDateTime(resolvedAt, SHORT_DATE)}</span>}
                </div>
            )}
            {canReply && (
                // Out of the way of what is being written, but not while a button there has the focus, which would be lost.
                <div className={cn('-ms-1.5 flex flex-wrap gap-1', isHeldBack && 'not-focus-within:hidden')}>
                    {editor.annotations?.onReply && !isResolved && !isReplying && (
                        <Button
                            ref={replyRef}
                            variant="ghost"
                            size="xs"
                            aria-label={label(t('pdf.reply'))}
                            isDisabled={editor.isUnsaved}
                            onClick={() => editor.startReply(id)}
                        >
                            {t('pdf.reply')}
                        </Button>
                    )}
                    {editor.annotations?.onResolve && (
                        <Button
                            variant="ghost"
                            size="xs"
                            aria-label={label(isResolved ? t('pdf.reopen') : t('pdf.resolve'))}
                            // It keeps the focus: a button that is off would lose it.
                            aria-disabled={isResolving || isHeldBack}
                            onClick={async () => {
                                if (isResolving || isHeldBack) return;
                                setIsResolving(true);
                                await onResolve(!isResolved);
                                setIsResolving(false);
                            }}
                        >
                            {isResolved ? <RotateCcw /> : <Check />}
                            {isResolved ? t('pdf.reopen') : t('pdf.resolve')}
                        </Button>
                    )}
                </div>
            )}
        </li>
    );
}

interface ReplyItemProps {
    editor: AnnotationEditor;
    annotation: PdfAnnotation;
    reply: PdfAnnotationReply;
    /** What an action is about. */
    label: (action: string) => string;
    onDelete: () => void;
}

function ReplyItem({ editor, annotation, reply, label, onDelete }: ReplyItemProps) {
    const { t } = useUITranslation();
    const { text, mentions, author, createdAt, importedFrom, isEdited, canEdit, canDelete } = reply;
    const isWritten = editor.writtenReply?.annotationId === annotation.id && editor.writtenReply.reply?.id === reply.id;
    const editRef = useRef<HTMLButtonElement>(null);
    useFocusAfter(isWritten, editRef);
    return (
        <li className="flex flex-col gap-1">
            <div className="flex items-start gap-1">
                <Byline author={author} time={createdAt} importedFrom={importedFrom}>
                    {isEdited && <span>{t('pdf.edited')}</span>}
                </Byline>
                <div className={actionsClass(isWritten || editor.selectedId === annotation.id)}>
                    {canEdit && editor.annotations?.onChangeReply && (
                        <Button
                            ref={editRef}
                            variant="ghost"
                            size="xs"
                            title={t('pdf.editReply')}
                            aria-label={label(t('pdf.editReply'))}
                            isDisabled={editor.isUnsaved && !isWritten}
                            onClick={() => editor.startReply(annotation.id, reply)}
                        >
                            <Pencil />
                        </Button>
                    )}
                    {canDelete && editor.annotations?.onDeleteReply && (
                        <Button
                            variant="ghost"
                            size="xs"
                            title={t('pdf.deleteReply')}
                            aria-label={label(t('pdf.deleteReply'))}
                            onClick={onDelete}
                        >
                            <Trash2 className="text-muted" />
                        </Button>
                    )}
                </div>
            </div>
            {isWritten ? (
                <AnnotationForm
                    label={t('pdf.writeReply')}
                    text={text}
                    mentions={mentions}
                    isRequired
                    maxLength={editor.annotations?.maxTextLength}
                    onFindPeople={editor.annotations?.onFindPeople}
                    onUnsavedChange={editor.setIsUnsaved}
                    onSave={async (changes) => {
                        if (await editor.saveReply(annotation, changes, reply))
                            editor.endReply(annotation.id, reply.id);
                    }}
                    onCancel={() => editor.endReply(annotation.id, reply.id)}
                />
            ) : (
                <CommentText text={text} mentions={mentions} />
            )}
        </li>
    );
}

interface AnnotationFormProps {
    /** None for a reply, which has no color. */
    shape?: PdfAnnotation['shape'];
    /** Shown in the field while it is empty. */
    label: string;
    text: string;
    mentions?: PdfAnnotationMention[];
    isRequired: boolean;
    color?: string;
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

/** The field of the text in the form. */
const FIELD = '[data-field]';

function AnnotationForm({
    shape,
    label,
    text: savedText,
    mentions: savedMentions = [],
    isRequired,
    color: savedColor,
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
    const [text, setText] = useState(savedText);
    /** Those that were chosen, also when their name is not in the text any more. */
    const [mentions, setMentions] = useState(savedMentions);
    const [color, setColor] = useState(savedColor);
    const [isSaving, setIsSaving] = useState(false);
    /** What the user started from: someone else can save another text or color meanwhile. */
    const [opened] = useState({ text: savedText, color: savedColor, mentions: savedMentions });
    const isChanged = !isSaving && (savedText !== opened.text || savedColor !== opened.color);
    /** Who is told: a person can be chosen for a name that was there before. */
    const usersOf = (written: string, chosen: readonly PdfAnnotationMention[] = []) =>
        mentionsIn(written, chosen)
            .map(({ user }) => user)
            .join();
    const hasChanges =
        text !== opened.text ||
        color !== opened.color ||
        usersOf(text, mentions) !== usersOf(opened.text, opened.mentions);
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
    const isMissing = isRequired && !text.trim();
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
                await onSave({ text: text.trim(), color, mentions: mentionsIn(text, mentions) });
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
            {isStamp ? (
                <Input {...field} data-field clearable={false} onChange={setText} />
            ) : onFindPeople ? (
                <MentionTextarea
                    {...field}
                    data-field
                    rows={2}
                    onValueChange={setText}
                    mentions={mentions}
                    onMention={(mention) =>
                        setMentions((current) => [...current.filter(({ user }) => user !== mention.user), mention])
                    }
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
                {shape && (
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
