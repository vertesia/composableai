import { Button, cn, DeleteModal, errorMessage, useToast } from '@vertesia/ui/core';
import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import {
    Bot,
    Check,
    ChevronDown,
    ChevronRight,
    Download,
    LocateFixed,
    Pencil,
    RotateCcw,
    Trash2,
    X,
} from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { UserInfo } from '../../user/index.js';
import { AnnotationForm, ReasonField } from './AnnotationForm.js';
import { actionsClass, Byline, CommentText, SHORT_DATE, useAnnotationName } from './AnnotationParts.js';
import { FilterBar } from './FilterBar.js';
import { isFiltering, matcherOf, NO_FILTER } from './filter.js';
import { isFocusLost, useFocusAfter } from './focus.js';
import { toolOf } from './geometry.js';
import { RedactionSearchPanel, usePatternNames } from './RedactionSearch.js';
import type { PdfAnnotation, PdfRedactionAssistantView, PdfRedactionStatus, PdfRedactions } from './types.js';
import type { AnnotationEditor } from './useAnnotationEditor.js';

interface RedactionListProps {
    editor: AnnotationEditor;
    onShowPage: (page: number) => void;
    currentPage: number;
    /** Once the PDF is read. */
    pageCount?: number;
    className?: string;
}

const statusOf = ({ redaction }: PdfAnnotation): PdfRedactionStatus => redaction?.status ?? 'proposed';

/** What found a mark, to put those of the same person, search word or pattern together. */
const foundKeyOf = ({ redaction }: PdfAnnotation) => {
    const { term, pattern, group } = redaction?.foundBy ?? {};
    if (group !== undefined) return `group:${group}`;
    return term !== undefined ? `term:${term}` : pattern && `pattern:${pattern}`;
};

