import { Button, Modal, ModalBody, ModalFooter, ModalTitle } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import SignInWithProviderButton from './SignInWithProviderButton';

interface SignInModalProps {
    isOpen: boolean;
    onClose: () => void;
}
export default function SignInModal({ isOpen, onClose }: SignInModalProps) {
    const { t } = useUITranslation();
    return (
        <Modal isOpen={isOpen} onClose={onClose}>
            <ModalTitle>{t('login.signIn')}</ModalTitle>
            <ModalBody className="flex flex-col gap-2">
                <SignInWithProviderButton provider="google" />
                <SignInWithProviderButton provider="github" />
                <SignInWithProviderButton provider="microsoft" />
            </ModalBody>
            <ModalFooter align="right">
                <Button variant="ghost" onClick={onClose}>
                    {t('modal.cancel')}
                </Button>
            </ModalFooter>
        </Modal>
    );
}
