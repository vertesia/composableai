import { type Collection, getContentTypeRefId } from '@vertesia/common';
import { useToast } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { DocumentSearchResults, DocumentSearchResultsWithDropZone } from '../objects/DocumentSearchResults';
import { defaultCollectionLayout } from '../objects/layout/defaultLayouts';
import type { TypeRegistry } from '../types/TypeRegistry.js';
import { useTypeRegistry } from '../types/TypeRegistryProvider.js';

interface BrowseCollectionViewProps {
    collection: Collection;
    /** Extra actions in the list's toolbar (a count), as in `DocumentSearchResults`. */
    toolbarActions?: React.ReactNode;
    /** The bar of a multiple selection, floating at the bottom of the list, as in `DocumentSearchResults`. */
    selectionBar?: React.ReactNode;
}

/**
 * The objects of a collection, in the objects list (`DocumentSearchResults`), with the collection's table layout:
 * its own, else its type's, else a default one. A static collection accepts dropped files, added to it once uploaded.
 * Needs a `DocumentSearchProvider` for the collection (`collectionId`).
 */
export function BrowseCollectionView({ collection, toolbarActions, selectionBar }: BrowseCollectionViewProps) {
    const { t } = useUITranslation();
    const toast = useToast();
    const { client } = useUserSession();
    const { registry: typeRegistry } = useTypeRegistry();

    const onUploadDone = async (objectIds: string[]) => {
        if (objectIds.length > 0) {
            await client.store.collections.addMembers(collection.id, objectIds).catch((err) => {
                toast({
                    title: t('store.failedToAddObjects'),
                    description: err.message,
                    status: 'error',
                });
            });
        }
    };
    const tableLayout = getTableLayout(collection, typeRegistry);
    return collection.dynamic ? (
        <DocumentSearchResults layout={tableLayout} toolbarActions={toolbarActions} selectionBar={selectionBar} />
    ) : (
        <DocumentSearchResultsWithDropZone
            onUploadDone={onUploadDone}
            layout={tableLayout}
            toolbarActions={toolbarActions}
            selectionBar={selectionBar}
        />
    );
}

function getTableLayout(collection: Collection, typeRegistry?: TypeRegistry | undefined) {
    let table_layout = collection.table_layout;
    if (table_layout && table_layout.length > 0) {
        return table_layout;
    }
    if (collection.type && typeRegistry) {
        table_layout = typeRegistry?.getTypeLayout(getContentTypeRefId(collection.type));
    }
    if (table_layout && table_layout.length > 0) {
        return table_layout;
    } else {
        return defaultCollectionLayout;
    }
}