/** What someone wants removed from the document, in the order of its pages, to decide on each. */
export function RedactionList({ editor, onShowPage, currentPage, pageCount, className }: RedactionListProps) {
    const { t } = useUITranslation();
    const { redactions } = editor.annotations ?? {};
    const listRef = useRef<HTMLElement>(null);
    const [filter, setFilter] = useState<PdfRedactionStatus>();
    const [search, setSearch] = useState(NO_FILTER);
    const [toDelete, setToDelete] = useState<PdfAnnotation>();
    const [isAssistantOpen, setIsAssistantOpen] = useState(false);
    const openAssistant = (isOpen: boolean) => {
        setIsAssistantOpen(isOpen);
        if (isOpen) editor.setHasAssistant(true);
    };
    const [request, setRequest] = useState<PdfRedactionAssistantView['request']>();
    const deletedId = useRef<string>(undefined);
    const allMarks = editor.shown.filter(({ redaction }) => redaction !== undefined).sort((a, b) => a.page - b.page);
    const isMatch = matcherOf(search);
    const found = allMarks.filter(isMatch);
    // The one that is chosen on its page, where all of them are, and those that the user added or changed.
    const isInUse = ({ id }: PdfAnnotation) =>
        id === editor.selectedId || id === editor.editedId || editor.isMarkKept(id);
    const marks = allMarks.filter((mark) => isMatch(mark) || isInUse(mark));
    const countOf = (status: PdfRedactionStatus) => marks.filter((mark) => statusOf(mark) === status).length;
    // The last one of a status can be decided, or deleted.
    if (filter && !allMarks.some((mark) => statusOf(mark) === filter)) setFilter(undefined);
    const isShown = (mark: PdfAnnotation) => !filter || statusOf(mark) === filter || mark.id === editor.editedId;
    const shown = marks.filter(isShown);
    const foundAndShown = found.filter(isShown);
    const filters: { status?: PdfRedactionStatus; label: string }[] = [
        { label: t('pdf.allRedactions', { number: marks.length }) },
        { status: 'proposed', label: t('pdf.redactionsToDecide', { number: countOf('proposed') }) },
        { status: 'accepted', label: t('pdf.redactionsAccepted', { number: countOf('accepted') }) },
        { status: 'rejected', label: t('pdf.redactionsRejected', { number: countOf('rejected') }) },
        // Only an agent withdraws.
        ...(allMarks.some((mark) => statusOf(mark) === 'withdrawn')
            ? [
                  {
                      status: 'withdrawn' as const,
                      label: t('pdf.redactionsWithdrawn', { number: countOf('withdrawn') }),
                  },
              ]
            : []),
    ];

    // The button that opened the dialog is gone with its mark.
    const idToDelete = toDelete?.id;
    useEffect(() => {
        if (!idToDelete) return;
        return () => {
            if (deletedId.current === idToDelete) listRef.current?.focus();
        };
    }, [idToDelete]);
    // So is the one that decided it, when the filter leaves it out.
    const shownIds = shown.map(({ id }) => id).join();
    const previousIds = useRef(shownIds);
    useEffect(() => {
        if (previousIds.current === shownIds) return;
        previousIds.current = shownIds;
        if (isFocusLost() && !editor.isWriting && !editor.tool) listRef.current?.focus();
    }, [shownIds, editor.isWriting, editor.tool]);

    const renderItem = (mark: PdfAnnotation) => (
        <RedactionItem
            key={mark.id}
            editor={editor}
            mark={mark}
            onShowPage={onShowPage}
            onDelete={() => setToDelete(mark)}
            onLeave={() => listRef.current?.focus()}
        />
    );
    const current = shown.filter(({ isOnEarlierFile }) => !isOnEarlierFile);
    const earlier = shown.filter(({ isOnEarlierFile }) => isOnEarlierFile);
    // Each one that was found more than once is one group, where its first mark is. The status that is shown does not
    // take a mark out of its group.
    const groups = Map.groupBy(
        marks.filter(({ isOnEarlierFile }) => !isOnEarlierFile),
        foundKeyOf,
    );
    const placeOf = (mark: PdfAnnotation) => {
        const key = foundKeyOf(mark);
        return key && (groups.get(key)?.length ?? 0) > 1 ? key : mark.id;
    };
    // The one that is being written on stays where it is, in a group or not: its form would be lost on the way.
    const [edited, setEdited] = useState<{ id: string; place: string }>();
    if (edited?.id !== editor.editedId) {
        const mark = marks.find(({ id }) => id === editor.editedId);
        if (mark || edited) setEdited(mark && { id: mark.id, place: placeOf(mark) });
    }
    const entries = [...Map.groupBy(current, (mark) => (mark.id === edited?.id ? edited.place : placeOf(mark)))];
    const list = (
        <section
            ref={listRef}
            tabIndex={-1}
            aria-label={t('pdf.redactions')}
            className={cn(
                'flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 text-sm outline-none',
                'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
            )}
        >
            <p className="rounded-md bg-attention p-2 text-attention">{t('pdf.redactionsRemoveNothing')}</p>
            {redactions?.notice && <p className="text-attention">{redactions.notice}</p>}
            {redactions?.canAdd && (
                <>
                    <ReasonField
                        label={t('pdf.newRedactionReason')}
                        value={editor.newReason}
                        onChange={editor.setNewReason}
                        maxLength={redactions.maxReasonLength}
                        choices={redactions.reasons}
                    />
                    <Button
                        variant="outline"
                        size="xs"
                        className="h-auto self-start text-start whitespace-normal"
                        aria-disabled={!editor.canMarkPage(currentPage)}
                        // A double click is one mark, and so is a key that is held down.
                        onKeyDown={(event) => event.repeat && event.preventDefault()}
                        onClick={({ detail }) => detail <= 1 && editor.markPage(currentPage)}
                    >
                        {t('pdf.redactPage', { pageNumber: currentPage })}
                    </Button>
                </>
            )}
            {redactions?.searches && (redactions.searches.onStart || redactions.searches.latest) && (
                <RedactionSearchPanel editor={editor} searches={redactions.searches} onShowPage={onShowPage} />
            )}
            {redactions?.pagesSeen && pageCount !== undefined && (
                <PagesToOpen
                    pagesSeen={redactions.pagesSeen}
                    pageCount={pageCount}
                    currentPage={currentPage}
                    onShowPage={onShowPage}
                    listRef={listRef}
                />
            )}
            {redactions?.onDownloadLog && <LogButton onDownload={redactions.onDownloadLog} />}
            {redactions?.onDecide && <AcceptMust editor={editor} marks={foundAndShown} listRef={listRef} />}
            {redactions?.renderAssistant && (
                <AskSimilar
                    listRef={listRef}
                    editor={editor}
                    marks={allMarks}
                    onAsk={(text) => {
                        openAssistant(true);
                        setRequest({ text });
                    }}
                />
            )}
            <FilterBar
                filter={search}
                onChange={(next) => {
                    setSearch(next);
                    editor.forgetKeptMarks();
                }}
                label={t('pdf.findRedaction')}
                items={allMarks}
                count={foundAndShown.length}
            />
            {marks.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                    {filters.map(({ status, label }) => (
                        <Button
                            key={status ?? 'all'}
                            variant={filter === status ? 'secondary' : 'outline'}
                            size="xs"
                            className="h-auto text-start whitespace-normal"
                            aria-pressed={filter === status}
                            aria-disabled={status !== undefined && countOf(status) === 0}
                            onClick={() => (!status || countOf(status) > 0) && setFilter(status)}
                        >
                            {label}
                        </Button>
                    ))}
                </div>
            ) : (
                !isFiltering(search) && <p className="text-muted">{t('pdf.noRedactions')}</p>
            )}
            {entries.length > 0 && (
                <ul className="flex flex-col gap-2">
                    {entries.map(([key, group]) =>
                        key === group[0].id ? (
                            renderItem(group[0])
                        ) : (
                            <RedactionGroup key={key} editor={editor} marks={group}>
                                {group.map(renderItem)}
                            </RedactionGroup>
                        ),
                    )}
                </ul>
            )}
            {earlier.length > 0 && (
                <>
                    <h3 className="font-medium">{t('pdf.onEarlierFile')}</h3>
                    <p className="text-xs text-muted">{t('pdf.onEarlierFileHelp')}</p>
                    <ul className="flex flex-col gap-2">{earlier.map(renderItem)}</ul>
                </>
            )}
            <DeleteModal
                idToDelete={idToDelete}
                title={t('pdf.deleteRedaction')}
                content={t('pdf.deleteRedactionConfirm')}
                // The dialog of another one may have been opened before this one was deleted. It only closes.
                setIdToDelete={() => setToDelete((current) => (current === toDelete ? undefined : current))}
                deleteApi={async (id) => {
                    if (!toDelete) return;
                    await editor.remove(toDelete);
                    deletedId.current = id;
                }}
            />
        </section>
    );
    return (
        <div className={cn('flex flex-col', className)}>
            {redactions?.renderAssistant && (
                <Assistant
                    render={redactions.renderAssistant}
                    view={{ page: currentPage, selected: allMarks.find(({ id }) => id === editor.selectedId), request }}
                    isOpen={isAssistantOpen}
                    wasOpen={editor.hasAssistant}
                    onOpenChange={openAssistant}
                />
            )}
            {list}
        </div>
    );
}

