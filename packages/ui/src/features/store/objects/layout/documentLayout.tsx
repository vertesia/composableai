import type { ColumnLayout, ContentObjectItem } from '@vertesia/common';
import { Table, TBody, THead } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { CheckIcon } from 'lucide-react';
import type { ChangeEvent } from 'react';
import { DocumentIcon, DocumentIconSkeleton } from '../components/DocumentIcon';
import type { DocumentSelection } from '../DocumentSelectionProvider';
import type { DocumentTableColumn } from './DocumentTableColumn';

interface ViewProps {
    objects: ContentObjectItem[];
    isLoading: boolean;
    layout?: ColumnLayout[];
    onRowClick?: (object: ContentObjectItem) => void;
    highlightRow?: (item: ContentObjectItem) => boolean;
    previewObject?: (objectId: string) => void;
    selectedObject?: ContentObjectItem | null;
    onSelectionChange: (object: ContentObjectItem, ev: ChangeEvent<HTMLInputElement>) => void;
    selection?: DocumentSelection;
    toggleAll?: (ev: ChangeEvent<HTMLInputElement>) => void;
    columns: DocumentTableColumn[];
}

export function DocumentTableView({
    objects,
    selection,
    isLoading,
    columns,
    onRowClick,
    highlightRow,
    selectedObject,
    toggleAll,
    onSelectionChange,
}: ViewProps) {
    const { t } = useUITranslation();
    return (
        <Table className="w-full">
            <THead>
                <tr>
                    {selection && (
                        <th>
                            <input type="checkbox" aria-label={t('store.selectAllObjects')} onChange={toggleAll} />
                        </th>
                    )}
                    {columns.map((col) => (
                        <th key={col.name}>{col.name}</th>
                    ))}
                    <th className="w-8">
                        <span className="sr-only">{t('store.selectedColumn')}</span>
                    </th>
                </tr>
            </THead>
            <TBody isLoading={isLoading} columns={columns.length + 1 + (selection ? 1 : 0)}>
                {objects?.map((obj: ContentObjectItem) => {
                    const isHighlighted = highlightRow?.(obj);
                    return (
                        <tr
                            key={obj.id}
                            className={`group cursor-pointer hover:bg-muted ${selectedObject?.id === obj.id ? 'bg-muted' : ''} ${isHighlighted ? 'bg-info' : ''}`}
                            onClick={() => {
                                onRowClick?.(obj);
                            }}
                        >
                            {selection && (
                                // biome-ignore lint/a11y/useKeyWithClickEvents: stop-propagation wrapper to prevent inner checkbox clicks from triggering row activation; not a user-facing interaction.
                                <td onClick={(ev) => ev.stopPropagation()}>
                                    <input
                                        checked={selection.isSelected(obj.id)}
                                        type="checkbox"
                                        aria-label={t('store.selectObject', { name: obj.name || obj.id })}
                                        className={
                                            !selection.isSelected(obj.id)
                                                ? 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:opacity-100'
                                                : ''
                                        }
                                        onChange={(ev: ChangeEvent<HTMLInputElement>) => onSelectionChange(obj, ev)}
                                    />
                                </td>
                            )}
                            {columns.map((col, index) => col.render(obj, index))}
                            <td className="w-8 text-center">
                                {isHighlighted && <CheckIcon className="size-4 text-info inline-block" />}
                            </td>
                        </tr>
                    );
                })}
                {objects.length === 0 && (
                    <tr>
                        <td colSpan={columns.length + 1 + (selection ? 1 : 0)} className="text-center">
                            {t('store.noObjectsDragAndDrop')}
                        </td>
                    </tr>
                )}
            </TBody>
        </Table>
    );
}

export function DocumentGridView({
    objects,
    selection,
    isLoading,
    onSelectionChange,
    onRowClick,
    highlightRow,
    previewObject,
    selectedObject,
}: ViewProps) {
    return (
        <>
            <DocumentIconSkeleton isLoading={isLoading} />
            <div className="w-full gap-2 grid xs:grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-6 @xs:grid-cols-1 @sm:grid-cols-2 @md:grid-cols-3 @lg:grid-cols-4">
                {objects.map((document) => (
                    <DocumentIcon
                        key={document.id}
                        document={document}
                        selection={selection}
                        onSelectionChange={onSelectionChange}
                        onRowClick={onRowClick}
                        highlightRow={highlightRow}
                        previewObject={previewObject}
                        selectedObject={selectedObject}
                    />
                ))}
            </div>
        </>
    );
}
