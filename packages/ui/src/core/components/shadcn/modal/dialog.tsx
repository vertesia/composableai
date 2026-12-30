import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useUITranslation } from '@vertesia/ui/i18n';
import { X } from 'lucide-react';
import * as React from 'react';
import { createContext, useContext } from 'react';
import { usePortalContainer } from '../../../hooks/PortalContainerProvider';
import { isEscapeForContent, isInDialogPopup, leaveEscapeToContent, useReturnFocus } from '../../libs/dialogBehavior';
import { cn } from '../../libs/utils';
import { VisuallyHidden } from '../../libs/visuallyHidden';
import { Button, ButtonSizeProvider } from '../button';
import { TabLinksContext } from '../tabsLinkScope';

interface ModalProps {
    children: React.ReactNode | React.ReactNode[];
    isOpen: boolean;
    onClose: () => void;
    description?: string;
    /** Without a close button, a modal with `disableCloseOnClickOutside` does not close on Escape either. */
    noCloseButton?: boolean;
    overlayClassName?: string;
    className?: string;
    allowOverflow?: boolean;
    /** A click outside does not close the modal. Escape does what the close button does. */
    disableCloseOnClickOutside?: boolean;
    size?: 'sm' | 'md' | 'lg' | 'xl' | 'full';
    action?: React.ReactNode;
}
const ModalContext = createContext<boolean>(false);
export function useIsInModal() {
    return !!useContext(ModalContext);
}
export function ModalContextProvider({ children }: { children: React.ReactNode }) {
    return <ModalContext.Provider value={true}>{children}</ModalContext.Provider>;
}

export function Modal({
    className,
    children,
    isOpen,
    onClose,
    description,
    noCloseButton = false,
    overlayClassName,
    allowOverflow = false,
    disableCloseOnClickOutside = false,
    size = 'md',
    action,
}: ModalProps) {
    const { t } = useUITranslation();
    const returnFocus = useReturnFocus(isOpen);
    function getSizeClasses() {
        switch (size) {
            case 'sm':
                return 'max-w-[20vw]';
            case 'md':
                return 'max-w-[60vw] lg:max-w-[40vw]';
            case 'lg':
                return 'max-w-[80vw] md:max-w-[60vw]';
            case 'xl':
                return 'max-w-[95vw] lg:max-w-[80vw]';
            case 'full':
                return 'h-[calc(100vh-2rem)] max-w-[calc(100vw-2rem)]';
            default:
                return 'max-w-[60vw] lg:max-w-[40vw]';
        }
    }

    return (
        <Dialog
            open={isOpen}
            onOpenChange={(open) => {
                if (!open) onClose();
            }}
        >
            {allowOverflow && <DialogOverlay className="z-50 fixed inset-0 bg-black/80" />}
            <DialogContent
                overlayClassName={overlayClassName}
                onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    returnFocus();
                }}
                onEscapeKeyDown={(event) => {
                    if ((disableCloseOnClickOutside && noCloseButton) || isEscapeForContent(event)) {
                        leaveEscapeToContent(event);
                    }
                }}
                onInteractOutside={(event) => {
                    if (disableCloseOnClickOutside || isInDialogPopup(event)) event.preventDefault();
                }}
                className={cn(
                    // The modal spaces its parts (title, body, footer): they bring no margin of their own.
                    'min-h-20 gap-6 p-6',
                    // Never taller than the screen: the title and the footer stay in view, the body scrolls (a modal
                    // without ModalBody scrolls as a whole).
                    'flex max-h-[calc(100dvh-2rem)] flex-col overflow-y-auto',
                    // rtl-ok: symmetric centering — left-[50%] + translate-x-[-50%] works in both LTR and RTL
                    'fixed left-[50%] top-[50%] z-50 w-full translate-x-[-50%] translate-y-[-50%] border bg-background shadow-lg duration-200 sm:rounded-lg',
                    getSizeClasses(),
                    className,
                )}
            >
                {/* Only a real description is announced; Radix links it only while one is mounted. */}
                {description && <DialogDescription className="sr-only">{description}</DialogDescription>}
                <ModalContextProvider>
                    <TabLinksContext.Provider value={false}>{children}</TabLinksContext.Provider>
                </ModalContextProvider>
                {/* After the content in the DOM, though shown in the corner: the focus a modal gets on opening goes to
                    its content (a field), not to the close button. No tooltip: it would open with that focus. */}
                {/* Centred on the title's line (the padding, 1.5rem, plus half the title's line, minus half the button). */}
                <div className="top-4.5 inset-e-4.5 absolute">
                    <div className="flex gap-2">
                        {action && action}
                        {!noCloseButton && (
                            <DialogClose asChild>
                                <Button variant="ghost" aria-label={t('modal.close')} className="aspect-square px-0">
                                    <X className="size-4" />
                                </Button>
                            </DialogClose>
                        )}
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}

