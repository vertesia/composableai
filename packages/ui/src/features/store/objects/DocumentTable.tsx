import type { ContentObjectItem } from '@vertesia/common';
import { Spinner, useToast } from '@vertesia/ui/core';
import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { DropZone } from '@vertesia/ui/widgets';
import clsx from 'clsx';
import { type ChangeEvent, useEffect, useMemo, useState } from 'react';
import { type DocumentSelection, useOptionalDocumentSelection } from './DocumentSelectionProvider';
import { DocumentTableColumn, type ExtendedColumnLayout } from './layout/DocumentTableColumn';
import { defaultObjectsLayout } from './layout/defaultLayouts';
import { DocumentGridView, type DocumentSort, DocumentTableView } from './layout/documentLayout';
import { useObjectCompanions, useShownObjects } from './ObjectCompanionContext';
import { isForeignObject, useObjectOrigins } from './ObjectOriginContext';
import { useDocumentSearch } from './search/DocumentSearchContext';
import { DocumentUploadModal, type FileWithMetadata, useSmartFileUploadProcessing } from './upload';

interface DocumentTableProps extends DocumentTableImplProps {
    isGridView?: boolean;
    previewObject?: (objectId: string) => void;
    selectedObject?: ContentObjectItem | null;
    onUpload?: (files: File[], type: string | null, collectionId?: string) => Promise<unknown>; // if defined, accept drag drop to upload
    collectionId?: string; // Important: Add collection ID to ensure uploads go to the right collection
    /**
     * The list is empty and the user can fill it: the drop zone (with its buttons to pick files) shows in place
     * of the list, rather than only while files are dragged over it. Needs `onUpload`.
     */
    uploadWhenEmpty?: boolean;
}

export function DocumentTable({
    isGridView = false,
    onUpload,
    collectionId,
    uploadWhenEmpty,
    ...others
}: DocumentTableProps) {
    if (onUpload) {
        return (
            <ObjectTableWithDropZone
                {...others}
                onUpload={onUpload}
                isGridView={isGridView}
                collectionId={collectionId}
                uploadWhenEmpty={uploadWhenEmpty}
            />
        );
    } else {
        return <DocumentTableImpl {...others} isGridView={isGridView} />;
    }
}

interface ObjectTableWithDropZoneProps extends DocumentTableProps {
    isGridView?: boolean;
    onUpload: (files: File[], type: string | null, collectionId?: string) => Promise<unknown>;
    collectionId?: string;
    skipTypeModal?: boolean;
}

type UploadPromiseWithProcessedFiles = Promise<unknown> & {
    processedFiles?: FileWithMetadata[] | null;
};

