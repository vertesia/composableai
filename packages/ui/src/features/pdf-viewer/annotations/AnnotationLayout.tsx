import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@vertesia/ui/core';
import clsx from 'clsx';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AnnotationPanel } from './AnnotationPanel.js';
import type { PdfAnnotation, PdfAnnotations } from './types.js';
import type { AnnotationEditor } from './useAnnotationEditor.js';

// The view has room for the list beside the pages from this width, in `rem` (as `@2xl` of Tailwind)
const WIDE_VIEW = 42;

// The size of the list beside the pages and below them, which the user can change (chosen: the first is what it was)
const LIST_WIDTH = '18rem';
const MIN_LIST_WIDTH = '12rem';
const LIST_HEIGHT = '40%';
const MIN_LIST_HEIGHT = '20%';
const MIN_PAGES_SIZE = '30%';

interface AnnotationLayoutProps {
    editor: AnnotationEditor;
    /** Shows a page, for the annotation that the user chose. */
    onShowPage: (page: number) => void;
    /** Once the annotation that the user follows a link to is open. */
    onOpen?: (annotation: PdfAnnotation) => void;
    currentPage: number;
    /** Once the PDF is read. */
    pageCount?: number;
    /** Of what the annotations are on. */
    className?: string;
    listClassName?: string;
    /** What the annotations are on. */
    children: ReactNode;
}

/** The list of the annotations beside what they are on, or below it in a narrow view. */
export function AnnotationLayout({
    editor,
    onShowPage,
    onOpen,
    currentPage,
    pageCount,
    className,
    listClassName,
    children,
}: AnnotationLayoutProps) {
    const { annotations } = editor;
    const id = useId();
    const bodyRef = useRef<HTMLDivElement>(null);
    const [isWide, setIsWide] = useState(false);
    /** As behind another tab: nothing in it can scroll. */
    const [isHidden, setIsHidden] = useState(false);
    useLayoutEffect(() => {
        const body = bodyRef.current;
        if (!body) return;
        const measure = () => {
            setIsHidden(body.checkVisibility?.() === false);
            if (body.clientWidth === 0) return;
            const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
            setIsWide(body.clientWidth >= WIDE_VIEW * rem);
        };
        measure();
        const resizeObserver = new ResizeObserver(measure);
        resizeObserver.observe(body);
        return () => resizeObserver.disconnect();
    }, []);

    const openedRef = useRef<PdfAnnotations['opened']>(undefined);
    useEffect(() => {
        const opened = annotations?.opened;
        const item = opened !== openedRef.current && annotations?.items.find(({ id }) => id === opened?.id);
        // It may be in the next list that the host loads. The state is late when the host hides or shows the viewer.
        if (!item || isHidden || bodyRef.current?.checkVisibility?.() === false) return;
        openedRef.current = opened;
        editor.open(item);
        onOpen?.(item);
    });

    return (
        <div ref={bodyRef} className="min-h-0 flex-1">
            <ResizablePanelGroup
                direction={isWide ? 'horizontal' : 'vertical'}
                disabled={!editor.isListOpen}
                className={clsx(
                    // Closed, there is nothing to resize: a finger scrolls the page around it.
                    !editor.isListOpen && 'touch-auto!',
                    // The list, which is first, is shown after the handle, and the pages before both.
                    '[&>:not(:last-child)]:order-1 [&>:first-child:not(:last-child)]:order-2',
                    // Closed, the list keeps what is being written in it and the agent, and the pages take its place.
                    // Important: the library gives both panels a style of their own.
                    !editor.isListOpen && '[&>[data-panel]:not(:last-child)]:hidden! [&>[data-panel]:last-child]:grow!',
                )}
            >
                {/* Before the pages for the keyboard: more of them are drawn as the focus goes down */}
                {annotations && (editor.isListOpen || editor.isWriting || editor.hasAssistant) && (
                    <ResizablePanel
                        id={`${id}-list-${isWide ? 'beside' : 'below'}`}
                        className={clsx('flex', listClassName)}
                        defaultSize={isWide ? LIST_WIDTH : LIST_HEIGHT}
                        minSize={isWide ? MIN_LIST_WIDTH : MIN_LIST_HEIGHT}
                        groupResizeBehavior="preserve-pixel-size"
                    >
                        <AnnotationPanel
                            editor={editor}
                            onShowPage={onShowPage}
                            currentPage={currentPage}
                            pageCount={pageCount}
                        />
                    </ResizablePanel>
                )}
                {annotations && editor.isListOpen && <ResizableHandle className="bg-border" />}
                <ResizablePanel id={`${id}-pages`} className={className} minSize={MIN_PAGES_SIZE}>
                    {children}
                </ResizablePanel>
            </ResizablePanelGroup>
        </div>
    );
}
