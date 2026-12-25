import { autoUpdate, computePosition, flip, offset, type Placement, shift } from '@floating-ui/dom';
import { Slot } from '@radix-ui/react-slot';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import type { ReactNode } from 'react';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { usePortalContainer } from '../../hooks/PortalContainerProvider';
import { cn } from '../libs/utils';

const TooltipProvider: typeof TooltipPrimitive.Provider = TooltipPrimitive.Provider;

const Tooltip: typeof TooltipPrimitive.Root = TooltipPrimitive.Root;

const TooltipTrigger: typeof TooltipPrimitive.Trigger = TooltipPrimitive.Trigger;

const TOOLTIP_CONTENT_BASE_CLASS = cn(
    'max-w-[90vw]',
    // rtl-ok: Radix data-side values are physical popper sides; slide direction follows the side.
    'z-50 overflow-hidden rounded-md bg-tooltips border border-border px-3 py-1.5 text-xs animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
);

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
                className={cn(TOOLTIP_CONTENT_BASE_CLASS, className)}
                {...props}
            />
        </TooltipPrimitive.Portal>
    );
});
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

interface ActiveTooltipEntry {
    close: () => void;
}

const activeTooltips = new Set<ActiveTooltipEntry>();
let isWindowSuppressed = false;
let suppressRafId: number | null = null;
let isPointerDown = false;
let nextTooltipId = 0;

function clearPointerDown() {
    isPointerDown = false;
}

function markPointerDown() {
    isPointerDown = true;
    if (typeof document !== 'undefined') {
        document.addEventListener('pointerup', clearPointerDown, { once: true });
    }
}

function handleWindowSuppression() {
    isWindowSuppressed = true;
    for (const entry of activeTooltips) {
        entry.close();
    }
    if (typeof requestAnimationFrame === 'function') {
        if (suppressRafId !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(suppressRafId);
        }
        suppressRafId = requestAnimationFrame(() => {
            isWindowSuppressed = false;
            suppressRafId = null;
        });
    } else {
        isWindowSuppressed = false;
    }
}

function handleGlobalKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
        for (const entry of activeTooltips) {
            entry.close();
        }
    }
}

