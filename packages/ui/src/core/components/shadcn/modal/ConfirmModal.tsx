import { useUITranslation } from '@vertesia/ui/i18n';
import { TriangleAlert } from 'lucide-react';
import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { FormItem } from '../../FormItem';
import { Button } from '../button';
import { Input } from '../input';
import { Modal, ModalFooter, ModalTitle } from './dialog';

interface ConfirmModalProps {
    title: string;
    content: string | React.ReactNode;
    /**
     * Called when the user confirms. When it returns a promise, the modal shows the confirm button
     * loading and ignores further confirms until the promise settles. Cancel, Escape and the close
     * button stay available meanwhile, so an action that never settles cannot trap the user: they
     * close the modal (through `onCancel`) without stopping the action. Errors are the caller's to
     * report: a rejection only ends the pending state.
     */
    onConfirm: () => unknown;
    onCancel: () => void;
    isOpen: boolean;
    /** Shows the action in flight when the caller tracks it itself; behaves as a pending `onConfirm`. */
    isLoading?: boolean;
    /**
     * When set, the user must type this exact value into a confirmation input
     * before the Confirm button is enabled. Use for destructive, irreversible
     * actions (e.g. typing a principal's email before deleting their access).
     * Matching ignores leading/trailing whitespace but is case-sensitive.
     */
    confirmationValue?: string;
    /**
     * Label rendered above the confirmation input. Recommended whenever
     * `confirmationValue` is set so the user knows what to type. Ignored when
     * `confirmationValue` is not set.
     */
    confirmationLabel?: React.ReactNode;
    /** Placeholder for the confirmation input. Ignored when `confirmationValue` is not set. */
    confirmationPlaceholder?: string;
    /** Hides the close button at the top: Cancel, Escape and a click outside still close the modal. */
    noCloseButton?: boolean;
}

export function ConfirmModal({
    title,
    content,
    onConfirm,
    onCancel,
    isOpen,
    isLoading,
    confirmationValue,
    confirmationLabel,
    confirmationPlaceholder,
    noCloseButton,
}: ConfirmModalProps) {
    const { t } = useUITranslation();
    const cancelButtonRef = useRef(null);
    const [typedValue, setTypedValue] = useState('');
    const [isPending, setIsPending] = useState(false);
    // Set synchronously, so a second click before the re-render cannot start the action twice.
    const pendingRef = useRef(false);
    // Counts confirms and closes: an action that settles after the modal closed no longer changes it.
    const attemptRef = useRef(0);

    // Clear the typed confirmation when the modal closes so a stale (possibly
    // matching) value can never carry into the next time it is opened. An action still in flight
    // does not hold the next opening either.
    useEffect(() => {
        if (!isOpen) {
            setTypedValue('');
            attemptRef.current++;
            pendingRef.current = false;
            setIsPending(false);
        }
    }, [isOpen]);

    const requiresConfirmation = !!confirmationValue;
    const isConfirmed = !confirmationValue || typedValue.trim() === confirmationValue.trim();

    const isBusy = !!isLoading || isPending;

    const handleConfirm = () => {
        if (!isConfirmed || isBusy || pendingRef.current) return;
        const result = onConfirm();
        if (!(result instanceof Promise)) return;
        const attempt = ++attemptRef.current;
        pendingRef.current = true;
        setIsPending(true);
        const settled = () => {
            if (attemptRef.current !== attempt) return;
            pendingRef.current = false;
            setIsPending(false);
        };
        // Both outcomes end the pending state; a rejection is the caller's to report, never unhandled here.
        result.then(settled, settled);
    };

    return (
        <Modal isOpen={isOpen} onClose={onCancel} noCloseButton={noCloseButton}>
            <div className="sm:flex sm:items-start">
                <div className="mx-auto flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-destructive sm:mx-0 sm:h-10 sm:w-10">
                    <TriangleAlert className="size-6 text-destructive" aria-hidden="true" />
                </div>
                <div className="mt-3 text-center sm:ms-4 sm:mt-0 sm:text-start">
                    <ModalTitle className="leading-6" show>
                        {title}
                    </ModalTitle>
                    <div className="mt-2">
                        <div className="prose dark:prose-invert text-sm text-muted">{content}</div>
                    </div>
                </div>
            </div>
            {requiresConfirmation && (
                <div className="text-start">
                    <FormItem label={confirmationLabel ?? confirmationPlaceholder}>
                        <Input
                            autoFocus
                            value={typedValue}
                            onChange={setTypedValue}
                            placeholder={confirmationPlaceholder}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleConfirm();
                                }
                            }}
                        />
                    </FormItem>
                </div>
            )}
            {/* Cancel, then the action, as in every modal. */}
            <ModalFooter align="right">
                <Button variant="outline" onClick={onCancel} ref={cancelButtonRef}>
                    {t('modal.cancel')}
                </Button>
                <Button variant="destructive" onClick={handleConfirm} isLoading={isBusy} disabled={!isConfirmed}>
                    {t('modal.confirm')}
                </Button>
            </ModalFooter>
        </Modal>
    );
}
