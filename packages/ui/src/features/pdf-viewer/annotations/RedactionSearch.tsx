import { Button, Checkbox, FormItem, SelectBox, Textarea } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { ChevronDown, ChevronRight, Square } from 'lucide-react';
import { type RefObject, useId, useLayoutEffect, useRef, useState } from 'react';
import { ReasonField } from './AnnotationForm.js';
import { useFocusAfter } from './focus.js';
import type { PdfRedactionPattern, PdfRedactionPolicy, PdfRedactionSearch, PdfRedactionSearches } from './types.js';
import type { AnnotationEditor } from './useAnnotationEditor.js';

/** What each pattern finds, in the language of the user. */
export function usePatternNames(): Record<PdfRedactionPattern, string> {
    const { t } = useUITranslation();
    return {
        email: t('pdf.patternEmail'),
        phone: t('pdf.patternPhone'),
        iban: t('pdf.patternIban'),
        card: t('pdf.patternCard'),
        us_ssn: t('pdf.patternUsSsn'),
    };
}

const termsOf = (text: string) => [...new Set(text.split('\n').flatMap((line) => line.trim() || []))];

interface RedactionSearchPanelProps {
    editor: AnnotationEditor;
    searches: PdfRedactionSearches;
    onShowPage: (page: number) => void;
}

/** Looks for words and patterns in the document without an agent, and says how the latest search went. */
export function RedactionSearchPanel({ editor, searches, onShowPage }: RedactionSearchPanelProps) {
    const { t } = useUITranslation();
    const { latest, onStart } = searches;
    const [isOpen, setIsOpen] = useState(false);
    const openRef = useRef<HTMLButtonElement>(null);
    const formId = useId();
    useFocusAfter(isOpen, openRef);
    const isRunning = latest?.status === 'running';
    const Chevron = isOpen ? ChevronDown : ChevronRight;
    return (
        <div className="flex flex-col gap-2 rounded-md border border-border p-2">
            {onStart && (
                <Button
                    ref={openRef}
                    variant="ghost"
                    size="xs"
                    className="h-auto justify-start text-start whitespace-normal"
                    aria-expanded={isOpen}
                    aria-controls={isOpen ? formId : undefined}
                    onClick={() => setIsOpen(!isOpen)}
                >
                    <Chevron />
                    {t('pdf.findRedactions')}
                </Button>
            )}
            {onStart && isOpen && (
                <SearchForm
                    id={formId}
                    editor={editor}
                    searches={searches}
                    isRunning={isRunning}
                    onClose={() => setIsOpen(false)}
                />
            )}
            <SearchState editor={editor} search={latest} onShowPage={onShowPage} />
        </div>
    );
}

interface SearchFormProps {
    id: string;
    editor: AnnotationEditor;
    searches: PdfRedactionSearches;
    /** One search at a time. */
    isRunning: boolean;
    onClose: () => void;
}