interface AssistantProps {
    render: NonNullable<PdfRedactions['renderAssistant']>;
    view: PdfRedactionAssistantView;
    isOpen: boolean;
    wasOpen: boolean;
    onOpenChange: (isOpen: boolean) => void;
}

/**
 * The conversation with an agent, above the marks that both work on. Once it was open it stays, hidden: it tells when the
 * agent changed the marks, and keeps what the user is writing.
 */
function Assistant({ render, view, isOpen, wasOpen, onOpenChange }: AssistantProps) {
    const { t } = useUITranslation();
    const id = useId();
    const Chevron = isOpen ? ChevronDown : ChevronRight;
    return (
        <div className={cn('flex shrink-0 flex-col border-b border-border', isOpen && 'h-1/2 min-h-72')}>
            <Button
                variant="ghost"
                size="sm"
                className="m-1 h-auto shrink-0 justify-start text-start whitespace-normal"
                aria-expanded={isOpen}
                aria-controls={wasOpen ? id : undefined}
                onClick={() => onOpenChange(!isOpen)}
            >
                <Chevron />
                <Bot />
                {t('pdf.redactWithAgent')}
            </Button>
            {wasOpen && (
                <section
                    id={id}
                    aria-label={t('pdf.redactWithAgent')}
                    className={cn('min-h-0 flex-1 overflow-hidden', !isOpen && 'hidden')}
                >
                    {render(view)}
                </section>
            )}
        </div>
    );
}

/** How many names a request has: the agent sees all that the user rejected. */
const NAMES_ASKED = 5;

