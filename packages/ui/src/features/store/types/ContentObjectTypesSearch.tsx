import {
    Button,
    ConfirmModal,
    EmptyCollection,
    ErrorBox,
    SelectBox,
    useIntersectionObserver,
    useToast,
    VTooltip,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { ListBody, ListLayout, ListSearchField, ListToolbar } from '@vertesia/ui/layout';
import { useUserSession } from '@vertesia/ui/session';
import { X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ContentObjectTypesTable } from './ContentObjectTypesTable';
import { CreateOrUpdateTypeModal, type CreateOrUpdateTypePayload } from './CreateOrUpdateTypeModal';
import { useWatchSearchResult } from './search/ObjectTypeSearchContext';
import { useTypeRegistry } from './TypeRegistryProvider.js';

enum ChunkableOptions {
    true = 'Yes',
    false = 'No',
}

interface ContentObjectTypesSearchProps {
    isDirty?: boolean;
    /** Where the list reads (the project's types, the platform's, an app's), first in its toolbar. */
    source?: ReactNode;
}
export function ContentObjectTypesSearch({ isDirty = false, source }: ContentObjectTypesSearchProps) {
    const { store } = useUserSession();
    const { reload: reloadTypes } = useTypeRegistry();
    const { t } = useUITranslation();

    const toast = useToast();

    const [isReady, setIsReady] = useState(false);
    const { search, isLoading, error, objects, hasMore } = useWatchSearchResult();

    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [showBulkDelete, setShowBulkDelete] = useState(false);
    const [isBulkDeleting, setIsBulkDeleting] = useState(false);

    const selectedCount = selectedIds.length;
    const allVisibleSelected = !!objects && objects.length > 0 && objects.every((o) => selectedIds.includes(o.id));
    const selectedTypes = objects?.filter((o) => selectedIds.includes(o.id)) ?? [];

    const toggleOne = (id: string, checked: boolean) => {
        setSelectedIds((cur) => (checked ? (cur.includes(id) ? cur : [...cur, id]) : cur.filter((v) => v !== id)));
    };

    const toggleAll = (checked: boolean) => {
        setSelectedIds(checked && objects ? objects.map((o) => o.id) : []);
    };

    const handleBulkDelete = async () => {
        if (isBulkDeleting) return;
        setIsBulkDeleting(true);
        try {
            const results = await Promise.allSettled(selectedIds.map((id) => store.types.delete(id)));
            const failed = results.filter((r) => r.status === 'rejected').length;
            const succeeded = results.length - failed;
            setShowBulkDelete(false);
            setSelectedIds([]);
            reloadTypes();
            await search.search();
            if (failed === 0) {
                toast({
                    status: 'success',
                    title: t('store.actions.typeDeleted', { count: succeeded }),
                    duration: 3000,
                });
            } else {
                toast({
                    status: 'error',
                    title: t('store.actions.typeDeletePartial', { succeeded, failed }),
                    duration: 5000,
                });
            }
        } catch (err: unknown) {
            toast({
                status: 'error',
                title: t('store.actions.failedToDeleteTypes'),
                description: err instanceof Error ? err.message : undefined,
                duration: 5000,
            });
        } finally {
            setIsBulkDeleting(false);
        }
    };

    // The text typed, and the name searched: as every list, on Enter or the search button, not while typing.
    const [searchText, setSearchText] = useState('');
    const [searchTerm, setSearchTerm] = useState('');

    const loadMoreRef = useRef<HTMLDivElement>(null);
    useIntersectionObserver(
        loadMoreRef,
        () => {
            if (isReady && hasMore && !isLoading && !error) void search.loadMore();
        },
        { threshold: 0.1, deps: [isReady, hasMore, isLoading, error, search] },
    );

    const [chunkable, setChunkable] = useState<string | undefined>(undefined);
    const onChunkableChange = (data: string | undefined) => {
        setChunkable(data);
    };

    // One effect, so mounting searches once; it re-runs when the searched name or chunkable filter changes.
    useEffect(() => {
        search.query.name = searchTerm;
        search.query.chunkable = chunkable ? chunkable === 'Yes' : undefined;
        void search.search().finally(() => setIsReady(true));
    }, [searchTerm, chunkable, search]);

    useEffect(() => {
        if (isDirty && isReady) {
            search.search().then(() => setIsReady(true));
        }
    }, [isDirty, isReady, search]);

    const [showCreateModal, setShowCreateModal] = useState(false);
    const onOpenCreateModal = () => {
        setShowCreateModal(true);
    };

    const onCloseCreateModal = async (payload?: CreateOrUpdateTypePayload) => {
        if (!payload) {
            setShowCreateModal(false);
            return Promise.resolve();
        }
        return store.types
            .create(payload)
            .then(async () => {
                toast({
                    status: 'success',
                    title: t('store.typeCreated'),
                    duration: 2000,
                });
                reloadTypes();
                search.search().then(() => setIsReady(true));
            })
            .catch((err) => {
                toast({
                    status: 'error',
                    title: t('store.errorCreatingType'),
                    description: err.message,
                    duration: 5000,
                });
            });
    };

    return (
        // The lists' layout (as Objects): it owns the spacing of the toolbar and of the list under it.
        <ListLayout>
            <ListToolbar
                actions={
                    selectedCount > 0 && (
                        <>
                            <span className="text-sm font-medium whitespace-nowrap">
                                {t('store.actions.selectedCount', { n: selectedCount })}
                            </span>
                            <VTooltip description={t('store.actions.clearSelection')} asChild>
                                <Button
                                    variant="ghost"
                                    aria-label={t('store.actions.clearSelection')}
                                    onClick={() => setSelectedIds([])}
                                >
                                    <X className="size-4" />
                                </Button>
                            </VTooltip>
                            <Button
                                variant="destructive"
                                isDisabled={isBulkDeleting}
                                onClick={() => setShowBulkDelete(true)}
                            >
                                {isBulkDeleting ? t('store.actions.deleting') : t('store.actions.deleteSelected')}
                            </Button>
                        </>
                    )
                }
            >
                {source}
                <ListSearchField
                    value={searchText}
                    onChange={setSearchText}
                    onSubmit={() => setSearchTerm(searchText.trim())}
                    onClear={() => setSearchTerm('')}
                    placeholder={t('store.filterByName')}
                />
                <SelectBox
                    className="w-60"
                    isClearable
                    options={Object.values(ChunkableOptions)}
                    value={chunkable}
                    onChange={onChunkableChange}
                    placeholder={t('store.isChunkable')}
                />
            </ListToolbar>
            <ListBody>
                <div>
                    {error && !isLoading ? (
                        <ErrorBox
                            title={t('store.failedToFetchTypes')}
                            action={() => void search.search()}
                            actionLabel={t('agent.retry')}
                        >
                            {error.message}
                        </ErrorBox>
                    ) : !isLoading && objects?.length === 0 ? (
                        <EmptyCollection
                            title={t('store.noType')}
                            buttonLabel={t('store.createType')}
                            onClick={onOpenCreateModal}
                        >
                            {t('store.getStartedTypes')}
                        </EmptyCollection>
                    ) : (
                        <>
                            <ContentObjectTypesTable
                                objects={objects}
                                isLoading={isLoading}
                                onFilter={(field, value) => {
                                    if (field === 'name') {
                                        setSearchText(value);
                                        setSearchTerm(value);
                                    }
                                }}
                                selectedIds={selectedIds}
                                onToggleOne={toggleOne}
                                allSelected={allVisibleSelected}
                                onToggleAll={toggleAll}
                            />
                            <div ref={loadMoreRef} className="h-4 w-full" />
                        </>
                    )}
                    <CreateOrUpdateTypeModal
                        okLabel={t('store.create')}
                        title={t('store.createType')}
                        isOpen={showCreateModal}
                        onClose={onCloseCreateModal}
                    />
                    <ConfirmModal
                        isOpen={showBulkDelete}
                        title={t('store.actions.deleteType', { count: selectedCount })}
                        content={
                            <div>
                                <p>{t('store.actions.deleteTypeConfirm', { count: selectedCount })}</p>
                                {selectedTypes.length > 0 && (
                                    <>
                                        <div className="mt-2">{t('store.actions.affectedItems')}</div>
                                        <ul className="mt-1 max-h-40 overflow-y-auto rounded-md border p-2 text-sm">
                                            {selectedTypes.map((o) => (
                                                <li key={o.id} className="truncate py-0.5">
                                                    {o.name || o.id}
                                                </li>
                                            ))}
                                        </ul>
                                    </>
                                )}
                            </div>
                        }
                        onConfirm={handleBulkDelete}
                        onCancel={() => setShowBulkDelete(false)}
                        confirmationValue="delete"
                        confirmationLabel={t('store.actions.typeToConfirmDelete')}
                        // i18n-ok: the word to type, the same in each language
                        confirmationPlaceholder="delete"
                    />
                </div>
            </ListBody>
        </ListLayout>
    );
}
