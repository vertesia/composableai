import { Button, Modal, ModalBody, ModalFooter, ModalTitle } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { type ReactNode, useState } from 'react';

export enum ExportTypes {
    CSV = 'CSV',
    JSON = 'JSON',
}

interface ExportPropertiesModalProps {
    isExporting: boolean;
    isOpen: boolean;
    /** Called with the format and whether to export all objects; with nothing when cancelled. */
    onClose: (exportType?: string | null | undefined, exportAll?: boolean) => void;
    /** Hide the choice of objects when the caller can only export an explicit selection. */
    allowExportAll?: boolean;
    /**
     * Where it opens, which says what "all" exports: an object's page (the object, or it and its child objects) or a
     * list (its selected objects, or all the objects its search finds). A list by default.
     */
    scope?: 'object' | 'list';
    /** How many objects are selected in a list; with none, only "all" is offered. */
    selectedCount?: number;
}

/**
 * Exports the properties of objects: which ones, named for where it opens, and the format, both chosen by default
 * (the selection or the object, CSV), then Export in the footer, which shows the export running.
 */
export function ExportPropertiesModal({
    isExporting,
    isOpen,
    onClose,
    allowExportAll = true,
    scope = 'list',
    selectedCount,
}: ExportPropertiesModalProps) {
    const { t } = useUITranslation();
    return (
        <Modal onClose={() => onClose(undefined)} isOpen={isOpen}>
            <ModalTitle>{t('store.actions.exportProperties')}</ModalTitle>
            {/* Inside the modal, so each opening starts from the defaults. */}
            <ExportPropertiesForm
                isExporting={isExporting}
                onClose={onClose}
                allowExportAll={allowExportAll}
                scope={scope}
                selectedCount={selectedCount}
            />
        </Modal>
    );
}

type Subject = 'selected' | 'all';

function ExportPropertiesForm({
    isExporting,
    onClose,
    allowExportAll,
    scope,
    selectedCount,
}: Omit<ExportPropertiesModalProps, 'isOpen'> & { allowExportAll: boolean; scope: 'object' | 'list' }) {
    const { t } = useUITranslation();
    // A list with nothing selected can only export all of it.
    const canExportSelected = scope === 'object' || selectedCount !== 0;
    const [subject, setSubject] = useState<Subject>(canExportSelected ? 'selected' : 'all');
    const [format, setFormat] = useState<string>(ExportTypes.CSV);

    const subjects: { value: Subject; label: string }[] =
        scope === 'object'
            ? [
                  { value: 'selected', label: t('store.export.thisObject') },
                  { value: 'all', label: t('store.export.thisObjectAndChildren') },
              ]
            : [
                  ...(canExportSelected
                      ? [
                            {
                                value: 'selected' as const,
                                label: t('store.export.selectedObjects', { count: selectedCount ?? 0 }),
                            },
                        ]
                      : []),
                  { value: 'all', label: t('store.export.allMatchingObjects') },
              ];

    return (
        <>
            <ModalBody>
                <div className="flex flex-col gap-6">
                    {allowExportAll && (
                        <ChoiceGroup legend={t('store.export.objects')}>
                            {subjects.map((option) => (
                                <Choice
                                    key={option.value}
                                    name="export-objects"
                                    checked={subject === option.value}
                                    disabled={isExporting}
                                    onChange={() => setSubject(option.value)}
                                >
                                    {option.label}
                                </Choice>
                            ))}
                        </ChoiceGroup>
                    )}
                    <ChoiceGroup legend={t('store.export.format')}>
                        {Object.values(ExportTypes).map((type) => (
                            <Choice
                                key={type}
                                name="export-format"
                                checked={format === type}
                                disabled={isExporting}
                                onChange={() => setFormat(type)}
                            >
                                {type}
                            </Choice>
                        ))}
                    </ChoiceGroup>
                </div>
            </ModalBody>
            <ModalFooter>
                <Button variant="outline" onClick={() => onClose(undefined)} disabled={isExporting}>
                    {t('modal.cancel')}
                </Button>
                <Button isLoading={isExporting} onClick={() => onClose(format, allowExportAll && subject === 'all')}>
                    {t('store.actions.exportProperties')}
                </Button>
            </ModalFooter>
        </>
    );
}

/** A group of choices under its legend. */
function ChoiceGroup({ legend, children }: { legend: string; children: ReactNode }) {
    return (
        <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">{legend}</legend>
            {children}
        </fieldset>
    );
}

/** One choice: a radio button and its label. */
function Choice({
    name,
    checked,
    disabled,
    onChange,
    children,
}: {
    name: string;
    checked: boolean;
    disabled: boolean;
    onChange: () => void;
    children: ReactNode;
}) {
    return (
        <label className="flex cursor-pointer items-center gap-3 text-sm has-disabled:cursor-not-allowed">
            <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} />
            {children}
        </label>
    );
}
