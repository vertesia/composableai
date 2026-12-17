import {
    Button,
    FormItem,
    Input,
    Modal,
    ModalBody,
    ModalFooter,
    ModalTitle,
    RadioGroup,
    RadioGroupAdapter,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useEffect, useMemo, useState } from 'react';

export interface SaveVersionConfirmModalProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: (createVersion: boolean, versionLabel?: string) => Promise<void>;
    isLoading: boolean;
    uploadedFileName?: string; // Add this to show when an uploaded file is being used
    /** The changes replace the content file, e.g. an edited image: defaults to a new version, as an upload does. */
    replacesContent?: boolean;
}

// Define option type and adapter for RadioGroup
interface SaveOptionType {
    id: string;
    label: string;
    description: string;
}

class SaveOptionAdapter extends RadioGroupAdapter<SaveOptionType> {
    idOf(item: SaveOptionType): string {
        return item.id;
    }
    labelOf(item: SaveOptionType): string {
        return item.label;
    }
    descriptionOf(item: SaveOptionType): React.ReactNode {
        return item.description;
    }
    selectedClassName(_item: SaveOptionType): string {
        return 'border-3 border-primary';
    }
}

export function SaveVersionConfirmModal({
    isOpen,
    onClose,
    onConfirm,
    isLoading,
    uploadedFileName,
    replacesContent,
}: SaveVersionConfirmModalProps) {
    const { t } = useUITranslation();
    const withFile = !!uploadedFileName || !!replacesContent;
    const saveOptions: SaveOptionType[] = useMemo(
        () => [
            {
                id: 'update',
                label: t('modal.saveVersion.updateCurrent'),
                description: withFile
                    ? t('modal.saveVersion.updateWithFileDescription')
                    : t('modal.saveVersion.updateDescription'),
            },
            {
                id: 'new-version',
                label: t('modal.saveVersion.createNew'),
                description: withFile
                    ? t('modal.saveVersion.createWithFileDescription')
                    : t('modal.saveVersion.createDescription'),
            },
        ],
        [t, withFile],
    );

    // Default to "create new version" when replacing a file, "update current version" when editing properties
    const defaultOption = withFile ? saveOptions[1] : saveOptions[0];
    const [selectedOption, setSelectedOption] = useState<SaveOptionType | undefined>(defaultOption);
    const [versionLabel, setVersionLabel] = useState('');
    const optionAdapter = new SaveOptionAdapter();

    // Reset to default when modal opens or uploadedFileName changes
    useEffect(() => {
        if (isOpen) {
            setSelectedOption(defaultOption);
            setVersionLabel('');
        }
    }, [defaultOption, isOpen]);

    const createVersion = selectedOption?.id === 'new-version';

    const handleOptionChange = (option: SaveOptionType) => {
        setSelectedOption(option);
    };

    const handleConfirm = async () => {
        await onConfirm(createVersion, createVersion ? versionLabel : undefined);
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} className="sm:max-w-md">
            <ModalTitle>{t('modal.saveChanges')}</ModalTitle>
            <ModalBody>
                <div className="space-y-4">
                    {uploadedFileName && (
                        <div className="mb-4 p-3 bg-info rounded-md">
                            <p className="text-sm text-info font-medium">
                                {t('modal.saveVersion.replaceFile')}{' '}
                                <span className="font-bold">{uploadedFileName}</span>
                            </p>
                        </div>
                    )}
                    <p className="text-sm text-mixer-muted/5">{t('modal.saveVersion.howToSave')}</p>

                    <RadioGroup
                        adapter={optionAdapter}
                        options={saveOptions}
                        selected={selectedOption}
                        onSelect={handleOptionChange}
                    />

                    {createVersion && (
                        <FormItem
                            label={t('modal.saveVersion.versionLabel')}
                            description={t('modal.saveVersion.versionLabelDescription')}
                            className="mt-3 ps-8"
                        >
                            <Input
                                value={versionLabel}
                                onChange={setVersionLabel}
                                placeholder={t('modal.saveVersion.versionLabelPlaceholder')}
                                className="w-full"
                            />
                        </FormItem>
                    )}
                </div>
            </ModalBody>
            <ModalFooter>
                <Button variant="secondary" onClick={onClose} disabled={isLoading}>
                    {t('modal.cancel')}
                </Button>
                <Button variant="primary" onClick={handleConfirm} isLoading={isLoading}>
                    {t('modal.save')}
                </Button>
            </ModalFooter>
        </Modal>
    );
}
