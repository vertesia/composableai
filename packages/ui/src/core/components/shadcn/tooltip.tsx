import { Slot } from '@radix-ui/react-slot';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import type { ReactNode } from 'react';
import * as React from 'react';
import { usePortalContainer } from '../../hooks/PortalContainerProvider';
import { cn } from '../libs/utils';

const TooltipProvider: typeof TooltipPrimitive.Provider = TooltipPrimitive.Provider;

const Tooltip: typeof TooltipPrimitive.Root = TooltipPrimitive.Root;

const TooltipTrigger: typeof TooltipPrimitive.Trigger = TooltipPrimitive.Trigger;

type TooltipContentProps = React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content> & {
    side?: 'top' | 'right' | 'bottom' | 'left';
};

const TooltipContent: React.ForwardRefExoticComponent<
    TooltipContentProps & React.RefAttributes<React.ComponentRef<typeof TooltipPrimitive.Content>>
> = React.forwardRef<
    React.ComponentRef<typeof TooltipPrimitive.Content>,
    React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content> & {
        side?: 'top' | 'right' | 'bottom' | 'left';
    }
>(({ className, sideOffset = 4, side = 'top', ...props }, ref) => {
    const container = usePortalContainer();
    return (
        <TooltipPrimitive.Portal container={container}>
            <TooltipPrimitive.Content
                ref={ref}
                sideOffset={sideOffset}
                side={side}
                style={{ zIndex: 100 }}
                className={cn(
                    'max-w-[90vw]',
                    // rtl-ok: Radix data-side values are physical popper sides; slide direction follows the side.
                    // A caption on a dark grey, slightly see-through surface: small, light text, no border.
                    'z-50 overflow-hidden rounded-sm bg-tooltips/90 text-tooltips px-2 py-1 text-xs leading-4 font-normal animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
                    className,
                )}
                {...props}
            />
        </TooltipPrimitive.Portal>
    );
});
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

/** Radix closes every open tooltip on this event, and dispatches it before it opens one. */
const RADIX_TOOLTIP_OPEN_EVENT = 'tooltip.open';

const openTooltipClosers = new Set<() => void>();
let isWindowSuppressed = false;
let suppressRafId: number | null = null;

function handleWindowSuppression() {
    isWindowSuppressed = true;
    for (const close of openTooltipClosers) {
        close();
    }
    if (suppressRafId !== null) {
        cancelAnimationFrame(suppressRafId);
    }
    suppressRafId = requestAnimationFrame(() => {
        isWindowSuppressed = false;
        suppressRafId = null;
    });
}

/** Share one blur and one visibilitychange listener between the open tooltips; none exist while all are closed. */
function closeOnWindowBlur(close: () => void): () => void {
    if (openTooltipClosers.size === 0) {
        window.addEventListener('blur', handleWindowSuppression);
        document.addEventListener('visibilitychange', handleWindowSuppression);
    }
    openTooltipClosers.add(close);
    return () => {
        openTooltipClosers.delete(close);
        if (openTooltipClosers.size === 0) {
            window.removeEventListener('blur', handleWindowSuppression);
            document.removeEventListener('visibilitychange', handleWindowSuppression);
        }
    };
}

type StaticNameStatus = 'named' | 'unnamed' | 'unknown';

function classifyStaticAccessibleName(node: ReactNode): StaticNameStatus {
    if (node == null || typeof node === 'boolean') return 'unnamed';
    if (typeof node === 'string') return node.trim().length > 0 ? 'named' : 'unnamed';
    if (typeof node === 'number') return 'named';
    if (Array.isArray(node)) {
        let hasUnknown = false;
        for (const child of node) {
            const status = classifyStaticAccessibleName(child);
            if (status === 'named') return 'named';
            if (status === 'unknown') hasUnknown = true;
        }
        return hasUnknown ? 'unknown' : 'unnamed';
    }
    if (React.isValidElement(node)) {
        if (node.type === React.Fragment) {
            return classifyStaticAccessibleName((node.props as { children?: ReactNode }).children);
        }
        if (typeof node.type !== 'string') {
            return 'unknown';
        }
        const props = node.props as {
            children?: ReactNode;
            alt?: unknown;
            'aria-label'?: unknown;
        };
        if (node.type === 'title') return 'named';
        if (typeof props.alt === 'string' && props.alt.length > 0) return 'named';
        if (props['aria-label'] !== undefined) return 'named';
        return classifyStaticAccessibleName(props.children);
    }
    return 'unknown';
}

function concatAriaDescribedby(...values: (string | undefined)[]): string | undefined {
    const ids = new Set<string>();
    for (const value of values) {
        if (typeof value !== 'string') continue;
        for (const id of value.trim().split(/\s+/)) {
            if (id) ids.add(id);
        }
    }
    return ids.size > 0 ? Array.from(ids).join(' ') : undefined;
}

