import { useToast } from '@vertesia/ui/core';
import { i18nInstance, NAMESPACE, Trans, useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { Shapes } from 'lucide-react';
import { useCallback, useState } from 'react';
import { SelectContentTypeModal } from '../../../types';
import { useObjectsActionCallback } from '../ObjectsActionHooks';
import type { ActionComponentTypeProps, ObjectsActionSpec } from '../ObjectsActionSpec';

export function ChangeTypeActionComponent({ action, objectIds, children }: ActionComponentTypeProps) {
    const { t, i18n } = useUITranslation();
    const { store } = useUserSession();
    const toast = useToast();
    const [isOpen, setOpen] = useState(false);
    const callback = useCallback(() => {
        setOpen(true);
        return Promise.resolve(true);
    }, []);

    useObjectsActionCallback(action.id, callback);

    const handleTypeSelect = (typeId?: string | null | undefined) => {
        // Close the modal
        setOpen(false);

        // If no selection was made
        if (typeId === undefined) {
            return;
        }

        // Execute the operation with the selected typeId
        store
            .runOperation({
                name: 'change_type',
                ids: objectIds,
                params: { typeId },
            })
            .then((r) => {
                toast({
                    status: 'success',
                    title: t('store.actions.changeType'),
                    description:
                        r.status === 'in_progress'
                            ? t('store.actions.changeTypeInProgress', { count: objectIds.length })
                            : t('store.actions.changeTypeCompleted', { count: objectIds.length }),
                    duration: 2000,
                });
            })
            .catch((err) => {
                toast({
                    status: 'error',
                    title: t('store.actions.errorChangingType'),
                    description: err.message,
                    duration: 5000,
                });
            });
    };

    return (
        <div>
            {children}
            <SelectContentTypeModal
                isOpen={isOpen}
                onClose={handleTypeSelect}
                title={t('store.actions.changeContentType')}
                confirmLabel={t('store.actions.changeType')}
            >
                <p className="pt-2 text-xs">
                    <Trans
                        i18n={i18n}
                        t={t}
                        i18nKey="store.actions.changeTypeNote"
                        values={{ event: 'change_type' }}
                        components={{ code: <code /> }}
                    />
                </p>
            </SelectContentTypeModal>
        </div>
    );
}

// Read when shown, so the texts follow the language.
const t = i18nInstance.getFixedT(null, NAMESPACE);
export const ChangeTypeAction: ObjectsActionSpec = {
    icon: Shapes,
    id: 'changeType',
    get name() {
        return t('store.actions.changeContentType');
    },
    get description() {
        return t('store.actions.changeContentTypeDesc');
    },
    confirm: false,
    component: ChangeTypeActionComponent,
};
