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
    onConfirm: () => void;
    onCancel: () => void;
    isOpen: boolean;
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
}: ConfirmModalProps) {
    const { t } = useUITranslation();
    const cancelButtonRef = useRef(null);
    const [typedValue, setTypedValue] = useState('');

    // Clear the typed confirmation when the modal closes so a stale (possibly
    // matching) value can never carry into the next time it is opened.
    useEffect(() => {
        if (!isOpen) {
            setTypedValue('');
        }
    }, [isOpen]);

    const requiresConfirmation = !!confirmationValue;
    const isConfirmed = !confirmationValue || typedValue.trim() === confirmationValue.trim();

    const handleConfirm = () => {
        if (!isConfirmed || isLoading) return;
        onConfirm();
    };

    return (
        <Modal isOpen={isOpen} onClose={onCancel} description="Confirm Modal">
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
                <Button variant="destructive" onClick={handleConfirm} isLoading={isLoading} disabled={!isConfirmed}>
                    {t('modal.confirm')}
                </Button>
            </ModalFooter>
        </Modal>
    );
}