export const ModalTitle = ({
    children,
    show = true,
    className,
    description,
    showDivider = false,
    ...props
}: React.HTMLAttributes<HTMLHeadingElement> & { show?: boolean; description?: string; showDivider?: boolean }) => {
    if (!show) {
        return (
            <VisuallyHidden>
                <DialogTitle>{children}</DialogTitle>
                {description && <DialogDescription>{description}</DialogDescription>}
            </VisuallyHidden>
        );
    }
    return (
        <DialogTitle
            className={cn(
                showDivider ? 'border-b pb-4' : '',
                // pe-10: clear of the close button, in the corner.
                'shrink-0 pe-10 text-lg font-semibold leading-6 tracking-tight',
                className,
            )}
            {...props}
        >
            {children}
            {description && (
                <DialogDescription className="mt-1 text-sm !font-normal text-muted">{description}</DialogDescription>
            )}
        </DialogTitle>
    );
};

export const ModalBody = ({ children, className, ...props }: React.HTMLAttributes<HTMLDivElement>) => {
    return (
        // Takes the height the title and the footer leave, and scrolls past it. -m-1.5 p-1.5: room for the focus rings of
        // fields at its edges (a ring and its offset, 4 px), which the scrolling box would cut, without moving its
        // content.
        <div className={cn('-m-1.5 min-h-0 flex-1 overflow-y-auto p-1.5 text-sm', className)} {...props}>
            {children}
        </div>
    );
};

interface ModalFooterProps extends React.HTMLAttributes<HTMLDivElement> {
    align?: 'left' | 'right' | 'center';
    children: React.ReactNode | React.ReactNode[];
    className?: string;
}

export const ModalFooter = ({ align = 'right', children, className, ...props }: ModalFooterProps) => {
    const alignClass = {
        left: 'justify-start',
        center: 'justify-center',
        right: 'justify-end',
    };
    return (
        <div
            className={cn(
                // A line across the modal above the actions (-mx-6 reaches its edges, past its padding), as far above
                // them as the modal's padding below (pt-6). Cancel, then the main action, at the end; a secondary
                // destructive action goes alone at the start (`me-auto`).
                '-mx-6 flex shrink-0 items-center gap-2 border-t px-6 pt-6',
                alignClass[align],
                className,
            )}
            {...props}
        >
            {/* The footer's buttons are as big as the page header's (a button's own size still wins). */}
            <ButtonSizeProvider size="lg">{children}</ButtonSizeProvider>
        </div>
    );
};

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogPortal = DialogPrimitive.Portal;
const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
    React.ElementRef<typeof DialogPrimitive.Overlay>,
    React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
    <DialogPrimitive.Overlay
        ref={ref}
        className={cn(
            'fixed inset-0 z-50 bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
            className,
        )}
        {...props}
    />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

const DialogContent = React.forwardRef<
    React.ElementRef<typeof DialogPrimitive.Content>,
    React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { overlayClassName?: string }
>(({ className, children, overlayClassName, ...props }, ref) => {
    const container = usePortalContainer();
    return (
        <DialogPortal container={container}>
            <DialogOverlay className={overlayClassName} />
            <DialogPrimitive.Content
                ref={ref}
                className={cn(
                    // It fades and zooms in, from its place: no slide (a slide from the corner moved it across the screen).
                    // rtl-ok: symmetric centering — left-[50%]/translate-x-[-50%] are mirror-safe
                    'fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] border bg-background shadow-lg duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 sm:rounded-lg',
                    className,
                )}
                {...props}
            >
                {children}
            </DialogPrimitive.Content>
        </DialogPortal>
    );
});
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogDescription = React.forwardRef<
    React.ElementRef<typeof DialogPrimitive.Description>,
    React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
    <DialogPrimitive.Description ref={ref} className={cn('text-sm text-muted', className)} {...props} />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

const DialogTitle = React.forwardRef<
    React.ElementRef<typeof DialogPrimitive.Title>,
    React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
    <DialogPrimitive.Title
        ref={ref}
        className={cn('text-lg font-semibold leading-none tracking-tight', className)}
        {...props}
    />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

export {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogOverlay,
    DialogPortal,
    DialogTitle,
    DialogTrigger,
};
