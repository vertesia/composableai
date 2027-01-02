import { Button, cn } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import {
    Circle,
    FilePen,
    Highlighter,
    List,
    type LucideIcon,
    MessageSquareText,
    MoveUpRight,
    Pencil,
    Pentagon,
    RectangleEllipsis,
    Slash,
    Square,
    SquareDashed,
    Stamp,
    StickyNote,
    Strikethrough,
    Type,
    Underline,
    Waypoints,
} from 'lucide-react';
import { useContext, useEffect, useRef } from 'react';
import { NewReasonField } from './AnnotationForm.js';
import { isFocusLost } from './focus.js';
import { isMarkTool } from './geometry.js';
import { PictureContext } from './picture.js';
import type { PdfAnnotationTool } from './types.js';
import { type AnnotationEditor, isTextTool } from './useAnnotationEditor.js';

/** The tools that draw on the pages, beside them, and how to use the one that is on. */
export function AnnotationToolbar({ editor, currentPage }: { editor: AnnotationEditor; currentPage: number }) {
    const { t } = useUITranslation();
    const { annotations, tool, moving, isUnsaved } = editor;
    const isPicture = useContext(PictureContext);
    const tools: { type: PdfAnnotationTool; label: string; help: string; Icon: LucideIcon }[] = [
        { type: 'highlight', label: t('pdf.highlight'), help: t('pdf.markHelp'), Icon: Highlighter },
        { type: 'underline', label: t('pdf.underline'), help: t('pdf.markHelp'), Icon: Underline },
        { type: 'strikeout', label: t('pdf.strikeout'), help: t('pdf.markHelp'), Icon: Strikethrough },
        { type: 'square', label: t('pdf.rectangle'), help: t('pdf.rectangleHelp'), Icon: Square },
        { type: 'circle', label: t('pdf.oval'), help: t('pdf.rectangleHelp'), Icon: Circle },
        { type: 'line', label: t('pdf.line'), help: t('pdf.lineHelp'), Icon: Slash },
        { type: 'arrow', label: t('pdf.arrow'), help: t('pdf.arrowHelp'), Icon: MoveUpRight },
        { type: 'polyline', label: t('pdf.connectedLines'), help: t('pdf.connectedLinesHelp'), Icon: Waypoints },
        { type: 'polygon', label: t('pdf.polygon'), help: t('pdf.polygonHelp'), Icon: Pentagon },
        {
            type: 'ink',
            label: t('pdf.freehand'),
            help: moving ? t('pdf.rectangleHelp') : t('pdf.freehandHelp'),
            Icon: Pencil,
        },
        { type: 'text', label: t('pdf.note'), help: t('pdf.noteHelp'), Icon: StickyNote },
        { type: 'freetext', label: t('pdf.textBox'), help: t('pdf.rectangleHelp'), Icon: Type },
        {
            type: 'stamp',
            label: t('pdf.stamp'),
            help: moving ? t('pdf.rectangleHelp') : t('pdf.stampHelp'),
            Icon: Stamp,
        },
    ];
    const redactionTools: typeof tools = [
        { type: 'redact-text', label: t('pdf.redactText'), help: t('pdf.redactTextHelp'), Icon: RectangleEllipsis },
        { type: 'redact-area', label: t('pdf.redactArea'), help: t('pdf.redactAreaHelp'), Icon: SquareDashed },
    ];
    const canRedact = annotations?.redactions?.canAdd === true;
    const groups = [
        // A picture has no text to mark.
        ...(annotations?.canAdd ? [isPicture ? tools.filter(({ type }) => !isMarkTool(type)) : tools] : []),
        ...(canRedact ? [redactionTools] : []),
    ];
    const active = [...tools, ...redactionTools].find(({ type }) => type === tool);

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
        <>
            {groups.length > 0 && (
                <div
                    ref={buttonsRef}
                    className="col-start-1 row-start-1 flex flex-col items-center gap-1 overflow-y-auto border-e border-border p-1 [scrollbar-width:thin]"
                >
                    {groups.map((group, index) => (
                        <div
                            key={group[0].type}
                            className={cn(
                                'flex flex-col items-center gap-1',
                                index > 0 && 'mt-1 border-t border-border pt-2',
                            )}
                        >
                            {group.map(({ type, label, Icon }) => (
                                <Button
                                    key={type}
                                    data-tool={type}
                                    variant={tool === type ? 'secondary' : 'ghost'}
                                    size="xs"
                                    className="shrink-0 any-pointer-coarse:h-9 any-pointer-coarse:w-10"
                                    title={label}
                                    tooltipPlacement="right"
                                    aria-pressed={tool === type}
                                    // One text at a time: the one that is being written would be lost.
                                    isDisabled={isTextTool(type) && isUnsaved}
                                    // The text that is selected stays selected.
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={() => editor.toggleTool(type)}
                                >
                                    <Icon />
                                </Button>
                            ))}
                            {index === 0 && <DraftsButton editor={editor} tooltipPlacement="right" />}
                        </div>
                    ))}
                </div>
            )}
            {active && (
                // Under the pages: it covers none of them, and they stay where they are.
                <div className="col-span-full row-start-2 flex max-h-32 flex-wrap items-center justify-center gap-2 overflow-y-auto border-t border-border bg-popover px-2 py-1 text-xs text-popover-foreground">
                    <span>{active.help}</span>
                    {redactionTools.includes(active) && !moving && (
                        <NewMarkFields editor={editor} currentPage={currentPage} />
                    )}
                    <Button
                        variant="outline"
                        size="xs"
                        className="shrink-0 any-pointer-coarse:h-9 any-pointer-coarse:px-4"
                        // The text that a finger selected stays selected, to be marked.
                        onMouseDown={(event) => editor.hasTextToMark() && event.preventDefault()}
                        onClick={moving ? editor.stop : editor.finish}
                    >
                        {moving ? t('modal.cancel') : t('pdf.done')}
                    </Button>
                </div>
            )}
            <AnnotationStatus editor={editor} />
        </>
    );
}