function UnknownTriggerNameProbe({
    triggerRef,
    deps,
    onResult,
}: {
    triggerRef: React.RefObject<HTMLElement | null>;
    deps: ReactNode;
    onResult: (named: boolean) => void;
}) {
    // Only mounted for custom-component children whose rendered text/alt/aria-label cannot be classified statically.
    // biome-ignore lint/correctness/useExhaustiveDependencies: re-probe DOM text/alt/aria-label when custom children change.
    React.useLayoutEffect(() => {
        const trigger = triggerRef.current;
        if (!trigger) return;
        const named =
            !!trigger.textContent?.trim() || !!trigger.querySelector('[alt]:not([alt=""]), [aria-label], title');
        onResult(named);
    }, [triggerRef, deps, onResult]);

    return null;
}

interface ExistingTriggerProps {
    triggerRef: React.RefObject<HTMLElement | null>;
}

/**
 * Stands in for the trigger inside the Radix tree: it renders nothing and hands Radix the trigger element that
 * is already on the page, so the popup can mount without remounting the trigger.
 */
const ExistingTrigger = React.forwardRef<HTMLElement, ExistingTriggerProps>(({ triggerRef }, ref) => {
    React.useImperativeHandle<HTMLElement | null, HTMLElement | null>(ref, () => triggerRef.current);
    return null;
});
ExistingTrigger.displayName = 'ExistingTrigger';

interface VTooltipPopupProps {
    triggerRef: React.RefObject<HTMLElement | null>;
    contentId: string;
    open: boolean;
    placement: 'top' | 'right' | 'bottom' | 'left';
    className: string;
    description: ReactNode;
    onClose: () => void;
    /** Called with the popup element once it is on the page, and with null after its exit animation. */
    onElementChange: (element: HTMLDivElement | null) => void;
}

/**
 * The Radix popup of a VTooltip, mounted from its first opening until its exit animation ends. Radix owns the
 * positioning, the hoverable content (WCAG 1.4.13), and closing on Escape, scroll, and outside presses.
 */
