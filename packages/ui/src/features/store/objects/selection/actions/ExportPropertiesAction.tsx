import { useToast } from '@vertesia/ui/core';
import { i18nInstance, NAMESPACE, useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { FileDown } from 'lucide-react';
import { useCallback, useState } from 'react';
import { ExportPropertiesModal } from '../../ExportPropertiesModal';
import { useObjectsActionCallback } from '../ObjectsActionHooks';
import type { ActionComponentTypeProps, ObjectsActionSpec } from '../ObjectsActionSpec';

export function ExportPropertiesComponent({ action, objectIds }: ActionComponentTypeProps) {
    const { t } = useUITranslation();
    const { store } = useUserSession();
    const toast = useToast();
    const [isOpen, setOpen] = useState(false);
    const [isExporting, setIsExporting] = useState(false);
    const callback = useCallback(() => {
        setOpen(true);
        return Promise.resolve(true);
    }, []);

    const ctx = useObjectsActionCallback(action.id, callback);

    const onExportType = (exportType?: string | null | undefined, exportAll?: boolean) => {
        // Closed without exporting (Cancel, Escape, the cross): nothing to report.
        if (!exportType) {
            setOpen(false);
            return;
        }
        if (exportAll || objectIds.length > 0) {
            setIsExporting(true);

            const query = ctx.params?.search?.query || {};
            const search_objectIds = ctx.params?.search?.result?.value?.objects?.map((obj) => obj.id) || undefined;

            const getChildObjects = async (objectId: string) => {
                return store.objects
                    .list({
                        query: {
                            parent: objectId,
                        },
                    })
                    .then((response) => {
                        return response.map((obj) => obj.id);
                    });
            };

            const getObjectIds = async () => {
                if (exportAll) {
                    // If there is a vector search use that.
                    if (search_objectIds) {
                        return query.vector ? search_objectIds : [];
                    }
                    // Nothing is selected, export all objects.
                    if (objectIds.length === 0) {
                        return [];
                    }
                    // If there is no search, and 1 object is selected we are on the object page.
                    // Export all children of the object and the object itself.
                    return (await getChildObjects(objectIds[0])).concat(objectIds);
                } else {
                    return objectIds;
                }
            };

            const typeId = ctx.params?.type?.id ?? query.type;
            const table_layout = ctx.params?.type?.table_layout ?? undefined;

            void getObjectIds().then((Ids) => {
                // When exporting all, send search result if a vector search was used
                // otherwise send the query — always constrained to the current content type.
                store.objects
                    .exportProperties({
                        objectIds: Ids,
                        type: exportType,
                        query: exportAll && !query.vector ? { ...query, type: typeId } : { type: typeId },
                        table_layout: table_layout,
                    })
                    .then((response) => {
                        const data = new Blob([response.data], { type: response.type });

                        const url = window.URL.createObjectURL(data);
                        const a = document.createElement('a');
                        a.download = response.name;
                        a.href = url;
                        a.click();

                        toast({
                            status: 'success',
                            title: t('store.actions.exportProperties'),
                            description: exportAll
                                ? t('store.actions.exportAllCompleted')
                                : t('store.actions.exportCompleted', { count: objectIds.length }),
                            duration: 2000,
                        });
                    })
                    .catch((err) => {
                        toast({
                            status: 'error',
                            title: t('store.actions.errorExportProperties'),
                            description: err.message,
                            duration: 5000,
                        });
                    })
                    .finally(() => {
                        setIsExporting(false);
                        setOpen(false);
                    });
            });
        } else {
            setOpen(false);
            toast({
                status: 'error',
                title: t('store.actions.errorExportProperties'),
                description: t('store.actions.noObjectsToExport'),
                duration: 5000,
            });
        }
    };

    // Without a list's search (an object's page), "all" exports the object and its child objects (see getObjectIds).
    return (
        <ExportPropertiesModal
            isExporting={isExporting}
            isOpen={isOpen}
            onClose={onExportType}
            scope={ctx.params?.search ? 'list' : 'object'}
            selectedCount={objectIds.length}
        />
    );
}

// Read when shown, so the texts follow the language.
const t = i18nInstance.getFixedT(null, NAMESPACE);
export const ExportPropertiesAction: ObjectsActionSpec = {
    icon: FileDown,
    id: 'exportProperties',
    get name() {
        return t('store.actions.exportProperties');
    },
    get description() {
        return t('store.actions.exportAllObjectProperties');
    },
    confirm: false,
    component: ExportPropertiesComponent,
};
