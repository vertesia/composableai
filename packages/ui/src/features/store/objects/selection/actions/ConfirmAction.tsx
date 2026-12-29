import { ConfirmModal, MessageBox } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useCallback, useState } from 'react';
import { type ObjectsActionCallback, useObjectsActionCallback } from '../ObjectsActionHooks';
import type { ObjectsActionParams, ObjectsActionSpec } from '../ObjectsActionSpec';

interface ObjectsActionComponentProps {
    action: ObjectsActionSpec;
    callback: ObjectsActionCallback;
    /** Consequence of the action that is easy to miss, shown under the confirmation text. */
    warning?: string;
    children?: React.ReactNode;
}
/**
 * Generic implementation of an action component.
 * The action component is not the one which is clicked by the user, but the one that is registering the action callback.
 * @param param0
 * @returns
 */
export default function ConfirmAction({ action, callback, warning, children }: ObjectsActionComponentProps) {
    const { t } = useUITranslation();
    const [showConfirmModal, setShowConfirmModal] = useState(false);
    const confirmationText = action.confirmationText || `Are you sure you want to ${action.name}?`;

    const _callback = useCallback(
        (params: ObjectsActionParams) => {
            if (action.confirm) {
                setShowConfirmModal(true);
                return Promise.resolve(true);
            } else {
                return callback(params);
            }
        },
        [action.confirm, callback],
    );

    const ctx = useObjectsActionCallback(action.id, _callback);

    const onConfirm = () => {
        setShowConfirmModal(false);
        void callback({ ...ctx.params, action });
    };

    return (
        <>
            {children}
            <ConfirmModal
                onConfirm={onConfirm}
                onCancel={() => setShowConfirmModal(false)}
                title={t('store.actions.areYouSure')}
                content={
                    warning ? (
                        <>
                            <p>{confirmationText}</p>
                            <MessageBox status="warning" className="not-prose">
                                {warning}
                            </MessageBox>
                        </>
                    ) : (
                        confirmationText
                    )
                }
                isOpen={showConfirmModal}
            />
        </>
    );
}
