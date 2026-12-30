import type { CollectionItem } from '@vertesia/common';
import { useToast } from '@vertesia/ui/core';
import { i18nInstance, NAMESPACE, useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { FolderPlus } from 'lucide-react';
import { useCallback, useState } from 'react';
import { CollectionPicker, CreateCollectionModal } from '../../../collections';
import { useObjectsActionCallback } from '../ObjectsActionHooks';
import type { ActionComponentTypeProps, ObjectsActionParams, ObjectsActionSpec } from '../ObjectsActionSpec';

/**
 * Adds the selected objects to a collection: the list of the project's collections opens under the button that ran
 * the action, a pick adds them; "+ Create collection" at its bottom opens the creation dialog, and the objects go to
 * the new collection. A failure shows in the list, which stays open.
 */
export function AddToCollectionActionComponent({ action, objectIds }: ActionComponentTypeProps) {
    const { t } = useUITranslation();
    const toast = useToast();
    const { client } = useUserSession();
    const [anchor, setAnchor] = useState<HTMLElement>();
    const [open, setOpen] = useState(false);
    const [creating, setCreating] = useState(false);
    const [busyId, setBusyId] = useState<string>();
    const [failed, setFailed] = useState(false);

    const callback = useCallback(
        (params: ObjectsActionParams) => {
            if (objectIds.length > 0) {
                setAnchor(params.anchor);
                setFailed(false);
                setOpen(true);
            }
            return Promise.resolve(true);
        },
        [objectIds],
    );
    useObjectsActionCallback(action.id, callback);

    const added = () =>
        toast({
            title: t('store.actions.addToCollectionSuccess'),
            status: 'success',
            description: t('store.actions.addToCollectionSuccessDesc', { count: objectIds.length }),
            duration: 3000,
        });

    const pick = async (collection: CollectionItem) => {
        if (busyId) return;
        setBusyId(collection.id);
        setFailed(false);
        try {
            await client.store.collections.addMembers(collection.id, objectIds);
            added();
            setOpen(false);
        } catch (err: unknown) {
            console.error('Adding objects to the collection failed', err);
            setFailed(true);
        } finally {
            setBusyId(undefined);
        }
    };

    // The dialog has closed when the new collection comes: a failure to add to it is a toast.
    const addToCreated = async (collectionId: string) => {
        try {
            await client.store.collections.addMembers(collectionId, objectIds);
            added();
        } catch (err: unknown) {
            console.error('Adding objects to the new collection failed', err);
            toast({
                title: t('store.actions.addToCollectionFailure'),
                description: t('store.actions.addToCollectionFailureDesc'),
                status: 'error',
                duration: 5000,
            });
        }
    };

    return (
        <>
            <CollectionPicker
                open={open}
                onOpenChange={setOpen}
                anchor={anchor}
                onSelect={(collection) => void pick(collection)}
                onCreate={() => {
                    setOpen(false);
                    setCreating(true);
                }}
                busyId={busyId}
                error={failed ? t('store.actions.addToCollectionFailureDesc') : undefined}
            />
            {creating && (
                <CreateCollectionModal
                    isOpen
                    onClose={() => setCreating(false)}
                    onCreated={(collectionId) => void addToCreated(collectionId)}
                />
            )}
        </>
    );
}

// Read when shown, so the texts follow the language.
const t = i18nInstance.getFixedT(null, NAMESPACE);
export const AddToCollectionAction: ObjectsActionSpec = {
    icon: FolderPlus,
    id: 'addToCollection',
    get name() {
        return t('store.actions.addToCollection');
    },
    get description() {
        return t('store.actions.addToCollectionDesc');
    },
    confirm: false,
    component: AddToCollectionActionComponent,
};
