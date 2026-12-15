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

interface TooltipPopoverProps {
    description?: ReactNode;
    children: ReactNode;
    size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
    placement?: 'top' | 'right' | 'bottom' | 'left';
    className?: string;
    asChild?: boolean;
}
export function VTooltip({
    description,
    children,
    size = 'sm',
    placement = 'top',
    className,
    asChild,
}: TooltipPopoverProps) {
    const [open, setOpen] = React.useState(false);
    const suppressRef = React.useRef(false);
    const triggerRef = React.useRef<HTMLButtonElement>(null);
    // Without asChild the trigger is a button VTooltip renders itself. When it wraps only an icon, it has no
    // text of its own, so it takes its name from a string description.
    const [ownTriggerHasText, setOwnTriggerHasText] = React.useState(true);
    React.useLayoutEffect(() => {
        const trigger = triggerRef.current;
        if (asChild || !trigger) return;
        // Text, an image's alt, a labelled element or an SVG title already name the trigger.
        const named =
            !!trigger.textContent?.trim() || !!trigger.querySelector('[alt]:not([alt=""]), [aria-label], title');
        setOwnTriggerHasText(named);
    });

    React.useEffect(() => {
        const suppress = () => {
            setOpen(false);
            suppressRef.current = true;
            requestAnimationFrame(() => {
                suppressRef.current = false;
            });
        };
        window.addEventListener('blur', suppress);
        document.addEventListener('visibilitychange', suppress);
        return () => {
            window.removeEventListener('blur', suppress);
            document.removeEventListener('visibilitychange', suppress);
        };
    }, []);

    return (
        <TooltipProvider delayDuration={0}>
            <Tooltip
                open={open}
                onOpenChange={(v) => {
                    if (!suppressRef.current) setOpen(v);
                }}
            >
                {/* A tooltip alone does not make its trigger clickable: a trigger of its own (not `asChild`) keeps the
                    cursor around it (a pointer in a clickable row, the arrow elsewhere). */}
                {asChild ? (
                    <TooltipTrigger ref={triggerRef} className="cursor-pointer" asChild>
                        {children}
                    </TooltipTrigger>
                ) : (
                    <TooltipTrigger
                        ref={triggerRef}
                        type="button"
                        className="cursor-[inherit]"
                        aria-label={!ownTriggerHasText && typeof description === 'string' ? description : undefined}
                    >
                        {children}
                    </TooltipTrigger>
                )}
                {/* No description, no popup: an empty bubble would show on hover. */}
                {description != null && description !== false && description !== '' && (
                    <TooltipContent
                        side={placement}
                        className={`max-w-${size} ${className ?? ''}`.trim()}
                        // A press on the trigger is not "outside" the tooltip: the trigger closes it itself, unless
                        // its handlers prevent that to keep the tooltip open (a copy button turning "Copy" into
                        // "Copied!").
                        onPointerDownOutside={(event) => {
                            if (event.target instanceof Node && triggerRef.current?.contains(event.target)) {
                                event.preventDefault();
                            }
                        }}
                    >
                        {description}
                    </TooltipContent>
                )}
            </Tooltip>
        </TooltipProvider>
    );
}
export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
