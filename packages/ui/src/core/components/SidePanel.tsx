import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useUITranslation } from '@vertesia/ui/i18n';
import { AnimatePresence, motion } from 'framer-motion';
import { Minus, X } from 'lucide-react';
import type React from 'react';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { leaveEscapeToContent, useReturnFocus } from './libs/dialogBehavior';
import { closePanelOnEscape, useCloseOnEscape } from './libs/escapePanels';
import { VisuallyHidden } from './libs/visuallyHidden';
import { Portal } from './Portal.js';
import { Button } from './shadcn/button';
import { TabLinksContext } from './shadcn/tabsLinkScope';

const MIN_WIDTH = 480;
/** What the panel leaves of the page beside it: its padding, in pixels too, whatever the font size of the browser. */
const pageMargin = (windowWidth: number) => (windowWidth < 640 ? 40 : 64);
const KEYBOARD_STEP = 40;
const CLICK_STEP = 160;
/** A hand that trembles during a click does not drag. */
const DRAG_DISTANCE = 4;

interface SidePanelProps {
    isOpen: boolean;
    onClose: () => void;
    children: React.ReactNode;
    title?: React.ReactNode;
    /** The name of a panel without a `title`, for assistive technology. */
    'aria-label'?: string;
    panelWidth?: number;
    /** Covers the page and keeps the focus in the panel. Without it, the page stays usable beside the panel. */
    backdrop?: boolean;
    side?: 'left' | 'right';
    resizable?: boolean;
    className?: string;
    contentClassName?: string;
}
export function SidePanel({
    isOpen,
    title,
    'aria-label': ariaLabel,
    onClose,
    children,
    panelWidth = 768,
    backdrop = false,
    side = 'right',
    resizable = true,
    className,
    contentClassName,
}: SidePanelProps) {
    const [askedWidth, setAskedWidth] = useState(panelWidth);
    const windowWidth = useWindowWidth();
    const maxWidth = windowWidth - pageMargin(windowWidth);
    const minWidth = Math.min(MIN_WIDTH, panelWidth, maxWidth);
    const width = Math.min(Math.max(askedWidth, minWidth), maxWidth);

    const { t } = useUITranslation();
    const returnFocus = useReturnFocus(isOpen);
    const contentRef = useRef<HTMLDivElement>(null);
    const titleId = useId();
    // Beside the page, which stays in use: not a dialog of Radix, which keeps Tab and takes Escape from the page.
    const isBesidePage = !backdrop;
    // Not while the user types, in the page or in the panel: closing it would lose a draft.
    useCloseOnEscape(contentRef, onClose, { isOpen });

    // The `side` prop is PHYSICAL ('left' | 'right') — the panel anchors to
    // that physical edge regardless of dir. Callers that want a logical
    // start-anchored panel in RTL should pass `side='right'` explicitly (see
    // AppLayout.tsx). Using physical classes here keeps the contract honest;
    // the codemod (and inventory in strict mode) is exempted via rtl-ok.
    const isLeft = side === 'left';
    // rtl-ok: physical-side prop maps 1:1 to physical CSS
    const positionClass = isLeft ? 'left-0' : 'right-0';
    // rtl-ok: padding/border/drag-handle mirror the physical side of the panel
    const paddingClass = isLeft ? 'pr-[40px] min-[640px]:pr-[64px]' : 'pl-[40px] min-[640px]:pl-[64px]';
    // rtl-ok: see above
    const borderClass = isLeft ? 'border-r' : 'border-l';
    const initialX = isLeft ? '-100%' : '100%';

    const heading = (props: React.HTMLAttributes<HTMLHeadingElement>) =>
        isBesidePage ? <h2 id={titleId} {...props} /> : <DialogPrimitive.Title {...props} />;

    const panel = (
        <motion.div
            ref={contentRef}
            {...(isBesidePage && {
                role: 'dialog',
                tabIndex: -1,
                'aria-labelledby': titleId,
            })}
            data-slot="side-panel"
            className={`pointer-events-auto outline-none ${borderClass}`}
            style={{ width: `${width}px` }}
            initial={{ x: initialX }}
            animate={{ x: 0 }}
            exit={{ x: initialX }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
        >
            <div className="relative flex h-full">
                <div className={`flex-1 min-w-0 flex flex-col bg-background shadow-xl ${className}`}>
                    {!title && <VisuallyHidden>{heading({ children: ariaLabel ?? t('panel.label') })}</VisuallyHidden>}
                    {/* A screen reader on a phone has no Escape key and cannot reach the backdrop. */}
                    {!title && backdrop && (
                        <div className="sr-only focus-within:not-sr-only">
                            <CloseButton onClose={onClose} />
                        </div>
                    )}
                    {/* Sticky header */}
                    {title && (
                        <div className="sticky top-0 z-10 bg-background px-2 sm:px-4 py-2 border-b">
                            <div className="flex items-start justify-between">
                                {heading({
                                    className: 'w-full text-base font-semibold leading-6',
                                    children: <div className="text-2xl">{title}</div>,
                                })}
                                <div className="ms-3 flex h-7 items-center">
                                    <CloseButton onClose={onClose} />
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Scrollable content */}
                    <div className={contentClassName ?? 'flex-1 overflow-auto px-2 sm:px-4 py-4'}>
                        <div className="w-full h-full flex-1 flex flex-col">
                            <TabLinksContext.Provider value={false}>{children}</TabLinksContext.Provider>
                        </div>
                    </div>
                </div>
                {/* Last in the page order, so that Tab reaches the content first. */}
                {resizable && (
                    <ResizeHandle
                        isLeft={isLeft}
                        width={width}
                        minWidth={minWidth}
                        maxWidth={maxWidth}
                        onResize={setAskedWidth}
                    />
                )}
            </div>
        </motion.div>
    );

    const content = (
        <AnimatePresence>
            {isOpen && (
                <div className="relative z-20">
                    {/* Backdrop. The page takes no pointer event while a modal panel is open: this does. */}
                    {backdrop && (
                        <motion.div
                            className="pointer-events-auto fixed inset-0 bg-black/70"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            onClick={onClose}
                        />
                    )}

                    <div className={`fixed inset-y-0 ${positionClass} overflow-hidden`}>
                        <div className="absolute inset-0 overflow-hidden">
                            <div
                                className={`pointer-events-none fixed inset-y-0 ${positionClass} flex max-w-full ${paddingClass}`}
                            >
                                {isBesidePage ? (
                                    <FocusWhileOpen panelRef={contentRef} returnFocus={returnFocus}>
                                        {panel}
                                    </FocusWhileOpen>
                                ) : (
                                    <DialogPrimitive.Content
                                        forceMount
                                        asChild
                                        aria-describedby={undefined}
                                        onOpenAutoFocus={(event) => {
                                            event.preventDefault();
                                            contentRef.current?.focus();
                                        }}
                                        onCloseAutoFocus={(event) => {
                                            event.preventDefault();
                                            returnFocus();
                                        }}
                                        onEscapeKeyDown={(event) => {
                                            // Radix listens first. A preview docked in this panel closes before it.
                                            closePanelOnEscape(event);
                                            if (!event.defaultPrevented) leaveEscapeToContent(event);
                                        }}
                                        // The backdrop closes the panel itself.
                                        onInteractOutside={(event) => event.preventDefault()}
                                    >
                                        {panel}
                                    </DialogPrimitive.Content>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </AnimatePresence>
    );

    return (
        <Portal>
            {isBesidePage ? (
                content
            ) : (
                <DialogPrimitive.Root
                    open={isOpen}
                    onOpenChange={(open) => {
                        if (!open) onClose();
                    }}
                >
                    {content}
                </DialogPrimitive.Root>
            )}
        </Portal>
    );
}

/** The width of the window, 0 on a server. */
function useWindowWidth() {
    return useSyncExternalStore(
        (onChange) => {
            window.addEventListener('resize', onChange);
            return () => window.removeEventListener('resize', onChange);
        },
        () => window.innerWidth,
        () => 0,
    );
}

interface FocusWhileOpenProps {
    panelRef: React.RefObject<HTMLElement | null>;
    returnFocus: () => void;
    children: React.ReactNode;
}

/** Focuses the panel when it opens: its title is read, and Tab goes on from its top. Gives the focus back at the end. */
function FocusWhileOpen({ panelRef, returnFocus, children }: FocusWhileOpenProps) {
    const returnFocusRef = useRef(returnFocus);
    returnFocusRef.current = returnFocus;
    useEffect(() => {
        const panel = panelRef.current;
        // A field with `autoFocus` keeps the focus.
        if (!panel?.contains(document.activeElement)) panel?.focus();
        return () => returnFocusRef.current();
    }, [panelRef]);
    return children;
}

interface ResizeHandleProps {
    isLeft: boolean;
    width: number;
    minWidth: number;
    maxWidth: number;
    onResize: (width: number) => void;
}

/** Resizes by dragging, with the arrow keys, or by clicks: each click widens the panel, then starts over. */
function ResizeHandle({ isLeft, width, minWidth, maxWidth, onResize }: ResizeHandleProps) {
    const { t } = useUITranslation();
    const hasDragged = useRef(false);
    const clamp = (value: number) => Math.min(Math.max(value, minWidth), maxWidth);
    /** The direction, on the screen, in which the panel grows. */
    const growth = isLeft ? 1 : -1;

    const handlePointerDown = (e: React.PointerEvent) => {
        if (e.button !== 0) return;
        const startX = e.clientX;
        hasDragged.current = false;

        const handlePointerMove = (e: PointerEvent) => {
            const delta = (e.clientX - startX) * growth;
            if (!hasDragged.current && Math.abs(delta) < DRAG_DISTANCE) return;
            hasDragged.current = true;
            onResize(clamp(width + delta));
        };
        const handlePointerEnd = () => {
            document.removeEventListener('pointermove', handlePointerMove);
            document.removeEventListener('pointerup', handlePointerEnd);
            document.removeEventListener('pointercancel', handlePointerEnd);
        };
        document.addEventListener('pointermove', handlePointerMove);
        document.addEventListener('pointerup', handlePointerEnd);
        document.addEventListener('pointercancel', handlePointerEnd);
    };

    const handleClick = () => {
        if (hasDragged.current) {
            hasDragged.current = false;
            return;
        }
        onResize(width >= maxWidth ? minWidth : clamp(width + CLICK_STEP));
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        const widths: Record<string, number> = {
            ArrowLeft: width - KEYBOARD_STEP * growth,
            ArrowRight: width + KEYBOARD_STEP * growth,
            Home: minWidth,
            End: maxWidth,
        };
        if (!(e.key in widths)) return;
        e.preventDefault();
        onResize(clamp(widths[e.key]));
    };

    // rtl-ok: the handle is on the edge that faces the page, which follows the physical side of the panel
    const edgeClass = isLeft ? '-right-1' : '-left-1';

    return (
        // biome-ignore lint/a11y/useSemanticElements: an <hr> cannot hold the icon
        <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={t('layout.resizePanel')}
            aria-valuenow={Math.round(width)}
            aria-valuemin={minWidth}
            aria-valuemax={maxWidth}
            title={t('layout.resizeHint')}
            className={`absolute ${edgeClass} top-0 bottom-0 w-3 z-25 flex touch-none select-none items-center justify-center cursor-ew-resize outline-none transition-colors hover:bg-primary focus-visible:bg-primary focus-visible:text-primary focus-visible:ring-2 focus-visible:ring-ring`}
            onPointerDown={handlePointerDown}
            onClick={handleClick}
            onKeyDown={handleKeyDown}
        >
            <Minus className="rotate-90 font-semibold" strokeWidth={4} aria-hidden="true" />
        </div>
    );
}

function CloseButton({ onClose }: { onClose: () => void }) {
    const { t } = useUITranslation();
    return (
        <Button title={t('panel.close')} variant="ghost" onClick={onClose}>
            <X className="size-6" aria-hidden="true" />
        </Button>
    );
}
