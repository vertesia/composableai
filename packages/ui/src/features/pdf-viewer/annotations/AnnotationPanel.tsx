import { Button, cn } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { AnnotationList } from './AnnotationList.js';
import { RedactionList } from './RedactionList.js';
import type { AnnotationEditor } from './useAnnotationEditor.js';

interface AnnotationPanelProps {
    editor: AnnotationEditor;
    /** Shows a page, for what the user chose. */
    onShowPage: (page: number) => void;
    currentPage: number;
    /** Once the PDF is read. */
    pageCount?: number;
}

/** The annotations of the document or its redaction marks. What is being written in the hidden list stays. */
export function AnnotationPanel({ editor, onShowPage, currentPage, pageCount }: AnnotationPanelProps) {
    const { t } = useUITranslation();
    const { listsRedactions } = editor;
    const hasRedactions = editor.annotations?.redactions !== undefined;
    return (
        <div className="flex min-w-0 flex-1 flex-col">
            {hasRedactions && !editor.hasOnlyRedactions && (
                <div className="flex flex-wrap gap-1 border-b border-border p-1">
                    {[false, true].map((isRedactions) => (
                        <Button
                            key={String(isRedactions)}
                            variant={listsRedactions === isRedactions ? 'secondary' : 'ghost'}
                            size="xs"
                            aria-pressed={listsRedactions === isRedactions}
                            onClick={() => editor.setListsRedactions(isRedactions)}
                        >
                            {isRedactions ? t('pdf.redactions') : t('pdf.annotations')}
                        </Button>
                    ))}
                </div>
            )}
            <AnnotationList
                editor={editor}
                onShowPage={onShowPage}
                pageCount={pageCount}
                className={cn('min-h-0 flex-1', listsRedactions && 'hidden')}
            />
            {hasRedactions && (
                <RedactionList
                    editor={editor}
                    onShowPage={onShowPage}
                    currentPage={currentPage}
                    pageCount={pageCount}
                    className={cn('min-h-0 flex-1', !listsRedactions && 'hidden')}
                />
            )}
        </div>
    );
}
