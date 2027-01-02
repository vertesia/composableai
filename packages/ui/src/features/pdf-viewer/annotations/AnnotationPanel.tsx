import { Button, cn } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useEffect, useRef, useState } from 'react';
import { AnnotationList } from './AnnotationList.js';
import { isFocusLost } from './focus.js';
import { RedactionList } from './RedactionList.js';
import { SearchState } from './RedactionSearch.js';
import type { PdfRedactionAssistantView } from './types.js';
import type { AnnotationEditor } from './useAnnotationEditor.js';

interface AnnotationPanelProps {
    editor: AnnotationEditor;
    /** Shows a page, for what the user chose. */
    onShowPage: (page: number) => void;
    currentPage: number;
    /** Once the PDF is read. */
    pageCount?: number;
}

/**
 * The annotations of the document, its redaction marks, or the conversation with an agent about these. What is being
 * written in a hidden one stays.
 */
export function AnnotationPanel({ editor, onShowPage, currentPage, pageCount }: AnnotationPanelProps) {
    const { t } = useUITranslation();
    const { listsRedactions, showsAgent, hasAssistant, setHasAssistant } = editor;
    const redactions = editor.annotations?.redactions;
    const renderAssistant = redactions?.renderAssistant;
    // From the first time that the marks are shown. Then it stays, hidden: it tells when the agent changed the marks.
    const needsAssistant = renderAssistant !== undefined && listsRedactions && !hasAssistant;
    useEffect(() => {
        if (needsAssistant) setHasAssistant(true);
    }, [needsAssistant, setHasAssistant]);
    const [request, setRequest] = useState<PdfRedactionAssistantView['request']>();
    // Another conversation must not get it.
    if (request && !renderAssistant) setRequest(undefined);
    const [titleBar, setTitleBar] = useState<HTMLElement | null>(null);
    const agentButton = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    // The conversation can go away by itself, with its tab. Then a tab that is left alone goes away too.
    const hasAgent = renderAssistant !== undefined;
    useEffect(() => {
        if (!hasAgent) return;
        return () => {
            if (isFocusLost()) panelRef.current?.focus();
        };
    }, [hasAgent]);
    /** From a button of the list, which is hidden then. */
    const goToAgent = () => {
        editor.showAgent();
        agentButton.current?.focus();
    };

    const shown = showsAgent ? 'agent' : listsRedactions ? 'redactions' : 'annotations';
    const views = [
        !editor.hasOnlyRedactions && {
            id: 'annotations',
            label: t('pdf.annotations'),
            show: () => editor.setListsRedactions(false),
        },
        { id: 'redactions', label: t('pdf.redactions'), show: () => editor.setListsRedactions(true) },
        renderAssistant !== undefined && { id: 'agent', label: t('pdf.agent'), show: editor.showAgent },
    ].filter((view) => view !== false);
    return (
        <div ref={panelRef} tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
            {redactions && views.length > 1 && (
                <div className="flex flex-wrap items-center gap-1 border-b border-border p-1">
                    {views.map(({ id, label, show }) => (
                        <Button
                            key={id}
                            ref={id === 'agent' ? agentButton : undefined}
                            variant={id === shown ? 'secondary' : 'ghost'}
                            size="xs"
                            aria-pressed={id === shown}
                            onClick={show}
                        >
                            {label}
                        </Button>
                    ))}
                    <div ref={setTitleBar} className={cn('ms-auto flex', !showsAgent && 'hidden')} />
                </div>
            )}
            {/* The agent or the user can have started it. Always there, as only a change of its text is read aloud. */}
            {renderAssistant && redactions?.searches && (
                <div
                    className={cn(
                        'max-h-2/5 shrink-0 overflow-y-auto',
                        redactions.searches.latest && 'border-b border-border p-2',
                        shown === 'annotations' && 'hidden',
                    )}
                >
                    <SearchState editor={editor} search={redactions.searches.latest} onShowPage={onShowPage} />
                </div>
            )}
            <AnnotationList
                editor={editor}
                onShowPage={onShowPage}
                pageCount={pageCount}
                className={cn('min-h-0 flex-1', shown !== 'annotations' && 'hidden')}
            />
            {redactions && (
                <RedactionList
                    editor={editor}
                    onShowPage={onShowPage}
                    currentPage={currentPage}
                    pageCount={pageCount}
                    onShowAgent={goToAgent}
                    onAskAgent={(text) => {
                        setRequest({ text });
                        goToAgent();
                    }}
                    className={cn('min-h-0 flex-1', shown !== 'redactions' && 'hidden')}
                />
            )}
            {renderAssistant && hasAssistant && (
                <section
                    aria-label={t('pdf.redactWithAgent')}
                    className={cn('min-h-0 flex-1 overflow-y-auto', !showsAgent && 'hidden')}
                >
                    {/* Room for the message box: a lower panel scrolls. In a narrow window, a conversation fixes that box
                    to the window: here, to this panel. */}
                    <div className="h-full min-h-72 overflow-hidden contain-layout">
                        {renderAssistant({
                            page: currentPage,
                            selected: editor.shown.find(({ id, redaction }) => redaction && id === editor.selectedId),
                            request,
                            titleBar,
                            isShown: showsAgent && editor.isListOpen,
                        })}
                    </div>
                </section>
            )}
        </div>
    );
}