/** How the tools beside it add, and no tool itself. */
export function DraftsButton({
    editor: { annotations, addsDrafts, setAddsDrafts },
    tooltipPlacement,
}: {
    editor: AnnotationEditor;
    tooltipPlacement?: 'right';
}) {
    const { t } = useUITranslation();
    if (!annotations?.canAdd || !annotations.onPublish) return null;
    return (
        <Button
            variant={addsDrafts ? 'secondary' : 'ghost'}
            size="xs"
            className="shrink-0 any-pointer-coarse:h-9 any-pointer-coarse:w-10"
            title={t('pdf.addAsDrafts')}
            tooltipPlacement={tooltipPlacement}
            aria-pressed={addsDrafts}
            // The text that is selected stays selected.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setAddsDrafts(!addsDrafts)}
        >
            <FilePen />
        </Button>
    );
}

/** Tells screen readers what the user did. */
export function AnnotationStatus({ editor: { message } }: { editor: AnnotationEditor }) {
    return (
        <span role="status" className="sr-only">
            <span key={message.count}>{message.text}</span>
        </span>
    );
}

/** What the marks that the user is about to make have, and the one that needs no drawing. */
function NewMarkFields({ editor, currentPage }: { editor: AnnotationEditor; currentPage: number }) {
    const { t } = useUITranslation();
    return (
        <>
            <NewReasonField editor={editor} isInline />
            <Button
                variant="outline"
                size="xs"
                className="h-auto text-start whitespace-normal"
                aria-disabled={!editor.canMarkPage(currentPage)}
                // A double click is one mark, and so is a key that is held down.
                onKeyDown={(event) => event.repeat && event.preventDefault()}
                onClick={({ detail }) => detail <= 1 && editor.markPage(currentPage)}
            >
                {t('pdf.redactPage', { pageNumber: currentPage })}
            </Button>
        </>
    );
}

/** Shows and hides the annotations with their tools. */
export function AnnotationVisibilityButton({ editor }: { editor: AnnotationEditor }) {
    const { t } = useUITranslation();
    const { isShown } = editor;
    const label = t('pdf.showAnnotations');
    // The button of the list has it while they are shown.
    const count = isShown ? 0 : editor.listed.length;
    return (
        <Button
            variant={isShown ? 'secondary' : 'ghost'}
            size="xs"
            title={label}
            aria-label={count > 0 ? `${label}: ${count}` : label}
            aria-pressed={isShown}
            onClick={() => editor.show(!isShown)}
        >
            <MessageSquareText />
            {count > 0 && count}
        </Button>
    );
}

/** Shows and hides the list of the annotations. */
export function AnnotationListButton({ editor }: { editor: AnnotationEditor }) {
    const { t } = useUITranslation();
    const { isListOpen, setIsListOpen } = editor;
    const count = editor.listed.length;
    // Also while the list is closed: the page does not draw what the filter leaves out.
    const found =
        editor.shown.length < count ? t('pdf.foundCount', { number: editor.shown.length, total: count }) : undefined;
    return (
        <Button
            variant={isListOpen ? 'secondary' : 'ghost'}
            size="xs"
            title={t('pdf.annotations')}
            aria-label={found ? `${t('pdf.annotations')}: ${found}` : t('pdf.annotationCount', { count })}
            aria-expanded={isListOpen}
            onClick={() => setIsListOpen(!isListOpen)}
        >
            <List />
            {found ?? (count > 0 && count)}
        </Button>
    );
}