function SearchForm({ id, editor, searches, isRunning, onClose }: SearchFormProps) {
    const { t } = useUITranslation();
    const names = usePatternNames();
    const [text, setText] = useState('');
    const [patterns, setPatterns] = useState<PdfRedactionPattern[]>([]);
    const [instructionText, setInstructionText] = useState('');
    const [policy, setPolicy] = useState<PdfRedactionPolicy>();
    const [isStarting, setIsStarting] = useState(false);
    const { policies } = searches;
    const { maxReasonLength, reasons } = editor.annotations?.redactions ?? {};
    // Without it, or with what it says now, the search would not be the one that the user chose.
    const isPolicyGone = policy !== undefined && !policies?.some(({ id }) => id === policy.id);
    const terms = termsOf(text);
    const { maxTerms = Number.POSITIVE_INFINITY, maxTermLength = Number.POSITIVE_INFINITY } = searches;
    const { maxInstructionLength } = searches;
    const instruction = maxInstructionLength === undefined ? '' : instructionText.trim();
    const isNothing = !policy && terms.length + patterns.length + instruction.length === 0;
    const isTooMuch = terms.length > maxTerms || terms.some(({ length }) => length > maxTermLength);
    const isHeldBack = isRunning || isStarting || isTooMuch || isNothing || isPolicyGone;
    return (
        <form
            id={id}
            data-handles-escape
            className="flex flex-col gap-2"
            onKeyDown={(event) => {
                // The list of the policies closes alone.
                if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented) return;
                event.preventDefault();
                onClose();
            }}
            onSubmit={async (event) => {
                event.preventDefault();
                if (isHeldBack) return;
                setIsStarting(true);
                const isStarted = await editor.startSearch({
                    terms,
                    patterns,
                    instruction: instruction || undefined,
                    ...(policy ? { policy: policy.id } : {}),
                });
                setIsStarting(false);
                if (isStarted) onClose();
            }}
        >
            {(policy || (policies && policies.length > 0)) && (
                <FormItem label={t('pdf.searchPolicy')} error={isPolicyGone ? t('pdf.policyGone') : undefined}>
                    <SelectBox<PdfRedactionPolicy | undefined>
                        options={policies ?? []}
                        value={policy}
                        by={(a, z) => a?.id === z?.id}
                        optionLabel={(option) => option && <bdi>{option.name}</bdi>}
                        filterBy={(option) => option?.name ?? ''}
                        placeholder={t('pdf.noPolicy')}
                        isClearable
                        disabled={isStarting}
                        onChange={setPolicy}
                    />
                </FormItem>
            )}
            <ReasonField
                label={t('pdf.newRedactionReason')}
                value={editor.newReason}
                onChange={editor.setNewReason}
                maxLength={maxReasonLength}
                choices={reasons}
                readOnly={isStarting}
            />
            <FormItem
                label={t('pdf.searchTerms')}
                error={isTooMuch ? t('pdf.searchLimit', { number: maxTerms, length: maxTermLength }) : undefined}
            >
                <Textarea
                    dir="auto"
                    rows={3}
                    value={text}
                    readOnly={isStarting}
                    onChange={(event) => setText(event.target.value)}
                />
            </FormItem>
            <fieldset className="flex flex-col gap-1" disabled={isStarting}>
                <legend className="text-xs text-muted">{t('pdf.searchPatterns')}</legend>
                {searches.patterns.map((pattern) => (
                    <FormItem key={pattern} label={names[pattern]} direction="row-reverse" className="max-w-fit">
                        <Checkbox
                            checked={patterns.includes(pattern)}
                            onCheckedChange={(isChecked) =>
                                setPatterns((current) => [
                                    ...current.filter((other) => other !== pattern),
                                    ...(isChecked === true ? [pattern] : []),
                                ])
                            }
                        />
                    </FormItem>
                ))}
            </fieldset>
            {maxInstructionLength !== undefined && (
                <FormItem label={t('pdf.searchInstruction')} helpText={t('pdf.searchInstructionHelp')}>
                    <Textarea
                        dir="auto"
                        rows={3}
                        maxLength={maxInstructionLength}
                        value={instructionText}
                        readOnly={isStarting}
                        onChange={(event) => setInstructionText(event.target.value)}
                    />
                </FormItem>
            )}
            <Button type="submit" size="xs" className="self-end" aria-disabled={isHeldBack}>
                {t('pdf.startSearch')}
            </Button>
        </form>
    );
}

export interface SearchStateProps {
    editor: AnnotationEditor;
    search?: PdfRedactionSearch;
    onShowPage: (page: number) => void;
}

