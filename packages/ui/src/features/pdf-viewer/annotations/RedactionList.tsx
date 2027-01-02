import {
    Button,
    cn,
    DeleteModal,
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
    errorMessage,
    Popover,
    PopoverContent,
    PopoverTrigger,
    useToast,
} from '@vertesia/ui/core';
import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import {
    ArrowRight,
    Bot,
    Check,
    ChevronDown,
    ChevronRight,
    Download,
    Ellipsis,
    Info,
    LocateFixed,
    Pencil,
    RotateCcw,
    Settings2,
    Trash2,
    X,
} from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { UserInfo } from '../../user/index.js';
import { AnnotationForm } from './AnnotationForm.js';
import { actionsClass, Byline, CommentText, SHORT_DATE, useAnnotationName } from './AnnotationParts.js';
import { FilterBar } from './FilterBar.js';
import { matcherOf, NO_FILTER } from './filter.js';
import { isFocusLost, useFocusAfter } from './focus.js';
import { toolOf } from './geometry.js';
import { RedactionSearchPanel, SearchState, usePatternNames } from './RedactionSearch.js';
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
    const [isAssistantOpen, setIsAssistantOpen] = useState(true);
    const hasAgent = redactions?.renderAssistant !== undefined;
    // From the first time that the marks are shown. Then it stays, hidden: it tells when the agent changed the marks.
    const { hasAssistant, setHasAssistant, listsRedactions } = editor;
    useEffect(() => {
        if (hasAgent && listsRedactions && !hasAssistant) setHasAssistant(true);
    }, [hasAgent, listsRedactions, hasAssistant, setHasAssistant]);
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
        // Shown once there is one, as the list has little room.
        ...(allMarks.some((mark) => statusOf(mark) === 'rejected')
            ? [{ status: 'rejected' as const, label: t('pdf.redactionsRejected', { number: countOf('rejected') }) }]
            : []),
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
    const searches = redactions?.searches;
    // Without marks, the conversation has all the room.
    const hasContent = !hasAgent || allMarks.length > 0 || searches?.latest !== undefined;
    // It is open then, and stays so when the agent adds a mark.
    if (!hasContent && !isAssistantOpen) setIsAssistantOpen(true);
    const list = (
        <div
            className={
                // Not displayed, but there: the state of a search is only read aloud where it changes.
                !hasContent && !redactions?.notice
                    ? 'sr-only'
                    : cn(
                          'flex shrink-0 flex-col gap-2 overflow-y-auto p-2 text-sm',
                          // Room for a mark, also where the conversation leaves none: then both scroll.
                          hasContent && 'min-h-40 flex-1',
                      )
            }
        >
            {redactions && hasContent && (
                <div className="flex items-center gap-1">
                    <p className={cn('min-w-0 flex-1 text-xs', allMarks.length > 0 ? 'text-attention' : 'text-muted')}>
                        {allMarks.length > 0 ? t('pdf.redactionsRemoveNothing') : t('pdf.noRedactions')}
                    </p>
                    <MoreActions redactions={redactions} />
                </div>
            )}
            {redactions?.notice && <p className="text-attention">{redactions.notice}</p>}
            {searches && !hasAgent && (searches.onStart || searches.latest) && (
                <RedactionSearchPanel editor={editor} searches={searches} onShowPage={onShowPage} />
            )}
            {searches && hasAgent && <SearchState editor={editor} search={searches.latest} onShowPage={onShowPage} />}
            {redactions?.pagesSeen && pageCount !== undefined && hasContent && (
                <PagesToOpen
                    pagesSeen={redactions.pagesSeen}
                    pageCount={pageCount}
                    currentPage={currentPage}
                    onShowPage={onShowPage}
                    listRef={listRef}
                />
            )}
            {redactions?.onDecide && <AcceptMust editor={editor} marks={foundAndShown} listRef={listRef} />}
            {redactions?.renderAssistant && (
                <AskSimilar
                    listRef={listRef}
                    editor={editor}
                    marks={allMarks}
                    onAsk={(text) => {
                        setIsAssistantOpen(true);
                        setRequest({ text });
                    }}
                />
            )}
            {hasContent && (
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
            )}
            {marks.length > 0 && (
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
        </div>
    );
    return (
        <section
            ref={listRef}
            tabIndex={-1}
            aria-label={t('pdf.redactions')}
            className={cn(
                'relative flex flex-col overflow-y-auto outline-none',
                'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                className,
            )}
        >
            {list}
            {redactions?.renderAssistant && hasAssistant && (
                <Assistant
                    render={redactions.renderAssistant}
                    view={{ page: currentPage, selected: allMarks.find(({ id }) => id === editor.selectedId), request }}
                    isAlone={!hasContent}
                    actions={!hasContent && <MoreActions redactions={redactions} />}
                    isOpen={isAssistantOpen}
                    onOpenChange={setIsAssistantOpen}
                />
            )}
        </section>
    );
}

interface AssistantProps {
    render: NonNullable<PdfRedactions['renderAssistant']>;
    view: PdfRedactionAssistantView;
    /** There is nothing else to look at yet. */
    isAlone: boolean;
    /** In the title row. */
    actions?: ReactNode;
    isOpen: boolean;
    onOpenChange: (isOpen: boolean) => void;
}

/** The conversation with an agent, under the marks that both work on. Closed, it keeps what the user is writing. */
function Assistant({ render, view, isAlone, actions, isOpen, onOpenChange }: AssistantProps) {
    const { t } = useUITranslation();
    const id = useId();
    const [titleBar, setTitleBar] = useState<HTMLElement | null>(null);
    const Chevron = isOpen ? ChevronDown : ChevronRight;
    return (
        <div
            className={cn(
                'flex flex-col',
                isAlone ? 'flex-1' : 'border-t border-border',
                !isAlone && isOpen && 'h-1/2',
                // Room for the message box: a lower panel scrolls.
                isOpen && 'min-h-72',
                'shrink-0',
            )}
        >
            <div className="flex shrink-0 items-center gap-1 p-1">
                {isAlone ? (
                    <span className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-sm font-medium">
                        <Bot className="size-4 shrink-0" />
                        {t('pdf.redactWithAgent')}
                    </span>
                ) : (
                    <Button
                        variant="ghost"
                        size="sm"
                        className="h-auto min-w-0 flex-1 justify-start text-start whitespace-normal"
                        aria-expanded={isOpen}
                        aria-controls={id}
                        onClick={() => onOpenChange(!isOpen)}
                    >
                        <Chevron />
                        <Bot />
                        {t('pdf.redactWithAgent')}
                    </Button>
                )}
                <div ref={setTitleBar} className={cn('flex shrink-0', !isOpen && 'hidden')} />
                {actions}
            </div>
            <section
                id={id}
                aria-label={t('pdf.redactWithAgent')}
                // In a narrow window, a conversation fixes its message box to the window: here, to this panel.
                className={cn('min-h-0 flex-1 overflow-hidden contain-layout', !isOpen && 'hidden')}
            >
                {render({ ...view, titleBar })}
            </section>
        </div>
    );
}

/** What is rarely needed while one works on the marks. */
function MoreActions({ redactions }: { redactions: PdfRedactions }) {
    const { t } = useUITranslation();
    const download = useLogDownload(redactions.onDownloadLog);
    const onManagePolicies = redactions.searches?.onManagePolicies;
    if (!redactions.onDownloadLog && !onManagePolicies) return null;
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="xs" className="shrink-0" aria-label={t('pdf.moreRedactionActions')}>
                    <Ellipsis />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto">
                {redactions.onDownloadLog && (
                    <DropdownMenuItem onSelect={() => void download()}>
                        <Download />
                        {t('pdf.downloadRedactionLog')}
                    </DropdownMenuItem>
                )}
                {onManagePolicies && (
                    <DropdownMenuItem onSelect={onManagePolicies}>
                        <Settings2 />
                        {t('pdf.managePolicies')}
                    </DropdownMenuItem>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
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
    const statusId = useId();
    return (
        <div className="flex items-center gap-1 text-xs">
            {/* Always the same element, so that each change is read out. */}
            <span id={statusId} role="status" className={cn(left.length === 0 && 'text-success')}>
                {left.length === 0 ? t('pdf.allPagesOpened') : t('pdf.pagesNotOpened', { number: left.length })}
            </span>
            {left.length > 0 && (
                <>
                    {/* Not a tooltip, which a finger does not open. */}
                    <Popover>
                        <PopoverTrigger asChild>
                            <Button variant="ghost" size="xs" aria-labelledby={statusId}>
                                <Info className="text-muted" />
                            </Button>
                        </PopoverTrigger>
                        <PopoverContent aria-labelledby={statusId} className="w-64 p-2 text-xs">
                            {t('pdf.pagesOpenedHelp')}
                        </PopoverContent>
                    </Popover>
                    <Button
                        variant="outline"
                        size="xs"
                        className="ms-auto"
                        title={t('pdf.nextPageNotOpened')}
                        aria-label={t('pdf.nextPageNotOpened')}
                        onClick={() => onShowPage(next)}
                    >
                        <ArrowRight className="rtl:rotate-180" />
                    </Button>
                </>
            )}
        </div>
    );
}

/** Downloads the log of the marks, once at a time. */
function useLogDownload(onDownload?: () => Promise<unknown>) {
    const { t } = useUITranslation();
    const toast = useToast();
    const isBusy = useRef(false);
    return async () => {
        if (isBusy.current || !onDownload) return;
        isBusy.current = true;
        try {
            await onDownload();
        } catch (error: unknown) {
            toast({ title: t('pdf.redactionLogNotDownloaded'), description: errorMessage(error), status: 'error' });
        }
        isBusy.current = false;
    };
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
    const canShow = !isOnEarlierFile && shape.type !== 'other' && shape.type !== 'moment';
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