function ObjectTableWithDropZone({
    isGridView,
    onUpload,
    collectionId,
    skipTypeModal = false,
    uploadWhenEmpty = false,
    ...others
}: ObjectTableWithDropZoneProps) {
    const [isLoading, setLoading] = useState(false);
    const [files, setFiles] = useState<File[]>([]);
    const [isDragging, setIsDragging] = useState(false);
    const [processedFiles, setProcessedFiles] = useState<FileWithMetadata[] | null>(null);
    const [typeSelectionOpen, setTypeSelectionOpen] = useState(false);
    const search = useDocumentSearch();
    const toast = useToast();
    const { t } = useUITranslation();
    const { formatList } = useLocaleFormat();
    const { checkDocumentProcessing } = useSmartFileUploadProcessing();

    // Handle file uploads when a file is dropped
    const handleFileDrop = async (droppedFiles: File[], feedback?: { count: number; message: string }) => {
        console.log('Files dropped on ObjectTable:', droppedFiles.length, feedback);
        setLoading(true);

        try {
            // Always process files with the smart upload processing if we have a collection ID
            if (collectionId) {
                // Process files to check for duplicates, updates, etc.
                const processed = await checkDocumentProcessing(droppedFiles, null, collectionId);
                setProcessedFiles(processed);

                // Create a user-friendly summary message
                const toCreate = processed.filter((f) => f.action === 'create').length;
                const toUpdate = processed.filter((f) => f.action === 'update').length;
                const toSkip = processed.filter((f) => f.action === 'skip').length;

                toast({
                    title: t('store.filesReadyToProcess'),
                    description: t('upload.analysisSummary', {
                        count: droppedFiles.length,
                        toCreate,
                        toUpdate,
                        toSkip,
                    }),
                    status: 'info',
                    duration: 4000,
                });
            } else {
                // If no collection ID, we can't check for duplicates
                setProcessedFiles(null);
            }
        } catch (error) {
            console.error('Error processing files:', error);
            toast({
                title: t('store.errorProcessingFiles'),
                description: t('store.errorCheckingDuplicates'),
                status: 'error',
                duration: 4000,
            });
            // Continue with plain upload in case of error
            setProcessedFiles(null);
        } finally {
            setLoading(false);
            setFiles(droppedFiles);
            setIsDragging(false);

            if (skipTypeModal) {
                // If skipTypeModal is true, we skip our internal modal and call onUpload directly
                console.log('Skipping type modal and calling onUpload directly', {
                    filesLength: droppedFiles.length,
                    processedFilesLength: processedFiles?.length,
                });

                // Pass processed files as a custom property and collectionId as the third parameter
                const uploadPromise = onUpload(droppedFiles, null, collectionId);

                // Attach the processed files to the promise for parent components to use
                if (uploadPromise && typeof uploadPromise === 'object') {
                    (uploadPromise as UploadPromiseWithProcessedFiles).processedFiles = processedFiles;
                }
            } else {
                // Otherwise, open our type selection modal
                console.log('Setting typeSelectionOpen to true', { filesLength: droppedFiles.length });
                setTypeSelectionOpen(true);
            }
        }
    };

    // Handle the type selection and start the upload
    const onDoUpload = (typeId?: string | null | undefined) => {
        const filesToUpload = [...files]; // Make a copy to be safe

        // Reset state variables
        setFiles([]);
        setProcessedFiles(null);
        setTypeSelectionOpen(false);

        // If typeid is undefined we cancel the upload
        if (filesToUpload.length > 0 && typeId !== undefined) {
            setLoading(true);

            console.log('Starting upload with', {
                typeId,
                filesCount: filesToUpload.length,
                hasProcessingResults: !!processedFiles,
                collectionId,
            });

            void onUpload(filesToUpload, typeId, collectionId).finally(() => {
                setLoading(false);
                search.search(); // Refresh the search results after upload
            });
        }
    };

    // Handle drag events to show the drop zone
    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(true);
    };

    const handleDragLeave = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        // Only set dragging to false if leaving the container (not entering a child)
        if (e.currentTarget.contains(e.relatedTarget as Node)) {
            return;
        }
        setIsDragging(false);
    };

    return (
        // biome-ignore lint/a11y/noStaticElementInteractions: drag/drop target for file upload; selection is exposed via the upload UI.
        <div
            className="min-h-[400px] relative"
            onDragOver={handleDragOver}
            onDragEnter={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragging(false);

                // Get the files from the drop event
                if (e.dataTransfer.items) {
                    const files: File[] = [];
                    for (let i = 0; i < e.dataTransfer.items.length; i++) {
                        const item = e.dataTransfer.items[i];
                        if (item.kind === 'file') {
                            const file = item.getAsFile();
                            if (file) files.push(file);
                        }
                    }

                    if (files.length > 0) {
                        const feedback = {
                            count: files.length,
                            message: t('upload.preparingFiles', { count: files.length }),
                        };
                        void handleFileDrop(files, feedback);
                    }
                }
            }}
        >
            {/* Loading overlay */}
            <div
                className={clsx(
                    'bg-card text-card-foreground opacity-40 absolute inset-0 z-50 flex justify-center items-center',
                    isLoading ? 'block' : 'hidden',
                )}
            >
                <Spinner size="xl" />
            </div>

            {uploadWhenEmpty ? (
                // Nothing to list yet: the drop zone is the list's content, its buttons the way to start.
                <DropZone
                    onDrop={handleFileDrop}
                    message={t('store.emptyDropHint')}
                    buttonLabel={t('upload.selectFiles')}
                    allowFolders={true}
                    className="min-h-[400px]"
                />
            ) : (
                <DocumentTableImpl {...others} isGridView={isGridView} />
            )}

            {/* Overlay the table with a drop zone (the inline one above takes the drop by itself) */}
            <div
                className={clsx(
                    'absolute inset-0 pointer-events-none',
                    isDragging && !uploadWhenEmpty ? 'z-40' : '-z-10',
                )}
            >
                <div className="w-full h-full relative">
                    <DropZone
                        onDrop={handleFileDrop}
                        message={t('upload.dropFilesOrFolders')}
                        className={clsx(
                            'absolute inset-0 bg-background/90 pointer-events-auto',
                            isDragging && !uploadWhenEmpty ? 'flex' : 'hidden',
                        )}
                        buttonLabel={t('upload.selectFilesOrFolders')}
                        allowFolders={true}
                    />
                </div>
            </div>

            {/* New unified UploadModal */}
            <DocumentUploadModal
                isOpen={typeSelectionOpen && files.length > 0}
                onClose={() => {
                    // Reset state variables and close the modal
                    setFiles([]);
                    setProcessedFiles(null);
                    setTypeSelectionOpen(false);
                    onDoUpload(undefined);
                }}
                files={files}
                collectionId={collectionId}
                selectedFolder={null}
                title={t('upload.uploadFiles')}
                onUploadComplete={(result) => {
                    // Handle upload completion
                    if (result) {
                        // If there are failures, show them
                        if (result.failedFiles && result.failedFiles.length > 0) {
                            toast({
                                title: t('store.uploadIssues'),
                                description: t('upload.filesFailedToUpload', { count: result.failedFiles.length }),
                                status: 'warning',
                                duration: 5000,
                            });
                        }

                        // On success, summarize the results
                        if (result.success) {
                            const created = result.uploadedFiles.filter((f) => f.status === 'created').length;
                            const updated = result.uploadedFiles.filter((f) => f.status === 'updated').length;
                            const skipped = result.skippedFiles.length;

                            if (created > 0 || updated > 0) {
                                toast({
                                    title: t('store.uploadComplete'),
                                    description: formatList(
                                        [
                                            created > 0 ? t('upload.createdCount', { n: created }) : '',
                                            updated > 0 ? t('upload.updatedCount', { n: updated }) : '',
                                            skipped > 0 ? t('upload.skippedCount', { n: skipped }) : '',
                                        ],
                                        { type: 'unit' },
                                    ),
                                    status: 'success',
                                    duration: 5000,
                                });
                            }
                        }

                        // Force search refresh
                        search.search();
                    }

                    // Close modal and reset state without passing result
                    setFiles([]);
                    setProcessedFiles(null);
                    setTypeSelectionOpen(false);
                }}
            />
        </div>
    );
}