/** How a search went, which an agent or the user started. */
export function SearchState({ editor, search, onShowPage }: SearchStateProps) {
    const { t } = useUITranslation();
    const statusRef = useRef<HTMLParagraphElement>(null);
    const failures = {
        too_many: t('pdf.searchTooMany'),
        file_changed: t('pdf.searchFileChanged'),
        unreadable: t('pdf.searchUnreadable'),
        model: t('pdf.searchNoModel'),
        error: t('pdf.searchFailed'),
    };
    const isIncomplete = search?.status === 'done' && search.pagesToCheck.some(({ why }) => why === 'not_judged');
    const states = {
        running: search?.pagesRechecked === undefined ? t('pdf.searching') : t('pdf.searchingNames'),
        // A search that skipped a page must not look finished.
        done: isIncomplete ? t('pdf.searchIncomplete') : t('pdf.searchDone'),
        cancelled: t('pdf.searchStopped'),
        failed: failures[search?.failure ?? 'error'],
    };
    const isRunning = search?.status === 'running';
    return (
        <div className={search ? 'flex flex-col gap-1 text-xs' : 'sr-only'}>
            <div className="flex flex-wrap items-center gap-1">
                {/* Always there, as only a change of its text is read aloud. The pages are not in it: each one would be too. */}
                <p
                    ref={statusRef}
                    role="status"
                    tabIndex={-1}
                    className={search?.status === 'failed' || isIncomplete ? 'text-attention' : undefined}
                >
                    {search && states[search.status]}
                </p>
                {isRunning && search.pageCount !== undefined && (
                    <span className="text-muted">
                        {t('pdf.searchPages', {
                            number: search.pagesRechecked ?? search.pagesRead,
                            total: search.pageCount,
                        })}
                    </span>
                )}
                {isRunning && search.canStop && editor.annotations?.redactions?.searches?.onStop && (
                    <StopButton
                        key={search.id}
                        statusRef={statusRef}
                        onStop={async () => {
                            await editor.stopSearch(search);
                        }}
                    />
                )}
            </div>
            {search && <SearchResult search={search} onShowPage={onShowPage} />}
        </div>
    );
}

interface StopButtonProps {
    /** Gets the focus when the button had it and goes away, as when the search ends by itself. */
    statusRef: RefObject<HTMLElement | null>;
    onStop: () => Promise<void>;
}

function StopButton({ statusRef, onStop }: StopButtonProps) {
    const { t } = useUITranslation();
    const ref = useRef<HTMLButtonElement>(null);
    const [isStopping, setIsStopping] = useState(false);
    // Before the button is removed: after it, nobody knows that it had the focus.
    useLayoutEffect(() => {
        const button = ref.current;
        return () => {
            if (button && button === document.activeElement) statusRef.current?.focus();
        };
    }, [statusRef]);
    return (
        <Button
            ref={ref}
            variant="outline"
            size="xs"
            className="ms-auto"
            title={t('pdf.stopSearch')}
            aria-label={t('pdf.stopSearch')}
            aria-disabled={isStopping}
            onClick={async () => {
                if (isStopping) return;
                setIsStopping(true);
                await onStop();
                setIsStopping(false);
            }}
        >
            <Square />
        </Button>
    );
}

function SearchResult({ search, onShowPage }: { search: PdfRedactionSearch; onShowPage: (page: number) => void }) {
    const { t } = useUITranslation();
    const { status, policy, added, alreadyMarked, pagesToCheck, isOnEarlierFile } = search;
    const toCheck = [
        { why: 'not_judged', label: t('pdf.pagesNotJudged') },
        { why: 'no_text', label: t('pdf.pagesWithoutText') },
        { why: 'uncertain_text', label: t('pdf.pagesUncertain') },
    ].flatMap(({ why, label }) => {
        const pages = pagesToCheck.filter((page) => page.why === why).map(({ page }) => page);
        return pages.length > 0 ? [{ label, pages }] : [];
    });
    return (
        <>
            {policy && <p className="text-muted wrap-anywhere">{t('pdf.searchedWithPolicy', { name: policy })}</p>}
            {isOnEarlierFile && <p className="text-attention">{t('pdf.searchEarlierFile')}</p>}
            <p className="text-muted">
                {t('pdf.searchAdded', { number: added })}
                {alreadyMarked > 0 && ` · ${t('pdf.searchAlreadyMarked', { number: alreadyMarked })}`}
            </p>
            {status !== 'running' && <p className="text-attention">{t('pdf.searchCanMiss')}</p>}
            {/* Those of an earlier file can be other pages now. */}
            {!isOnEarlierFile &&
                toCheck.map(({ label, pages }) => (
                    <fieldset key={label} className="flex max-h-32 flex-wrap gap-1 overflow-y-auto">
                        <legend className="text-muted">{label}</legend>
                        {pages.map((page) => (
                            <Button key={page} variant="outline" size="xs" onClick={() => onShowPage(page)}>
                                {t('pdf.pageNumber', { pageNumber: page })}
                            </Button>
                        ))}
                    </fieldset>
                ))}
        </>
    );
}
