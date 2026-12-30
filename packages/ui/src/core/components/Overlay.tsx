import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useUITranslation } from '@vertesia/ui/i18n';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import { cloneElement, isValidElement, type ReactNode, useState } from 'react';

import { isEscapeForContent, leaveEscapeToContent } from './libs/dialogBehavior';
import { cn } from './libs/utils';
import { VisuallyHidden } from './libs/visuallyHidden';
import { Button } from './shadcn/button';

interface OverlayProps {
    /** Opens the overlay. A single button is the trigger itself; anything else is put in a button. */
    children: ReactNode;
    /** The name of the overlay, for assistive technology. */
    'aria-label'?: string;
    overlayContent: ReactNode;
    className?: string;
    overlayClassName?: string;
    position?: 'left' | 'right' | 'top' | 'bottom' | 'center';
    width?: string;
    height?: string;
    showCloseButton?: boolean;
    closeButtonTooltip?: string;
    onOpen?: () => void;
    onClose?: () => void;
    triggerClassName?: string;
    backdropClassName?: string;
    animationConfig?: {
        type?: 'spring' | 'tween';
        stiffness?: number;
        damping?: number;
        duration?: number;
    };
}
export function Overlay({
    children,
    'aria-label': ariaLabel,
    overlayContent,
    className = '',
    overlayClassName = '',
    position = 'right',
    width,
    height,
    showCloseButton = true,
    onOpen,
    onClose,
    triggerClassName = '',
    backdropClassName = '',
    animationConfig = { type: 'spring', stiffness: 300, damping: 30 },
}: Readonly<OverlayProps>) {
    const { t } = useUITranslation();
    const [isOpen, setIsOpen] = useState(false);
    const button =
        isValidElement<{ className?: string }>(children) && (children.type === Button || children.type === 'button')
            ? children
            : undefined;

    const handleOpenChange = (open: boolean) => {
        setIsOpen(open);
        if (open) onOpen?.();
        else onClose?.();
    };

    const animationProps = getAnimationProps(position);
    const positionClasses = getPositionClasses(position, width, height);

    return (
        <DialogPrimitive.Root open={isOpen} onOpenChange={handleOpenChange}>
            <div className={`flex items-center justify-center w-full ${className}`}>
                <DialogPrimitive.Trigger asChild>
                    {button ? (
                        cloneElement(button, { className: cn(button.props.className, triggerClassName) })
                    ) : (
                        <Button
                            variant="unstyled"
                            size="none"
                            className={`w-full align-left cursor-pointer ${triggerClassName}`}
                        >
                            {children}
                        </Button>
                    )}
                </DialogPrimitive.Trigger>
                {isOpen && (
                    <div className={`z-45 fixed inset-0 bg-black/50 ${backdropClassName}`}>
                        <DialogPrimitive.Content
                            asChild
                            aria-describedby={undefined}
                            onEscapeKeyDown={(event) => {
                                if (isEscapeForContent(event)) leaveEscapeToContent(event);
                            }}
                            onInteractOutside={(event) => event.preventDefault()}
                        >
                            <motion.div
                                {...animationProps}
                                transition={animationConfig}
                                className={`${positionClasses} ${overlayClassName}`}
                            >
                                <VisuallyHidden>
                                    <DialogPrimitive.Title>{ariaLabel ?? t('panel.label')}</DialogPrimitive.Title>
                                </VisuallyHidden>
                                {showCloseButton && (
                                    <div className="absolute top-2 inset-e-2 z-10">
                                        <DialogPrimitive.Close asChild>
                                            <Button variant="primary" aria-label={t('panel.close')}>
                                                <X />
                                            </Button>
                                        </DialogPrimitive.Close>
                                    </div>
                                )}
                                <div className={showCloseButton ? 'mt-8' : ''}>{overlayContent}</div>
                            </motion.div>
                        </DialogPrimitive.Content>
                    </div>
                )}
            </div>
        </DialogPrimitive.Root>
    );
}

function getAnimationProps(position: string) {
    switch (position) {
        case 'left':
            return { initial: { x: '-100%' }, animate: { x: 0 }, exit: { x: '-100%' } };
        case 'right':
            return { initial: { x: '100%' }, animate: { x: 0 }, exit: { x: '100%' } };
        case 'top':
            return { initial: { y: '-100%' }, animate: { y: 0 }, exit: { y: '-100%' } };
        case 'bottom':
            return { initial: { y: '100%' }, animate: { y: 0 }, exit: { y: '100%' } };
        case 'center':
            return {
                initial: { opacity: 0, scale: 0.8 },
                animate: { opacity: 1, scale: 1 },
                exit: { opacity: 0, scale: 0.8 },
            };
        default:
            return { initial: { x: '100%' }, animate: { x: 0 }, exit: { x: '100%' } };
    }
}

function getPositionClasses(position: string, width?: string, height?: string) {
    const baseClasses = 'fixed bg-background text-foreground shadow-lg p-4 relative';

    // `position` is a PHYSICAL prop ('left' | 'right' | 'top' | 'bottom' |
    // 'center'), and the framer-motion animation x/y values above use physical
    // axes, so the matching CSS positioning is intentionally physical too.
    // Callers that want logical (start/end) behavior should choose 'left' or
    // 'right' based on the active direction (see AppLayout.tsx for the
    // pattern).
    switch (position) {
        case 'left':
            // rtl-ok: physical position prop -> physical CSS
            return `${baseClasses} left-0 top-[var(--header-height)] h-full ${width || 'w-80'}`;
        case 'right':
            // rtl-ok: physical position prop -> physical CSS
            return `${baseClasses} right-0 top-[var(--header-height)] h-full ${width || 'w-80'}`;
        case 'top':
            return `${baseClasses} top-[var(--header-height)] start-0 end-0 ${height || 'h-80'}`;
        case 'bottom':
            return `${baseClasses} bottom-0 start-0 end-0 ${height || 'h-80'}`;
        case 'center':
            // rtl-ok: symmetric centering — paired with -translate-x-1/2 which works the same way in both directions
            return `${baseClasses} top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 ${width || 'w-96'} ${height || 'max-h-96'}`;
        default:
            // rtl-ok: physical default
            return `${baseClasses} right-0 top-[var(--header-height)] h-full ${width || 'w-80'}`;
    }
}