interface AskSimilarProps {
    editor: AnnotationEditor;
    marks: PdfAnnotation[];
    onAsk: (text: string) => void;
    /** Gets the focus once the button is gone. */
    listRef: RefObject<HTMLElement | null>;
}

/** Once the user rejected what a search found, offers to let the agent look for the rest of that kind. */
function AskSimilar({ editor, marks, onAsk, listRef }: AskSimilarProps) {
    const { t } = useUITranslation();
    const nameOf = useFoundName();
    const rejected = marks.filter(
        (mark) => editor.rejectedIds.includes(mark.id) && statusOf(mark) === 'rejected' && mark.redaction?.foundBy,
    );
    const isAnyLeft = marks.some((mark) => statusOf(mark) === 'proposed' && mark.redaction?.foundBy);
    if (rejected.length === 0 || !isAnyLeft) return null;
    const names = new Set(
        rejected.map((mark) => {
            const name = nameOf(mark) ?? mark.reason;
            const page = t('pdf.pageNumber', { pageNumber: mark.page });
            return name ? `“${name}”` : page;
        }),
    );
    return (
        <Button
            variant="outline"
            size="xs"
            className="h-auto self-start text-start whitespace-normal"
            onClick={() => {
                onAsk(t('pdf.similarRequest', { names: [...names].slice(0, NAMES_ASKED).join(', ') }));
                editor.forgetRejected();
                listRef.current?.focus();
            }}
        >
            <Bot />
            {t('pdf.withdrawSimilar')}
        </Button>
    );
}

interface PagesToOpenProps {
    pagesSeen: number[];
    pageCount: number;
    currentPage: number;
    onShowPage: (page: number) => void;
    /** Gets the focus once the button is gone. */
    listRef: RefObject<HTMLElement | null>;
}

/** The pages that the user still has to look at: one without any mark can have what nobody and nothing found. */
function PagesToOpen({ pagesSeen, pageCount, currentPage, onShowPage, listRef }: PagesToOpenProps) {
    const { t } = useUITranslation();
    const seen = new Set(pagesSeen);
    const left = Array.from({ length: pageCount }, (_, index) => index + 1).filter((page) => !seen.has(page));
    useFocusAfter(left.length > 0, listRef);
    const next = left.find((page) => page > currentPage) ?? left[0];
    return (
        <div className="flex flex-col gap-1 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {/* Always the same element, so that each change is read out. */}
                <span role="status" className={cn(left.length === 0 && 'text-success')}>
                    {left.length === 0 ? t('pdf.allPagesOpened') : t('pdf.pagesNotOpened', { number: left.length })}
                </span>
                {left.length > 0 && (
                    <Button variant="outline" size="xs" onClick={() => onShowPage(next)}>
                        {t('pdf.nextPageNotOpened')}
                    </Button>
                )}
            </div>
            {left.length > 0 && <p className="text-muted">{t('pdf.pagesOpenedHelp')}</p>}
        </div>
    );
}

function LogButton({ onDownload }: { onDownload: () => Promise<unknown> }) {
    const { t } = useUITranslation();
    const toast = useToast();
    const [isBusy, setIsBusy] = useState(false);
    const download = async () => {
        if (isBusy) return;
        setIsBusy(true);
        try {
            await onDownload();
        } catch (error: unknown) {
            toast({ title: t('pdf.redactionLogNotDownloaded'), description: errorMessage(error), status: 'error' });
        }
        setIsBusy(false);
    };
    return (
        <Button
            variant="ghost"
            size="xs"
            className="h-auto self-start text-start whitespace-normal"
            aria-disabled={isBusy}
            onClick={download}
        >
            <Download />
            {t('pdf.downloadRedactionLog')}
        </Button>
    );
}

interface AcceptMustProps {
    editor: AnnotationEditor;
    marks: PdfAnnotation[];
    /** Gets the focus once the button is gone. */
    listRef: RefObject<HTMLElement | null>;
}