interface DocumentTableImplProps {
    objects: ContentObjectItem[];
    isLoading: boolean;
    layout?: ExtendedColumnLayout[];
    onRowClick?: (object: ContentObjectItem) => void;
    onSelectionChange?: (selection: DocumentSelection) => void;
    highlightRow?: (item: ContentObjectItem) => boolean;
    rowActions?: (item: ContentObjectItem) => React.ReactNode[];
    previewObject?: (objectId: string) => void;
    selectedObject?: ContentObjectItem | null;
    isGridView?: boolean;
    /** The current order (table view); see `DocumentTableView`. */
    sort?: DocumentSort;
    onSortChange?: (sort: DocumentSort) => void;
    sortDisabledReason?: string;
    /** What the list says when it has no objects (see `DocumentTableView`). */
    emptyMessage?: React.ReactNode;
}
function DocumentTableImpl({
    objects: loaded,
    layout = defaultObjectsLayout,
    isLoading,
    onRowClick,
    onSelectionChange,
    highlightRow,
    previewObject,
    selectedObject,
    isGridView,
    sort,
    onSortChange,
    sortDisabledReason,
    emptyMessage,
}: DocumentTableImplProps) {
    const selection = useOptionalDocumentSelection();
    const origins = useObjectOrigins();
    const companions = useObjectCompanions();
    // Here, so that selecting several rows does not take one that is not shown.
    const objects = useShownObjects(loaded);
    // One that was selected before its companion came would stay in every action, with no row to take it out.
    useEffect(() => {
        if (!companions || !selection) return;
        for (const object of loaded) {
            if (selection.isSelected(object.id) && companions.isHidden(object)) selection.remove(object.id);
        }
    }, [companions, loaded, selection]);

    const _onSelectionChange = (object: ContentObjectItem, ev: ChangeEvent<HTMLInputElement>) => {
        if (selection) {
            const isShift = ev.nativeEvent instanceof MouseEvent && ev.nativeEvent.shiftKey;
            const checked = ev.target.checked;
            if (!checked) {
                selection.remove(object.id);
            } else {
                selection.add(object);
                if (isShift) {
                    const index = objects.findIndex((obj) => obj.id === object.id);
                    const prev = findPreviousSelected(objects, index, selection);
                    if (prev > -1 && prev < index - 1) {
                        const toSelect: ContentObjectItem[] = [];
                        for (let i = prev + 1; i < index; i++) {
                            toSelect.push(objects[i]);
                        }
                        selection.addAll(toSelect);
                    } else {
                        const next = findNextSelected(objects, index, selection);
                        if (next > -1 && next > index + 1) {
                            const toSelect: ContentObjectItem[] = [];
                            for (let i = index + 1; i < next; i++) {
                                toSelect.push(objects[i]);
                            }
                            selection.addAll(toSelect);
                        }
                    }
                }
            }
            onSelectionChange?.(selection);
        }
    };

    const toggleAll = (ev: ChangeEvent<HTMLInputElement>) => {
        if (selection) {
            const checked = ev.target.checked;
            if (!checked) {
                // remove all
                selection.removeAll();
            } else {
                // Objects of other projects cannot be selected: the bulk actions work on this project's.
                selection.addAll(objects.filter((object) => !isForeignObject(object, origins)));
            }
        }
    };

    const columns = useMemo(() => {
        // avoid rendering empty layouts
        const actualLayout = layout.length > 0 ? layout : defaultObjectsLayout;
        console.log('Using layout with columns:', actualLayout.map((col) => col.name).join(', '));
        return actualLayout.map((col) => new DocumentTableColumn(col, previewObject));
    }, [layout, previewObject]);

    return isGridView ? (
        <DocumentGridView
            objects={objects}
            isLoading={isLoading}
            columns={columns}
            onRowClick={onRowClick}
            highlightRow={highlightRow}
            previewObject={previewObject}
            selectedObject={selectedObject}
            selection={selection}
            toggleAll={toggleAll}
            onSelectionChange={_onSelectionChange}
            emptyMessage={emptyMessage}
        />
    ) : (
        <DocumentTableView
            objects={objects}
            isLoading={isLoading}
            columns={columns}
            sort={sort}
            onSortChange={onSortChange}
            sortDisabledReason={sortDisabledReason}
            onRowClick={onRowClick}
            highlightRow={highlightRow}
            previewObject={previewObject}
            selectedObject={selectedObject}
            selection={selection}
            toggleAll={toggleAll}
            onSelectionChange={_onSelectionChange}
            emptyMessage={emptyMessage}
        />
    );
}

function findPreviousSelected(objects: ContentObjectItem[], index: number, selection: DocumentSelection) {
    for (let i = index - 1; i >= 0; i--) {
        if (selection.isSelected(objects[i].id)) {
            return i;
        }
    }
    return -1;
}

function findNextSelected(objects: ContentObjectItem[], index: number, selection: DocumentSelection) {
    const length = objects.length;
    for (let i = index + 1; i < length; i++) {
        if (selection.isSelected(objects[i].id)) {
            return i;
        }
    }
    return -1;
}
