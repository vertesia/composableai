import { Button } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import {
    Circle,
    Highlighter,
    List,
    type LucideIcon,
    MoveUpRight,
    Slash,
    Square,
    Stamp,
    StickyNote,
    Type,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { isFocusLost } from './focus.js';
import type { PdfAnnotationTool } from './types.js';
import { type AnnotationEditor, isTextTool } from './useAnnotationEditor.js';

/** The tools that draw on the pages, how to use the one that is on, and the button of the list. */
export function AnnotationToolbar({ editor }: { editor: AnnotationEditor }) {
    const { t } = useUITranslation();
    const { annotations, tool, moving, isWriting, isListOpen, setIsListOpen } = editor;
    const count = editor.shown.length;
    const tools: { type: PdfAnnotationTool; label: string; help: string; Icon: LucideIcon }[] = [
        { type: 'highlight', label: t('pdf.highlight'), help: t('pdf.highlightHelp'), Icon: Highlighter },
        { type: 'square', label: t('pdf.rectangle'), help: t('pdf.rectangleHelp'), Icon: Square },
        { type: 'circle', label: t('pdf.oval'), help: t('pdf.rectangleHelp'), Icon: Circle },
        { type: 'line', label: t('pdf.line'), help: t('pdf.lineHelp'), Icon: Slash },
        { type: 'arrow', label: t('pdf.arrow'), help: t('pdf.arrowHelp'), Icon: MoveUpRight },
        { type: 'text', label: t('pdf.note'), help: t('pdf.noteHelp'), Icon: StickyNote },
        { type: 'freetext', label: t('pdf.textBox'), help: t('pdf.rectangleHelp'), Icon: Type },
        {
            type: 'stamp',
            label: t('pdf.stamp'),
            help: moving ? t('pdf.rectangleHelp') : t('pdf.stampHelp'),
            Icon: Stamp,
        },
    ];
    const active = tools.find(({ type }) => type === tool);

    // The surface that the tool put on the page had the focus, or the button that ends the tool.
    const buttonsRef = useRef<HTMLDivElement>(null);
    const lastTool = useRef<PdfAnnotationTool>(undefined);
    useEffect(() => {
        if (!tool && lastTool.current && isFocusLost()) {
            buttonsRef.current?.querySelector<HTMLElement>(`[data-tool="${lastTool.current}"]`)?.focus();
        }
        // The list gets the focus back when the tool gave another place to an annotation.
        lastTool.current = moving ? undefined : tool;
    }, [tool, moving]);

    return (
        <div ref={buttonsRef} className="flex min-h-7 flex-wrap items-center gap-x-1 px-2">
            {annotations?.canAdd &&
                tools.map(({ type, label, Icon }) => (
                    <Button
                        key={type}
                        data-tool={type}
                        variant={tool === type ? 'secondary' : 'ghost'}
                        size="xs"
                        title={label}
                        aria-pressed={tool === type}
                        // One text at a time: the one that is being written would be lost.
                        isDisabled={isTextTool(type) && isWriting}
                        // The text that is selected stays selected.
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => editor.toggleTool(type)}
                    >
                        <Icon />
                    </Button>
                ))}
            <Button
                variant={isListOpen ? 'secondary' : 'ghost'}
                size="xs"
                title={t('pdf.annotations')}
                aria-label={t('pdf.annotationCount', { count })}
                aria-expanded={isListOpen}
                onClick={() => setIsListOpen(!isListOpen)}
            >
                <List />
                {count > 0 && count}
            </Button>
            {active && (
                <>
                    <span className="min-w-40 flex-1 px-1 text-xs text-muted">{active.help}</span>
                    <Button variant="outline" size="xs" onClick={editor.stop}>
                        {moving ? t('modal.cancel') : t('pdf.done')}
                    </Button>
                </>
            )}
            <span role="status" className="sr-only">
                <span key={editor.message.count}>{editor.message.text}</span>
            </span>
        </div>
    );
}
