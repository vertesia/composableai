import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Slot } from '@radix-ui/react-slot';
import type { JSX } from 'react';
import * as React from 'react';
import { usePortalContainer } from '../../hooks/PortalContainerProvider';
import { cn } from '../libs/utils';

export interface PopoverContextValue {
    open: boolean;
    setOpen: React.Dispatch<React.SetStateAction<boolean>>;
    hover: boolean;
    click: boolean;
}
export const PopoverContext = React.createContext<PopoverContextValue | null>(null);

interface PopoverProps {
    /** Opened at first; the popover then opens and closes by itself, and follows a change of this value. */
    _open?: boolean;
    /** Open or closed, decided by the caller (with `onOpenChange`); overrides `_open`. */
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    hover?: boolean;
    click?: boolean;
    modal?: boolean;
    children?: React.ReactNode;
}
const Popover = ({
    hover = false,
    click = false,
    modal,
    children,
    _open,
    open: controlledOpen,
    onOpenChange,
}: PopoverProps): JSX.Element => {
    const [ownOpen, setOwnOpen] = React.useState(_open || false);
    // `_open` changed by the owner (e.g. to close the popover after an action) is followed, not only read on
    // the first render.
    const [lastOpenProp, setLastOpenProp] = React.useState(_open);
    if (_open !== lastOpenProp) {
        setLastOpenProp(_open);
        if (_open !== undefined) setOwnOpen(_open);
    }
    const open = controlledOpen ?? ownOpen;
    // Hover and click triggers set it through the context: its own state, or the caller's when it decides.
    const setOpen: React.Dispatch<React.SetStateAction<boolean>> =
        controlledOpen === undefined
            ? setOwnOpen
            : (next) => onOpenChange?.(typeof next === 'function' ? next(controlledOpen) : next);

    const handleOpenChange = (open: boolean) => {
        setOwnOpen(open);
        if (onOpenChange) {
            onOpenChange(open);
        }
    };

    return (
        <PopoverContext.Provider value={{ open, setOpen, hover, click }}>
            <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange} modal={modal}>
                {children}
            </PopoverPrimitive.Root>
        </PopoverContext.Provider>
    );
};

function handleHover(
    hover: boolean = false,
    setOpen: React.Dispatch<React.SetStateAction<boolean>> = () => {},
    type: 'enter' | 'leave',
) {
    if (hover) {
        setOpen(type === 'enter');
    }
}

interface HoverTriggerProps extends React.HTMLAttributes<HTMLElement> {
    /** Returns true when it has handled the click, which then does not toggle the popover. */
    interceptClick: (event: React.MouseEvent<HTMLElement>) => boolean;
}

/**
 * Sits between the Radix trigger and the element it renders, to decide which clicks reach the Radix toggle.
 * Radix can also be told to skip a toggle with preventDefault, but that would break triggers that hold a link.
 */
const HoverTrigger = React.forwardRef<HTMLElement, HoverTriggerProps>(({ interceptClick, onClick, ...props }, ref) => (
    <Slot
        ref={ref}
        {...props}
        onClick={(event) => {
            if (!interceptClick(event)) onClick?.(event);
        }}
    />
));
HoverTrigger.displayName = 'HoverTrigger';

const PopoverTrigger = React.forwardRef<
    React.ElementRef<typeof PopoverPrimitive.Trigger>,
    React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Trigger>
>(({ children, ...props }, ref) => {
    const context = React.useContext(PopoverContext);
    // True from the moment the pointer enters the trigger until it leaves or clicks.
    const isFreshHoverRef = React.useRef(false);

    if (!context) {
        throw new Error('PopoverTrigger must be used within a Popover');
    }

    const { setOpen, hover, click } = context;

    // The hover has already opened the popover, so toggling on the click that follows would close it under the
    // pointer. Later clicks toggle, which lets a second tap close it, and so does the keyboard (detail is 0).
    const interceptClick = (event: React.MouseEvent<HTMLElement>) => {
        if (!isFreshHoverRef.current || event.detail === 0) return false;
        isFreshHoverRef.current = false;
        props.onClick?.(event as React.MouseEvent<HTMLButtonElement>);
        if (!event.defaultPrevented) setOpen(true);
        return true;
    };

    return (
        <PopoverPrimitive.Trigger
            ref={ref}
            asChild
            onMouseEnter={() => {
                isFreshHoverRef.current = hover;
                handleHover(hover, setOpen, 'enter');
            }}
            onMouseLeave={() => {
                isFreshHoverRef.current = false;
                handleHover(hover, setOpen, 'leave');
            }}
            onClick={() => {
                if (click) setOpen((prev) => !prev);
            }}
            {...props}
        >
            {hover ? <HoverTrigger interceptClick={interceptClick}>{children}</HoverTrigger> : children}
        </PopoverPrimitive.Trigger>
    );
});
PopoverTrigger.displayName = PopoverPrimitive.Trigger.displayName;

const PopoverAnchor = PopoverPrimitive.Anchor;
const PopoverContent = React.forwardRef<
    React.ElementRef<typeof PopoverPrimitive.Content>,
    React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(({ className, align = 'center', side = 'bottom', ...props }, ref) => {
    const context = React.useContext<PopoverContextValue | null>(PopoverContext);

    if (!context) {
        throw new Error('PopoverContent must be used within a Popover');
    }

    const { setOpen, hover } = context;
    const container = usePortalContainer();

    return (
        <PopoverPrimitive.Portal container={container}>
            <PopoverPrimitive.Content
                ref={ref}
                align={align}
                side={side}
                onMouseEnter={() => handleHover(hover, setOpen, 'enter')}
                onMouseLeave={() => handleHover(hover, setOpen, 'leave')}
                // onClick={() => {setOpen(false)}}
                className={cn(
                    'z-50 w-72 rounded-md border-popover bg-popover text-popover-foreground ring-1 ring-border shadow-md focus:outline-none animate-in',
                    // rtl-ok: Radix data-side values are physical popper sides; slide direction follows the side.
                    'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
                    className,
                )}
                {...props}
            />
        </PopoverPrimitive.Portal>
    );
});
PopoverContent.displayName = PopoverPrimitive.Content.displayName;

const PopoverClose = PopoverPrimitive.Close;
PopoverClose.displayName = PopoverPrimitive.Close.displayName;

export function usePopoverContext() {
    const ctx = React.useContext(PopoverContext);
    if (!ctx) throw new Error('usePopoverContext must be used within a Popover');
    return { ...ctx, close: () => ctx.setOpen(false) };
}

export { Popover, PopoverAnchor, PopoverClose, PopoverContent, PopoverTrigger };