/** Accepts at once what a rule says always goes. What someone has to weigh is decided one group at a time. */
function AcceptMust({ editor, marks, listRef }: AcceptMustProps) {
    const { t } = useUITranslation();
    const [isDeciding, setIsDeciding] = useState(false);
    useFocusAfter(isDeciding, listRef);
    const toAccept = marks.filter(
        (mark) =>
            statusOf(mark) === 'proposed' && mark.redaction?.foundBy?.level === 'must' && mark.redaction.canDecide,
    );
    if (toAccept.length === 0) return null;
    const isHeldBack = isDeciding || editor.isMoving || toAccept.some(({ id }) => id === editor.editedId);
    return (
        <Button
            variant="outline"
            size="xs"
            className="h-auto self-start text-start whitespace-normal"
            aria-disabled={isHeldBack}
            onClick={async () => {
                if (isHeldBack) return;
                setIsDeciding(true);
                await editor.decide(toAccept, 'accepted');
                setIsDeciding(false);
            }}
        >
            <Check />
            {t('pdf.acceptMust', { number: toAccept.length })}
        </Button>
    );
}

/** What found a mark, in the language of the user. */
export function useFoundName() {
    const patterns = usePatternNames();
    return ({ redaction }: PdfAnnotation) => {
        const { term, pattern } = redaction?.foundBy ?? {};
        return term ?? (pattern && patterns[pattern]);
    };
}

/** What was decided about a mark. */
export function RedactionStatus({ status }: { status: PdfRedactionStatus }) {
    const { t } = useUITranslation();
    const { text, className } = {
        proposed: { text: t('pdf.toDecide'), className: 'text-attention' },
        accepted: { text: t('pdf.accepted'), className: 'text-success' },
        rejected: { text: t('pdf.rejected'), className: 'text-muted' },
        withdrawn: { text: t('pdf.withdrawn'), className: 'text-muted' },
    }[status];
    return <span className={className}>{text}</span>;
}

/** Says that someone has to weigh it, for a mark of a model. */
function JudgementNote({ marks, className }: { marks: PdfAnnotation[]; className?: string }) {
    const { t } = useUITranslation();
    if (!marks.some(({ redaction }) => redaction?.foundBy?.level === 'judgement')) return null;
    return <span className={cn('text-xs text-attention', className)}>{t('pdf.judgementCall')}</span>;
}

interface RedactionGroupProps {
    editor: AnnotationEditor;
    /** Those that are shown. Never empty. */
    marks: PdfAnnotation[];
    children: ReactNode;
}

/** The marks of one person, search word or pattern, to decide on together. */
function RedactionGroup({ editor, marks, children }: RedactionGroupProps) {
    const { t } = useUITranslation();
    const [isOpen, setIsOpen] = useState(false);
    const [isDeciding, setIsDeciding] = useState(false);
    const openRef = useRef<HTMLButtonElement>(null);
    const listId = useId();
    const nameOf = useFoundName();
    // A person can have several: the longest one tells the most.
    const name =
        marks.map((mark) => nameOf(mark) ?? '').reduce((a, b) => (b.length > a.length ? b : a)) ||
        marks[0].reason ||
        t('pdf.foundByAi');
    // Chosen on its page, or being written on.
    const isNeeded = marks.some(({ id }) => id === editor.selectedId || id === editor.editedId);
    // biome-ignore lint/correctness/useExhaustiveDependencies: the selected one can be revealed again
    useEffect(() => {
        if (isNeeded) setIsOpen(true);
    }, [isNeeded, editor.revealCount]);
    // The buttons that decided are gone.
    useFocusAfter(isDeciding, openRef);
    const toDecide = marks.filter((mark) => statusOf(mark) === 'proposed' && mark.redaction?.canDecide);
    const isEdited = marks.some(({ id }) => id === editor.editedId);
    const isHeldBack = isDeciding || editor.isMoving || isEdited;
    const decisions = [
        { status: 'accepted' as const, text: t('pdf.acceptAll', { number: toDecide.length }), Icon: Check },
        { status: 'rejected' as const, text: t('pdf.rejectAll', { number: toDecide.length }), Icon: X },
    ];
    const Chevron = isOpen ? ChevronDown : ChevronRight;
    return (
        <li className="flex flex-col gap-1 rounded-md bg-muted p-1">
            <Button
                ref={openRef}
                variant="unstyled"
                size="none"
                className="min-h-6 justify-start gap-1 text-start font-medium whitespace-normal"
                aria-expanded={isOpen}
                aria-controls={isOpen ? listId : undefined}
                // What is being written in it would be lost.
                aria-disabled={isOpen && isEdited}
                onClick={() => setIsOpen(!isOpen || isEdited)}
            >
                <Chevron className="size-4 shrink-0" />
                <span className="min-w-0 wrap-anywhere">
                    <bdi>{name}</bdi> ({marks.length})
                </span>
            </Button>
            <JudgementNote marks={marks} className="ps-5" />
            {toDecide.length > 0 && editor.annotations?.redactions?.onDecide && (
                <div className="flex flex-wrap gap-1">
                    {decisions.map(({ status, text, Icon }) => (
                        <Button
                            key={status}
                            variant="ghost"
                            size="xs"
                            aria-label={`${text}: ${name}`}
                            aria-disabled={isHeldBack}
                            onClick={async () => {
                                if (isHeldBack) return;
                                setIsDeciding(true);
                                await editor.decide(toDecide, status);
                                setIsDeciding(false);
                            }}
                        >
                            <Icon />
                            {text}
                        </Button>
                    ))}
                </div>
            )}
            {isOpen && (
                <ul id={listId} className="flex flex-col gap-2 bg-background">
                    {children}
                </ul>
            )}
        </li>
    );
}