function VTooltipPopup({
    triggerRef,
    contentId,
    open,
    placement,
    className,
    description,
    onClose,
    onElementChange,
}: VTooltipPopupProps) {
    const onCloseRef = React.useRef(onClose);
    React.useLayoutEffect(() => {
        onCloseRef.current = onClose;
    });

    React.useEffect(() => {
        if (!open) return;
        return closeOnWindowBlur(() => onCloseRef.current());
    }, [open]);

    return (
        <TooltipProvider delayDuration={0}>
            <Tooltip
                open={open}
                onOpenChange={(next) => {
                    if (!next) onClose();
                }}
            >
                <TooltipTrigger asChild>
                    <ExistingTrigger triggerRef={triggerRef} />
                </TooltipTrigger>
                <TooltipContent ref={onElementChange} id={contentId} side={placement} className={className}>
                    {description}
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
}

interface TooltipPopoverProps {
    description?: ReactNode;
    children: ReactNode;
    size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
    placement?: 'top' | 'right' | 'bottom' | 'left';
    className?: string;
    asChild?: boolean;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
}
export function VTooltip({
    description,
    children,
    size = 'sm',
    placement = 'top',
    className,
    asChild,
    open: controlledOpen,
    onOpenChange,
}: TooltipPopoverProps) {
    const isControlled = controlledOpen !== undefined;
    const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
    const isOpen = isControlled ? controlledOpen : uncontrolledOpen;
    // The last requested state: two events can arrive before React renders the first one.
    const requestedOpenRef = React.useRef(isOpen);
    React.useLayoutEffect(() => {
        requestedOpenRef.current = isOpen;
    });
    const triggerRef = React.useRef<HTMLElement | null>(null);
    const popupRef = React.useRef<HTMLDivElement | null>(null);
    const isPointerDownRef = React.useRef(false);
    const hasPointerMoveOpenedRef = React.useRef(false);
    const lostFocusToWindowRef = React.useRef(false);
    const contentId = React.useId();

    const hasDescription = description != null && description !== false && description !== '';
    const hasStringDescription = typeof description === 'string' && description.length > 0;
    const isPopupOpen = isOpen && hasDescription;

    // Once open, the popup stays mounted until its exit animation ends.
    const [isPopupMounted, setIsPopupMounted] = React.useState(false);
    if (isPopupOpen && !isPopupMounted) {
        setIsPopupMounted(true);
    }
    const handlePopupElementChange = React.useCallback((element: HTMLDivElement | null) => {
        popupRef.current = element;
        if (!element) setIsPopupMounted(false);
    }, []);

    // Without asChild the trigger is a button VTooltip renders itself. When it wraps only an icon, it has no
    // text of its own, so it takes its name from a string description. Classify static JSX trees first so
    // text, images, and inline SVGs avoid synchronous DOM queries on mount and re-render.
    const staticNameStatus: StaticNameStatus =
        asChild || !hasStringDescription ? 'named' : classifyStaticAccessibleName(children);
    const [measuredHasName, setMeasuredHasName] = React.useState(true);
    const ownTriggerHasText = staticNameStatus === 'unknown' ? measuredHasName : staticNameStatus === 'named';

    const setOpen = (next: boolean) => {
        if (next === requestedOpenRef.current) return;
        // A controlled parent may refuse the change, so its state stays the reference.
        if (!isControlled) {
            requestedOpenRef.current = next;
            setUncontrolledOpen(next);
        }
        onOpenChange?.(next);
    };

    const handleOpen = () => {
        if (requestedOpenRef.current || isWindowSuppressed) return;
        document.dispatchEvent(new CustomEvent(RADIX_TOOLTIP_OPEN_EVENT));
        setOpen(true);
    };

    const handleClose = () => setOpen(false);

    const releasePointer = React.useCallback(() => {
        isPointerDownRef.current = false;
        document.removeEventListener('pointerup', releasePointer);
        document.removeEventListener('pointercancel', releasePointer);
    }, []);
    React.useEffect(() => releasePointer, [releasePointer]);

    // The same trigger events as the Radix trigger. Pointer entry is read from pointermove, never from mouseenter:
    // browsers also send mouseenter after a tap, which would open the tooltip with nothing to close it.
    const triggerHandlers = {
        onPointerMove: (event: React.PointerEvent) => {
            if (event.pointerType === 'touch' || hasPointerMoveOpenedRef.current) return;
            // Opens once per visit, so moving after a click does not reopen the tooltip.
            hasPointerMoveOpenedRef.current = true;
            handleOpen();
        },
        onPointerLeave: () => {
            hasPointerMoveOpenedRef.current = false;
            // Once on the page, the popup closes itself, after giving the pointer the chance to reach it.
            if (!popupRef.current) handleClose();
        },
        onPointerDown: () => {
            handleClose();
            isPointerDownRef.current = true;
            document.addEventListener('pointerup', releasePointer);
            document.addEventListener('pointercancel', releasePointer);
        },
        onFocus: () => {
            const isWindowReturning = lostFocusToWindowRef.current;
            lostFocusToWindowRef.current = false;
            if (!isPointerDownRef.current && !isWindowReturning) handleOpen();
        },
        onBlur: (event: React.FocusEvent) => {
            // The focused element stays active when the window loses focus, and is focused again on return.
            lostFocusToWindowRef.current = document.activeElement === event.target;
            handleClose();
        },
        onClick: handleClose,
    };

    const triggerState = isPopupOpen ? 'instant-open' : 'closed';

    const existingDescribedBy =
        isPopupOpen && asChild && React.isValidElement<{ 'aria-describedby'?: string }>(children)
            ? children.props['aria-describedby']
            : undefined;
    const describedByProp = isPopupOpen
        ? { 'aria-describedby': concatAriaDescribedby(existingDescribedBy, contentId) }
        : undefined;

    return (
        <>
            {/* A tooltip alone does not make its trigger clickable: a trigger of its own (not `asChild`) keeps the
                cursor around it (a pointer in a clickable row, the arrow elsewhere). */}
            {asChild ? (
                <Slot
                    ref={triggerRef}
                    className="cursor-pointer"
                    data-state={triggerState}
                    {...triggerHandlers}
                    {...describedByProp}
                >
                    {children}
                </Slot>
            ) : (
                <button
                    ref={triggerRef as React.RefObject<HTMLButtonElement | null>}
                    type="button"
                    className="cursor-[inherit]"
                    data-state={triggerState}
                    aria-label={!ownTriggerHasText && hasStringDescription ? description : undefined}
                    {...triggerHandlers}
                    {...describedByProp}
                >
                    {children}
                </button>
            )}
            {staticNameStatus === 'unknown' ? (
                <UnknownTriggerNameProbe triggerRef={triggerRef} deps={children} onResult={setMeasuredHasName} />
            ) : null}
            {hasDescription && (isPopupOpen || isPopupMounted) ? (
                <VTooltipPopup
                    triggerRef={triggerRef}
                    contentId={contentId}
                    open={isPopupOpen}
                    placement={placement}
                    className={cn(`px-3 py-1.5 max-w-${size} text-${size}`, className)}
                    description={description}
                    onClose={handleClose}
                    onElementChange={handlePopupElementChange}
                />
            ) : null}
        </>
    );
}
export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
