import { Button, cn, DeleteModal, errorMessage, useToast } from '@vertesia/ui/core';
import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { Check, Download, LocateFixed, Pencil, RotateCcw, Trash2, Upload } from 'lucide-react';
import { type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { useAcknowledgeOnRender } from '../../notifications/NotificationAcknowledgement.js';
import { UserInfo } from '../../user/index.js';
import { AnnotationForm } from './AnnotationForm.js';
import { actionsClass, Byline, CommentText, SHORT_DATE, useAnnotationName, useMyRef } from './AnnotationParts.js';
import { AssignButton } from './AssignButton.js';
import { FilterBar } from './FilterBar.js';
import { isFiltering, matcherOf } from './filter.js';
import { isFocusLost, useFocusAfter } from './focus.js';
import { toolOf } from './geometry.js';
import { PlayerContext } from './time.js';
import type { PdfAnnotation, PdfAnnotationReply, PdfAnnotations } from './types.js';
import { type AnnotationEditor, DEFAULT_COLORS, needsText, showsText } from './useAnnotationEditor.js';

interface AnnotationListProps {
    editor: AnnotationEditor;
    /** Shows a page, for the annotation that the user chose. */
    onShowPage: (page: number) => void;
    /** Once the PDF is read. */
    pageCount?: number;
    className?: string;
}

/** What is on the screen of an annotation, for its notifications: they are about a mention, a reply or an assignment. */
function occurrenceOf({ id, updatedAt, mentions, assignedAt, replies = [] }: PdfAnnotation) {
    if (!mentions?.length && !assignedAt && replies.length === 0) return undefined;
    const times = [updatedAt, assignedAt, ...replies.map((reply) => reply.updatedAt ?? reply.createdAt)];
    const latest = Math.max(...times.map((time) => (time ? Date.parse(time) : 0)));
    return { type: 'annotation', id, as_of: new Date(latest).toISOString() };
}

/** What became of an annotation, by whom and when. */
function StatusLine({ status, by, at }: { status: ReactNode; by?: string; at?: string }) {
    const { formatDateTime } = useLocaleFormat();
    return (
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted wrap-anywhere">
            <span>{status}</span>
            {by && <UserInfo userRef={by} showTitle size="sm" />}
            {at && <span>{formatDateTime(at, SHORT_DATE)}</span>}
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
    const canExport = onExport !== undefined && items.some(({ isDraft, redaction }) => !isDraft && !redaction);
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

/** The annotations of the document in the order of its pages or of their times, to read and change them without the pointer. */
export function AnnotationList({ editor, onShowPage, pageCount, className }: AnnotationListProps) {
    const { t } = useUITranslation();
    const nameOf = useAnnotationName();
    const me = useMyRef();
    const { annotations, draft, showsResolved, filter } = editor;
    const listRef = useRef<HTMLElement>(null);
    /** What the user is asked to confirm: an annotation, or one of its replies. */
    const [toDelete, setToDelete] = useState<{ annotation: PdfAnnotation; reply?: PdfAnnotationReply }>();
    const idToDelete = toDelete && (toDelete.reply ?? toDelete.annotation).id;
    const deletedId = useRef<string>(undefined);
    const items = editor.shown
        .filter((item) => !item.redaction)
        .sort((a, b) => a.page - b.page || (a.time?.start ?? 0) - (b.time?.start ?? 0));
    const isMatch = matcherOf(filter);
    const resolvedCount = annotations?.items.filter((item) => item.isResolved && isMatch(item)).length ?? 0;
    const isMineOnly = filter.assignee !== undefined;
    const mineCount = editor.listed.filter(({ assignee }) => assignee !== undefined && assignee === me).length;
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
                        isRequired={needsText(draft.shape)}
                        time={draft.time}
                        color={draft.color}
                        maxLength={annotations?.maxTextLength}
                        onFindPeople={annotations?.onFindPeople}
                        onUnsavedChange={editor.setIsUnsaved}
                        onSave={editor.finishDraft}
                        onCancel={() => void editor.finishDraft()}
                    />
                </div>
            )}
            <FilterBar
                filter={filter}
                onChange={editor.setFilter}
                label={t('pdf.findComment')}
                items={editor.listed.filter(({ redaction }) => !redaction)}
                count={items.length}
            />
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
                {me && (mineCount > 0 || isMineOnly) && (
                    <Button
                        variant={isMineOnly ? 'secondary' : 'outline'}
                        size="xs"
                        className="h-auto self-start text-start whitespace-normal"
                        aria-pressed={isMineOnly}
                        onClick={() => {
                            editor.setFilter({ ...filter, assignee: isMineOnly ? undefined : me });
                            // This button goes away.
                            if (mineCount === 0) listRef.current?.focus();
                        }}
                    >
                        {t('pdf.assignedToMe', { number: mineCount })}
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
            {items.length === 0 && !draft && !isFiltering(filter) && (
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
    const { id, page, shape, text, mentions, author, updatedAt, importedFrom, isOnEarlierFile, canEdit, canDelete } =
        annotation;
    const { quote, replies = [], isResolved = false, resolvedBy, resolvedAt, canReply, isDraft = false } = annotation;
    const { reopenedBy, reopenedAt, assignee, assignedBy } = annotation;
    const { onAssign, onFindPeople } = editor.annotations ?? {};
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
    // What is being written on it could not be saved once it is resolved.
    const isHeldBack = !isResolved && (isEdited || written !== undefined);
    // What everyone would see is not saved yet.
    const isPublishable = !isHeldBack && !editor.isUnsaved && !editor.isMoving;

    const name = useAnnotationName()(annotation);
    const color = annotation.color ?? (shape.type === 'other' ? undefined : DEFAULT_COLORS[shape.type]);
    const label = (action: string) => `${action}: ${name}`;
    const player = useContext(PlayerContext);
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
                            onClick={() => editor.startEdit(annotation)}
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
            <Byline author={author} time={updatedAt} importedFrom={importedFrom}>
                {annotation.isEdited && <span>{t('pdf.edited')}</span>}
            </Byline>
            {quote && (
                <blockquote
                    dir="auto"
                    className={cn(
                        'border-s-2 border-border ps-2 text-xs text-muted wrap-anywhere',
                        // The whole of it once the card is chosen, which not every card can be.
                        canShow && !isSelected && !isEdited && 'line-clamp-3',
                    )}
                >
                    {quote}
                </blockquote>
            )}
            {isEdited ? (
                // The player has another file than the one that the times of an earlier comment are of.
                <PlayerContext.Provider value={isOnEarlierFile ? undefined : player}>
                    <AnnotationForm
                        shape={shape}
                        label={showsText(shape) ? t('pdf.annotationText') : t('pdf.addComment')}
                        text={text ?? ''}
                        mentions={mentions}
                        isRequired={needsText(shape)}
                        time={annotation.time}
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
                            canShow && shape.type !== 'moment'
                                ? () => {
                                      onShowPage(page);
                                      editor.start(toolOf(shape), annotation);
                                  }
                                : undefined
                        }
                    />
                </PlayerContext.Provider>
            ) : (
                text && <CommentText text={text} mentions={mentions} />
            )}
            {assignee && (
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted wrap-anywhere">
                    <span>{t('pdf.assignedTo')}</span>
                    <UserInfo userRef={assignee} showTitle size="sm" />
                    {assignedBy && assignedBy !== assignee && (
                        <>
                            <span>{t('pdf.assignedBy')}</span>
                            <UserInfo userRef={assignedBy} showTitle size="sm" />
                        </>
                    )}
                </div>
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
                <DraftStatus
                    label={label(t('pdf.publish'))}
                    isPublishable={isPublishable}
                    onPublish={canEdit && editor.annotations?.onPublish ? () => editor.publish(annotation) : undefined}
                />
            )}
            {isResolved ? (
                <StatusLine
                    status={<span className="text-success">{t('pdf.resolved')}</span>}
                    by={resolvedBy}
                    at={resolvedAt}
                />
            ) : (
                reopenedBy && <StatusLine status={t('pdf.reopened')} by={reopenedBy} at={reopenedAt} />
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
                    {onAssign && onFindPeople && !isResolved && (
                        <AssignButton
                            label={label(t('pdf.assign'))}
                            assignee={assignee}
                            onFindPeople={onFindPeople}
                            onAssign={(user) => editor.assign(annotation, user)}
                        />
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

interface DraftStatusProps {
    /** Of the button. */
    label: string;
    isPublishable: boolean;
    /** Absent when the user cannot publish it. */
    onPublish?: () => Promise<unknown>;
}

function DraftStatus({ label, isPublishable, onPublish }: DraftStatusProps) {
    const { t } = useUITranslation();
    const [isPublishing, setIsPublishing] = useState(false);
    const isOff = isPublishing || !isPublishable;
    return (
        <div className="flex flex-wrap items-center gap-x-2">
            <span className="text-xs text-attention">{t('pdf.draft')}</span>
            {onPublish && (
                <Button
                    variant="outline"
                    size="xs"
                    aria-label={label}
                    // It keeps the focus: a button that is off would lose it.
                    aria-disabled={isOff}
                    onClick={async () => {
                        if (isOff) return;
                        setIsPublishing(true);
                        await onPublish();
                        setIsPublishing(false);
                    }}
                >
                    {t('pdf.publish')}
                </Button>
            )}
        </div>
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
    const { text, mentions, author, createdAt, importedFrom, isEdited, isDraft = false, canEdit, canDelete } = reply;
    const isWritten = editor.writtenReply?.annotationId === annotation.id && editor.writtenReply.reply?.id === reply.id;
    const editRef = useRef<HTMLButtonElement>(null);
    useFocusAfter(isWritten, editRef);
    useFocusAfter(isDraft, editRef);
    const canPublish = canEdit && !annotation.isResolved && editor.annotations?.onPublishReply;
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
            {isDraft && (
                <DraftStatus
                    label={label(t('pdf.publishReply'))}
                    // What everyone would see is not saved yet.
                    isPublishable={!isWritten && !editor.isUnsaved}
                    onPublish={canPublish ? () => editor.publishReply(annotation, reply) : undefined}
                />
            )}
        </li>
    );
}
