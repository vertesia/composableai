import { ConfirmModal, useToast } from '@vertesia/ui/core';
import { i18nInstance, NAMESPACE, useUITranslation } from '@vertesia/ui/i18n';
import { useNavigate } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
import { Trash2 } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useDocumentSearch } from '../../search/DocumentSearchContext';
import { useObjectsActionCallback, useObjectsActionContext } from '../ObjectsActionHooks';
import type { ActionComponentTypeProps, ObjectsActionSpec } from '../ObjectsActionSpec';

export function DeleteObjectsActionComponent({ action, objectIds, children }: ActionComponentTypeProps) {
    const { t } = useUITranslation();
    const ctx = useObjectsActionContext();

    const toast = useToast();
    const { client } = useUserSession();
    const search = useDocumentSearch();
    const navigate = useNavigate();

    const [showConfirm, setShowConfirm] = useState(false);

    const count = objectIds?.length ?? 0;
    const type = ctx.params?.type?.name;

    // Register the action trigger; opening the confirm modal is the action "callback".
    const openConfirm = useCallback(() => {
        setShowConfirm(true);
        return Promise.resolve(true);
    }, []);
    useObjectsActionCallback(action.id, openConfirm);

    const handleDelete = useCallback(() => {
        setShowConfirm(false);
        if (!objectIds?.length) {
            toast({
                status: 'error',
                title: t('store.actions.noObjectsSelected'),
                description: t('store.actions.pleaseSelectObjectsToDelete'),
                duration: 3000,
            });
            return Promise.resolve(false);
        }

        return client.store.objects
            .delete(objectIds)
            .then((result) => {
                toast({
                    status: 'success',
                    title: t('view.deletedObjects', { count: result.deleted }),
                    duration: 2000,
                });
                if (result.failed.length > 0) {
                    toast({
                        status: 'warning',
                        title: t('store.actions.objectsNotDeleted', { count: result.failed.length }),
                        duration: 3000,
                    });
                }

                if (search) {
                    // we are in the objects table view
                    ctx.params?.selection?.removeAll();
                    const facets = JSON.parse(JSON.stringify(search.facets));
                    if (objectIds.length === facets._value.total) {
                        search.resetFacets();
                    }
                    // Drop the deleted rows before refetching. The search index applies deletes out
                    // of band, so the refetch below can still return them; without this they come
                    // back and stay until the user refreshes by hand.
                    const failed = new Set(result.failed);
                    search.removeDeletedObjects(objectIds.filter((id) => !failed.has(id)));
                    search.search();
                } else {
                    // we are in the object view
                    // go back to the parent
                    navigate('/objects');
                }
            })
            .catch((err) => {
                toast({
                    status: 'error',
                    title: t('store.actions.errorDeletingObjects'),
                    description: err.message,
                    duration: 5000,
                });
            });
    }, [
        client.store.objects.delete,
        ctx.params?.selection?.removeAll,
        navigate,
        objectIds,
        search,
        search?.facets,
        search?.resetFacets,
        search?.search,
        t,
        toast,
    ]);

    return (
        <>
            {children}
            <ConfirmModal
                isOpen={showConfirm}
                title={
                    type
                        ? t('store.actions.deleteTypedObjectsTitle', { count, type })
                        : t('store.actions.deleteObjectsTitle', { count })
                }
                content={
                    <div>
                        <p>
                            {type
                                ? t('store.actions.deleteTypedObjectsConfirm', { count, type })
                                : t('store.actions.deleteObjectsConfirm', { count })}
                        </p>
                        <p>
                            <span className="text-destructive">{t('store.actions.cannotBeUndone')}</span>
                        </p>
                    </div>
                }
                onConfirm={handleDelete}
                onCancel={() => setShowConfirm(false)}
                confirmationValue="delete"
                confirmationLabel={t('store.actions.typeToConfirmDelete')}
                // i18n-ok: the word to type, the same in each language
                confirmationPlaceholder="delete"
            />
        </>
    );
}

// Read when shown, so the texts follow the language.
const t = i18nInstance.getFixedT(null, NAMESPACE);
export const DeleteObjectsAction: ObjectsActionSpec = {
    icon: Trash2,
    id: 'delete',
    get name() {
        return t('store.actions.delete');
    },
    get description() {
        return t('store.actions.deleteTheSelectedObjects');
    },
    confirm: true,
    get confirmationText() {
        return t('store.actions.confirmDeleteAll');
    },
    component: DeleteObjectsActionComponent,
    destructive: true,
};

export const DeleteObjectsFromCollectionsAction: ObjectsActionSpec = {
    icon: Trash2,
    id: 'deleteFromCollections',
    get name() {
        return t('store.actions.deleteObjects');
    },
    get description() {
        return t('store.actions.deleteTheSelectedObjects');
    },
    confirm: true,
    get confirmationText() {
        return t('store.actions.confirmDeleteSelected');
    },
    component: DeleteObjectsActionComponent,
    destructive: true,
};