function registerOpenTooltip(entry: ActiveTooltipEntry): () => void {
    // Keep at most one VTooltip open at a time, matching Radix tooltip coordination.
    for (const other of activeTooltips) {
        if (other !== entry) {
            other.close();
        }
    }
    if (activeTooltips.size === 0 && typeof window !== 'undefined' && typeof document !== 'undefined') {
        window.addEventListener('blur', handleWindowSuppression);
        document.addEventListener('visibilitychange', handleWindowSuppression);
        document.addEventListener('keydown', handleGlobalKeyDown);
    }
    activeTooltips.add(entry);
    return () => {
        activeTooltips.delete(entry);
        if (activeTooltips.size === 0 && typeof window !== 'undefined' && typeof document !== 'undefined') {
            window.removeEventListener('blur', handleWindowSuppression);
            document.removeEventListener('visibilitychange', handleWindowSuppression);
            document.removeEventListener('keydown', handleGlobalKeyDown);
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

interface VTooltipPortalProps {
    triggerRef: React.RefObject<HTMLElement | null>;
    popupRef: React.MutableRefObject<HTMLDivElement | null>;
    placement: Placement;
    size: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
    className?: string;
    contentId: string;
    description: ReactNode;
    onClose: () => void;
    onPointerLeave: (event: React.PointerEvent<HTMLDivElement>) => void;
    onMouseLeave: (event: React.MouseEvent<HTMLDivElement>) => void;
}

function VTooltipPortal({
    triggerRef,
    popupRef,
    placement,
    size,
    className,
    contentId,
    description,
    onClose,
    onPointerLeave,
    onMouseLeave,
}: VTooltipPortalProps) {
    const container = usePortalContainer();
    const [floatingEl, setFloatingEl] = React.useState<HTMLDivElement | null>(null);
    const onCloseRef = React.useRef(onClose);
    onCloseRef.current = onClose;

    const setRefs = React.useCallback(
        (node: HTMLDivElement | null) => {
            popupRef.current = node;
            setFloatingEl(node);
        },
        [popupRef],
    );

    // Subscribe to the shared window blur / visibilitychange / Escape coordinator only while open.
    React.useEffect(() => {
        return registerOpenTooltip({
            close: () => onCloseRef.current(),
        });
    }, []);

    React.useLayoutEffect(() => {
        const triggerEl = triggerRef.current;
        if (!triggerEl || !floatingEl) return;
        let cancelled = false;

        const update = () => {
            void computePosition(triggerEl, floatingEl, {
                strategy: 'fixed',
                placement,
                middleware: [offset(4), flip(), shift({ padding: 8 })],
            }).then(({ x, y, placement: resolvedPlacement }) => {
                if (cancelled) return;
                floatingEl.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
                floatingEl.dataset.side = resolvedPlacement.split('-')[0];
            });
        };

        const cleanupAutoUpdate = autoUpdate(triggerEl, floatingEl, update);
        return () => {
            cancelled = true;
            cleanupAutoUpdate();
        };
    }, [triggerRef, floatingEl, placement]);

    if (typeof document === 'undefined') return null;
    const portalTarget = container ?? document.body;

    return createPortal(
        <div
            ref={setRefs}
            id={contentId}
            role="tooltip"
            data-state="instant-open"
            data-side={placement}
            onPointerLeave={onPointerLeave}
            onMouseLeave={onMouseLeave}
            style={{
                position: 'fixed',
                left: 0,
                top: 0,
                zIndex: 100,
            }}
            className={cn(TOOLTIP_CONTENT_BASE_CLASS, `px-3 py-1.5 max-w-${size} text-${size}`, className)}
        >
            {description}
        </div>,
        portalTarget,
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
    const triggerRef = React.useRef<HTMLElement | null>(null);
    const popupRef = React.useRef<HTMLDivElement | null>(null);
    const contentIdRef = React.useRef<string | undefined>(undefined);

    const hasDescription = description != null && description !== false && description !== '';
    const hasStringDescription = typeof description === 'string' && description.length > 0;
    const isPopupVisible = isOpen && hasDescription;

    if (isPopupVisible && !contentIdRef.current) {
        contentIdRef.current = `vtooltip-${++nextTooltipId}`;
    }

    // Without asChild the trigger is a button VTooltip renders itself. When it wraps only an icon, it has no
    // text of its own, so it takes its name from a string description. Classify static JSX trees first so
    // text, images, and inline SVGs avoid synchronous DOM queries on mount and re-render.
    const staticNameStatus: StaticNameStatus =
        asChild || !hasStringDescription ? 'named' : classifyStaticAccessibleName(children);
    const [measuredHasName, setMeasuredHasName] = React.useState(true);
    const ownTriggerHasText = staticNameStatus === 'unknown' ? measuredHasName : staticNameStatus === 'named';

    const setOpen = (next: boolean) => {
        if (!isControlled) {
            setUncontrolledOpen(next);
        }
        onOpenChange?.(next);
    };

    const openIfAllowed = () => {
        if (hasDescription && !isWindowSuppressed && !isOpen) {
            setOpen(true);
        }
    };

    const handlePointerEnter = (event: React.PointerEvent) => {
        if (event.pointerType === 'touch') return;
        openIfAllowed();
    };

    const handleMouseEnter = () => {
        openIfAllowed();
    };

    const handlePointerDown = () => {
        if (isOpen) {
            setOpen(false);
        }
        markPointerDown();
    };

    const handleFocus = () => {
        if (!isPointerDown) {
            openIfAllowed();
        }
    };

    const handleTriggerLeave = isOpen
        ? (event: React.PointerEvent | React.MouseEvent) => {
              const related = event.relatedTarget;
              if (related instanceof Node && popupRef.current?.contains(related)) return;
              setOpen(false);
          }
        : undefined;

    const handlePopupLeave = (event: React.PointerEvent | React.MouseEvent) => {
        const related = event.relatedTarget;
        if (related instanceof Node && triggerRef.current?.contains(related)) return;
        setOpen(false);
    };

    const handleClose = () => setOpen(false);

    const triggerState = isPopupVisible ? 'instant-open' : 'closed';

    const existingDescribedBy =
        isPopupVisible && asChild && React.isValidElement<{ 'aria-describedby'?: string }>(children)
            ? children.props['aria-describedby']
            : undefined;
    const describedByProp = isPopupVisible
        ? { 'aria-describedby': concatAriaDescribedby(existingDescribedBy, contentIdRef.current) }
        : undefined;

    const openOnlyHandlers = isOpen
        ? {
              onPointerLeave: handleTriggerLeave,
              onMouseLeave: handleTriggerLeave,
              onBlur: handleClose,
              onClick: handleClose,
          }
        : undefined;

    return (
        <>
            {asChild ? (
                <Slot
                    ref={triggerRef}
                    className="cursor-pointer"
                    data-state={triggerState}
                    onPointerEnter={handlePointerEnter}
                    onPointerMove={handlePointerEnter}
                    onMouseEnter={handleMouseEnter}
                    onPointerDown={handlePointerDown}
                    onFocus={handleFocus}
                    {...openOnlyHandlers}
                    {...describedByProp}
                >
                    {children}
                </Slot>
            ) : (
                <button
                    ref={triggerRef as React.RefObject<HTMLButtonElement | null>}
                    type="button"
                    className="cursor-pointer"
                    data-state={triggerState}
                    aria-label={!ownTriggerHasText && hasStringDescription ? description : undefined}
                    onPointerEnter={handlePointerEnter}
                    onPointerMove={handlePointerEnter}
                    onMouseEnter={handleMouseEnter}
                    onPointerDown={handlePointerDown}
                    onFocus={handleFocus}
                    {...openOnlyHandlers}
                    {...describedByProp}
                >
                    {children}
                </button>
            )}
            {staticNameStatus === 'unknown' ? (
                <UnknownTriggerNameProbe triggerRef={triggerRef} deps={children} onResult={setMeasuredHasName} />
            ) : null}
            {isPopupVisible && contentIdRef.current ? (
                <VTooltipPortal
                    triggerRef={triggerRef}
                    popupRef={popupRef}
                    placement={placement}
                    size={size}
                    className={className}
                    contentId={contentIdRef.current}
                    description={description}
                    onClose={handleClose}
                    onPointerLeave={handlePopupLeave}
                    onMouseLeave={handlePopupLeave}
                />
            ) : null}
        </>
    );
}
export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
