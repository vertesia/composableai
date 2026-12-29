import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useUITranslation } from '@vertesia/ui/i18n';
import { AnimatePresence, motion } from 'framer-motion';
import { Minus, X } from 'lucide-react';
import type React from 'react';
import { useRef, useState } from 'react';
import { isEscapeForContent, useReturnFocus } from './libs/dialogBehavior';
import { VisuallyHidden } from './libs/visuallyHidden';
import { Portal } from './Portal.js';
import { Button } from './shadcn/button';
import { TabLinksContext } from './shadcn/tabsLinkScope';

const MIN_WIDTH = 480;
/** What the panel leaves of the page beside it (the `sm:` padding of the panel). */
const PAGE_MARGIN = 64;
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
    const [_panelWidth, setPanelWidth] = useState(panelWidth);

    const { t } = useUITranslation();
    const returnFocus = useReturnFocus(isOpen);
    const contentRef = useRef<HTMLDivElement>(null);

    // The `side` prop is PHYSICAL ('left' | 'right') — the panel anchors to
    // that physical edge regardless of dir. Callers that want a logical
    // start-anchored panel in RTL should pass `side='right'` explicitly (see
    // AppLayout.tsx). Using physical classes here keeps the contract honest;
    // the codemod (and inventory in strict mode) is exempted via rtl-ok.
    const isLeft = side === 'left';
    // rtl-ok: physical-side prop maps 1:1 to physical CSS
    const positionClass = isLeft ? 'left-0' : 'right-0';
    // rtl-ok: padding/border/drag-handle mirror the physical side of the panel
    const paddingClass = isLeft ? 'pr-10 sm:pr-16' : 'pl-10 sm:pl-16';
    // rtl-ok: see above
    const borderClass = isLeft ? 'border-r' : 'border-l';
    const initialX = isLeft ? '-100%' : '100%';

    return (
        <Portal>
            <DialogPrimitive.Root
                open={isOpen}
                onOpenChange={(open) => {
                    if (!open) onClose();
                }}
                modal={backdrop}
            >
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
                                        <DialogPrimitive.Content
                                            ref={contentRef}
                                            forceMount
                                            asChild
                                            aria-describedby={undefined}
                                            onOpenAutoFocus={(event) => {
                                                // The panel, not its first button: the title is read, and Tab goes on
                                                // from the top.
                                                event.preventDefault();
                                                contentRef.current?.focus();
                                            }}
                                            onCloseAutoFocus={returnFocus}
                                            onEscapeKeyDown={(event) => {
                                                if (isEscapeForContent(event)) event.preventDefault();
                                            }}
                                            // Only the backdrop closes the panel: without one, the page is in use.
                                            onInteractOutside={(event) => event.preventDefault()}
                                        >
                                            <motion.div
                                                className={`pointer-events-auto outline-none ${borderClass}`}
                                                style={{ width: `${_panelWidth}px` }}
                                                initial={{ x: initialX }}
                                                animate={{ x: 0 }}
                                                exit={{ x: initialX }}
                                                transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                                            >
                                                <div className="relative flex h-full">
                                                    <div
                                                        className={`flex-1 min-w-0 flex flex-col bg-background shadow-xl ${className}`}
                                                    >
                                                        {!title && (
                                                            <VisuallyHidden>
                                                                <DialogPrimitive.Title>
                                                                    {ariaLabel ?? t('panel.label')}
                                                                </DialogPrimitive.Title>
                                                            </VisuallyHidden>
                                                        )}
                                                        {/* Sticky header */}
                                                        {title && (
                                                            <div className="sticky top-0 z-10 bg-background px-2 sm:px-4 py-2 border-b">
                                                                <div className="flex items-start justify-between">
                                                                    <DialogPrimitive.Title className="w-full text-base font-semibold leading-6">
                                                                        <div className="text-2xl">{title}</div>
                                                                    </DialogPrimitive.Title>
                                                                    <div className="ms-3 flex h-7 items-center">
                                                                        <CloseButton onClose={onClose} />
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        )}

                                                        {/* Scrollable content */}
                                                        <div
                                                            className={
                                                                contentClassName ??
                                                                'flex-1 overflow-auto px-2 sm:px-4 py-4'
                                                            }
                                                        >
                                                            <div className="w-full h-full flex-1 flex flex-col">
                                                                <TabLinksContext.Provider value={false}>
                                                                    {children}
                                                                </TabLinksContext.Provider>
                                                            </div>
                                                        </div>
                                                    </div>
                                                    {/* Last in the page order, so that Tab reaches the content first. */}
                                                    {resizable && (
                                                        <ResizeHandle
                                                            isLeft={isLeft}
                                                            width={_panelWidth}
                                                            minWidth={Math.min(MIN_WIDTH, panelWidth)}
                                                            onResize={setPanelWidth}
                                                        />
                                                    )}
                                                </div>
                                            </motion.div>
                                        </DialogPrimitive.Content>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </AnimatePresence>
            </DialogPrimitive.Root>
        </Portal>
    );
}

interface ResizeHandleProps {
    isLeft: boolean;
    width: number;
    minWidth: number;
    onResize: (width: number) => void;
}

/** Resizes by dragging, with the arrow keys, or by clicks: each click widens the panel, then starts over. */
function ResizeHandle({ isLeft, width, minWidth, onResize }: ResizeHandleProps) {
    const { t } = useUITranslation();
    const hasDragged = useRef(false);
    const maxWidth = Math.max(window.innerWidth - PAGE_MARGIN, minWidth);
    const clamp = (value: number) => Math.min(Math.max(value, minWidth), maxWidth);
    // The width on the screen, which is less than the one asked for on a small screen.
    const current = clamp(width);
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
            onResize(clamp(current + delta));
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
        onResize(current >= maxWidth ? minWidth : clamp(current + CLICK_STEP));
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        const widths: Record<string, number> = {
            ArrowLeft: current - KEYBOARD_STEP * growth,
            ArrowRight: current + KEYBOARD_STEP * growth,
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
            aria-valuenow={Math.round(current)}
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
