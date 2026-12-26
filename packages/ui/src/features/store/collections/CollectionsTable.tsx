import type { CollectionItem } from '@vertesia/common';
import {
    Button,
    ConfirmModal,
    EmptyCollection,
    ErrorBox,
    errorMessage,
    MessageBox,
    Table,
    TBody,
    TR,
    useFetch,
    useToast,
    VTooltip,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { NavLink } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
import { FolderClosed, Search, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import dayjs from '../../../core/utils/dayjs.js';
import { CreateCollectionModal } from './CreateCollection';

export function CollectionsTable() {
    const { client } = useUserSession();
    const toast = useToast();
    const { t } = useUITranslation();
    const [collectionToDelete, setCollectionToDelete] = useState<CollectionItem | undefined>();
    const [isLoading, setIsLoading] = useState(true);
    const [isOpen, setOpen] = useState(false);

    const { data: collections, error, refetch } = useFetch(() => client.store.collections.search({}), []);

    // Update loading state when data is fetched
    useEffect(() => {
        if (collections || error) {
            setIsLoading(false);
        }
    }, [collections, error]);

    if (error) {
        return <ErrorBox title={t('store.collectionFetchFailed')}>{errorMessage(error)}</ErrorBox>;
    }

    const deleteCollection = async () => {
        if (!collectionToDelete) return;

        try {
            await client.store.collections.delete(collectionToDelete.id);
            toast({
                title: t('store.collectionDeleted'),
                status: 'success',
                duration: 3000,
            });
            void refetch();
        } catch (err: unknown) {
            console.error('Failed to delete collection:', err);
            toast({
                title: t('store.failedToDeleteCollection'),
                description: errorMessage(err),
                status: 'error',
                duration: 5000,
            });
        } finally {
            setCollectionToDelete(undefined);
        }
    };

    return (
        <>
            {collections &&
                (collections.length > 0 ? (
                    <Table className="w-full">
                        <thead>
                            <tr>
                                <th>{t('type.name')}</th>
                                <th>{t('type.type')}</th>
                                <th>{t('store.created')}</th>
                                <th></th>
                            </tr>
                        </thead>
                        <TBody columns={4} isLoading={isLoading}>
                            {collections.map((c) => {
                                return (
                                    <TR key={c.id}>
                                        <td>
                                            <div className="flex items-center gap-2">
                                                <CollectionIcon isDynamic={c.dynamic} />
                                                <NavLink href={`/collections/${c.id}`}>{c.name}</NavLink>
                                            </div>
                                        </td>
                                        <td>{c.type?.name || '-'}</td>
                                        <td>{dayjs(c.created_at).fromNow()}</td>
                                        <td className="text-end">
                                            <Button
                                                variant="destructive"
                                                size="sm"
                                                onClick={() => setCollectionToDelete(c)}
                                            >
                                                <Trash2 className="size-4" />
                                            </Button>
                                        </td>
                                    </TR>
                                );
                            })}
                        </TBody>
                    </Table>
                ) : (
                    <EmptyCollection
                        title={t('store.noCollections')}
                        buttonLabel={t('store.newCollections')}
                        onClick={() => setOpen(true)}
                    >
                        {t('store.getStartedCollections')}
                    </EmptyCollection>
                ))}

            <CreateCollectionModal isOpen={isOpen} onClose={() => setOpen(false)} />

            {collectionToDelete && (
                <ConfirmModal
                    isOpen
                    title={t('store.deleteCollection')}
                    content={
                        <>
                            <p>{t('store.areYouSureDeleteCollection')}</p>
                            {/* Only a static collection gives its members permissions: a dynamic one is a saved query. */}
                            {!collectionToDelete.dynamic && (
                                <MessageBox status="warning" className="not-prose">
                                    {t('store.deleteCollectionAccessWarning')}
                                </MessageBox>
                            )}
                        </>
                    }
                    onConfirm={deleteCollection}
                    onCancel={() => setCollectionToDelete(undefined)}
                />
            )}
        </>
    );
}

export function CollectionIcon({ isDynamic }: { isDynamic: boolean }) {
    const { t } = useUITranslation();
    const tooltipText = isDynamic ? t('store.dynamicCollection') : t('store.staticCollection');
    const icon = isDynamic ? <Search className="size-5" /> : <FolderClosed className="size-5" />;

    return (
        <VTooltip description={tooltipText} className="me-2">
            {icon}
        </VTooltip>
    );
}