interface RedactionItemProps {
    editor: AnnotationEditor;
    mark: PdfAnnotation;
    onShowPage: (page: number) => void;
    onDelete: () => void;
    /** It had the focus, and is not shown any more once it is decided. */
    onLeave: () => void;
}

function RedactionItem({ editor, mark, onShowPage, onDelete, onLeave }: RedactionItemProps) {
    const { t } = useUITranslation();
    const { formatDateTime } = useLocaleFormat();
    const { id, page, shape, text, reason, author, updatedAt, isOnEarlierFile, canEdit, canDelete, redaction } = mark;
    const status = statusOf(mark);
    const isSelected = editor.selectedId === id;
    const isEdited = editor.editedId === id;
    const itemRef = useRef<HTMLLIElement>(null);
    const editRef = useRef<HTMLButtonElement>(null);
    const placeRef = useRef<HTMLButtonElement>(null);
    const decideRef = useRef<HTMLButtonElement>(null);
    const [isDeciding, setIsDeciding] = useState(false);
    const leave = useRef(onLeave);
    useEffect(() => {
        leave.current = onLeave;
    });
    // The button that decided it may be gone, or all of the item with a filter.
    useEffect(() => {
        if (!isDeciding) return;
        return () => {
            if (!isFocusLost()) return;
            if (decideRef.current) decideRef.current.focus();
            else leave.current();
        };
    }, [isDeciding]);
    // Chosen on its page: the item may be out of view in the list.
    // biome-ignore lint/correctness/useExhaustiveDependencies: the selected one can be revealed again
    useEffect(() => {
        if (isSelected) itemRef.current?.scrollIntoView({ block: 'nearest' });
    }, [isSelected, editor.revealCount]);
    useFocusAfter(isEdited, editRef);
    // Someone else deleted it, and its form was all that was left of it.
    useEffect(() => {
        if (!isEdited) return;
        return () => {
            if (!itemRef.current && isFocusLost()) leave.current();
        };
    }, [isEdited]);
    // The surface on the page had the focus.
    const isMoved = editor.moving?.id === id;
    useEffect(() => {
        if (!isMoved) return;
        return () => {
            if (isFocusLost()) (placeRef.current ?? editRef.current)?.focus();
        };
    }, [isMoved]);

    const name = useAnnotationName()(mark);
    const foundName = useFoundName()(mark);
    const label = (action: string) => `${action}: ${name}`;
    const canShow = !isOnEarlierFile && shape.type !== 'other';
    const goTo = () => {
        editor.reveal(mark);
        onShowPage(page);
    };
    // What is being written on it could not be saved once it is decided.
    const isHeldBack = isDeciding || isEdited || editor.isMoving;
    const isWithdrawn = status === 'withdrawn';
    const undo = isWithdrawn ? t('pdf.proposeAgain') : t('pdf.takeBack');
    const decisions: { status: Exclude<PdfRedactionStatus, 'withdrawn'>; text: string; Icon: typeof Check }[] =
        status === 'proposed'
            ? [
                  { status: 'accepted', text: t('pdf.accept'), Icon: Check },
                  { status: 'rejected', text: t('pdf.reject'), Icon: X },
              ]
            : [{ status: 'proposed', text: undo, Icon: RotateCcw }];
    return (
        <li
            ref={itemRef}
            className={cn(
                'group/item flex flex-col gap-1 rounded-md border p-2',
                isSelected ? 'border-info' : 'border-border',
            )}
        >
            <div className="flex items-center gap-1">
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
                            title={t('pdf.goToRedaction')}
                            aria-label={label(t('pdf.goToRedaction'))}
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
                            title={t('pdf.editRedaction')}
                            aria-label={label(t('pdf.editRedaction'))}
                            // One text at a time: another one that is being written would be lost.
                            isDisabled={editor.isUnsaved && !isEdited}
                            onClick={() => editor.startEdit(mark)}
                        >
                            <Pencil />
                        </Button>
                    )}
                    {canDelete && (
                        <Button
                            variant="ghost"
                            size="xs"
                            title={t('pdf.deleteRedaction')}
                            aria-label={label(t('pdf.deleteRedaction'))}
                            onClick={onDelete}
                        >
                            <Trash2 className="text-muted" />
                        </Button>
                    )}
                </div>
            </div>
            <Byline author={author} time={updatedAt} />
            {redaction?.foundBy && (
                <p className="flex flex-wrap gap-x-2 text-xs text-muted wrap-anywhere">
                    {redaction.foundBy.level && <span>{t('pdf.foundByAi')}</span>}
                    {foundName && <span>{t('pdf.foundBy', { name: foundName })}</span>}
                    <JudgementNote marks={[mark]} />
                </p>
            )}
            {isEdited ? (
                <AnnotationForm
                    shape={shape}
                    label={t('pdf.justification')}
                    text={text ?? ''}
                    isRequired={false}
                    reason={{
                        text: reason ?? '',
                        maxLength: editor.annotations?.redactions?.maxReasonLength,
                        choices: editor.annotations?.redactions?.reasons,
                    }}
                    maxLength={editor.annotations?.redactions?.maxTextLength}
                    onUnsavedChange={editor.setIsUnsaved}
                    onSave={async ({ text, reason }) => {
                        if (await editor.change(mark, { text, reason })) editor.endEdit(id);
                    }}
                    onCancel={() => editor.endEdit(id)}
                    placeLabel={label(t('pdf.changePlace'))}
                    placeRef={placeRef}
                    onChangePlace={
                        canShow
                            ? () => {
                                  onShowPage(page);
                                  editor.start(toolOf(shape), mark);
                              }
                            : undefined
                    }
                />
            ) : (
                <>
                    {reason && (
                        <p dir="auto" className="font-medium wrap-break-word">
                            {reason}
                        </p>
                    )}
                    {text && <CommentText text={text} />}
                </>
            )}
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted wrap-anywhere">
                <RedactionStatus status={status} />
                {redaction?.decidedBy && <UserInfo userRef={redaction.decidedBy} showTitle size="sm" />}
                {redaction?.decidedAt && <span>{formatDateTime(redaction.decidedAt, SHORT_DATE)}</span>}
            </div>
            {isWithdrawn && redaction?.withdrawnBecause && (
                <p dir="auto" className="text-xs text-muted wrap-anywhere">
                    {redaction.withdrawnBecause}
                </p>
            )}
            {(isWithdrawn ? redaction?.canRestore : redaction?.canDecide) &&
                editor.annotations?.redactions?.onDecide && (
                    <div className="-ms-1.5 flex flex-wrap gap-1">
                        {decisions.map(({ status: next, text, Icon }, index) => (
                            <Button
                                // The first one stays the same button, and keeps the focus.
                                key={index}
                                ref={index === 0 ? decideRef : undefined}
                                variant="ghost"
                                size="xs"
                                aria-label={label(text)}
                                aria-disabled={isHeldBack}
                                onClick={async () => {
                                    if (isHeldBack) return;
                                    setIsDeciding(true);
                                    await editor.decide([mark], next);
                                    setIsDeciding(false);
                                }}
                            >
                                <Icon />
                                {text}
                            </Button>
                        ))}
                    </div>
                )}
        </li>
    );
}
