import type { ColumnLayout, ContentObjectItem } from '@vertesia/common';
import {
    DataTable,
    DataTableBody,
    DataTableCell,
    type DataTableColumnWidth,
    DataTableHead,
    DataTableHeader,
    DataTableMessageRow,
    DataTableRow,
    DataTableSelectCell,
    DataTableSelectHead,
    DataTableSortableHead,
} from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { ItemLoadingRows } from '@vertesia/ui/layout';
import { CheckIcon } from 'lucide-react';
import type { ChangeEvent, ReactNode } from 'react';
import { UserInfo } from '../../../user/UserInfo';
import type { DocumentSelection } from '../DocumentSelectionProvider';
import { isForeignObject, useObjectOrigins } from '../ObjectOriginContext';
import type { DocumentTableColumn } from './DocumentTableColumn';
import { ObjectCard } from './ObjectCard';
import { ObjectCell } from './ObjectCell';
import { ObjectLoadingCards } from './ObjectLoadingCards';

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
    /** The current order; undefined is the server's default (most recently updated first). */
    sort?: DocumentSort;
    /** Makes the sortable column headers clickable. */
    onSortChange?: (sort: DocumentSort) => void;
    /** Why sorting is off right now (results ranked by relevance during a search). */
    sortDisabledReason?: string;
    /** What the list says when it has no objects (why, and what to do). */
    emptyMessage?: ReactNode;
}

/** A sort on one search-index field. */
export interface DocumentSort {
    field: string;
    order: 'asc' | 'desc';
}

/** The object column sorts on the file name (the title may be indexed as free text, which cannot be sorted). */
const OBJECT_SORT_FIELD = 'name.keyword';
/** What the server sorts on when no sort is given. */
const DEFAULT_SORT: DocumentSort = { field: 'updated_at', order: 'desc' };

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
    sort,
    onSortChange,
    sortDisabledReason,
    emptyMessage,
}: ViewProps) {
    const { t } = useUITranslation();
    const current = sort ?? DEFAULT_SORT;
    // A header for a column: sortable when the list can sort and the column has a sort field. A first click
    // sorts dates newest first and the rest A to Z; a click on the sorted column reverses it.
    const head = (key: string, label: ReactNode, sortField?: string, fill?: boolean, width?: DataTableColumnWidth) => {
        if (!onSortChange || !sortField) {
            return (
                <DataTableHead key={key} fill={fill} width={width}>
                    {label}
                </DataTableHead>
            );
        }
        const active = current.field === sortField;
        const isDate = sortField.endsWith('_at');
        const onSort = () =>
            onSortChange({
                field: sortField,
                order: active ? (current.order === 'asc' ? 'desc' : 'asc') : isDate ? 'desc' : 'asc',
            });
        return (
            <DataTableSortableHead
                key={key}
                direction={active ? (current.order === 'asc' ? 'ascending' : 'descending') : 'none'}
                onSort={onSort}
                disabledReason={sortDisabledReason}
                fill={fill}
                width={width}
            >
                {label}
            </DataTableSortableHead>
        );
    };
    // The object cell shows the id, name and title: the layout's own columns for them are skipped.
    const fieldColumns = columns.filter((col) => !col.isIdentity);
    // Who made a change dated by a column (the last change, the creation) has a "By" column right after it: the
    // avatars line up from row to row.
    const byColumns = fieldColumns.filter((col) => col.authorField).length;
    const loadingFields = fieldColumns.flatMap((col): DataTableColumnWidth[] =>
        col.authorField ? [col.width, 'person'] : [col.width],
    );
    // One count for the header, the rows, the placeholders and the message row: selection, object, fields
    // and the check column of pickers (which highlight their choice).
    const columnCount = (selection ? 1 : 0) + 1 + fieldColumns.length + byColumns + (highlightRow ? 1 : 0);
    const origins = useObjectOrigins();
    // Objects of other projects cannot be selected (see the rows below).
    const selectable = objects.filter((obj) => !isForeignObject(obj, origins));
    const selectedCount = selection ? selectable.filter((obj) => selection.isSelected(obj.id)).length : 0;

    return (
        <DataTable>
            <DataTableHeader>
                <DataTableRow>
                    {selection && toggleAll && (
                        <DataTableSelectHead
                            label={t('store.selectAllObjects')}
                            checked={selectable.length > 0 && selectedCount === selectable.length}
                            indeterminate={selectedCount > 0 && selectedCount < selectable.length}
                            onChange={toggleAll}
                        />
                    )}
                    {/* The object column takes the room the others leave, rows loaded or not. */}
                    {head('object', t('store.objectColumn'), OBJECT_SORT_FIELD, true)}
                    {fieldColumns.flatMap((col, index) => [
                        head(`column-${index}`, col.name, col.sortField, false, col.width),
                        ...(col.authorField
                            ? [head(`column-${index}-by`, t('store.byColumn'), undefined, false, 'person')]
                            : []),
                    ])}
                    {highlightRow && (
                        <DataTableHead width="icon">
                            <span className="sr-only">{t('store.selectedColumn')}</span>
                        </DataTableHead>
                    )}
                </DataTableRow>
            </DataTableHeader>
            <DataTableBody>
                {isLoading ? (
                    <ItemLoadingRows
                        media="cover"
                        selection={!!selection}
                        fields={loadingFields}
                        check={!!highlightRow}
                    />
                ) : objects.length === 0 ? (
                    <DataTableMessageRow columns={columnCount}>
                        {emptyMessage ?? t('store.noObjectsDragAndDrop')}
                    </DataTableMessageRow>
                ) : (
                    objects.map((obj: ContentObjectItem) => {
                        const isHighlighted = highlightRow?.(obj);
                        return (
                            <DataTableRow
                                key={obj.id}
                                selected={selectedObject?.id === obj.id}
                                highlighted={isHighlighted}
                                onClick={onRowClick ? () => onRowClick(obj) : undefined}
                            >
                                {selection && isForeignObject(obj, origins) ? (
                                    // Read-only here: the bulk actions work on this project's objects.
                                    <DataTableCell />
                                ) : selection ? (
                                    <DataTableSelectCell
                                        label={t('store.selectObject', { name: objectLabel(obj) })}
                                        checked={selection.isSelected(obj.id)}
                                        onChange={(ev: ChangeEvent<HTMLInputElement>) => onSelectionChange(obj, ev)}
                                    />
                                ) : null}
                                <ObjectCell object={obj} onOpen={onRowClick ? () => onRowClick(obj) : undefined} />
                                {fieldColumns.flatMap((col, index) => {
                                    const cell = col.render(obj, index);
                                    if (!col.authorField) return [cell];
                                    const author = obj[col.authorField];
                                    return [
                                        cell,
                                        <DataTableCell key={`column-${index}-by`}>
                                            {/* The negative margins keep the avatar within the line. */}
                                            {author && (
                                                <span className="-my-0.5 flex">
                                                    <UserInfo userRef={author} size="sm" />
                                                </span>
                                            )}
                                        </DataTableCell>,
                                    ];
                                })}
                                {highlightRow && (
                                    <DataTableCell>
                                        {isHighlighted && <CheckIcon className="size-4 text-info" />}
                                    </DataTableCell>
                                )}
                            </DataTableRow>
                        );
                    })
                )}
            </DataTableBody>
        </DataTable>
    );
}

/** The name a row is announced by: its title when it has one, else its name, else its id. */
function objectLabel(object: ContentObjectItem): string {
    const title = object.properties?.title;
    return typeof title === 'string' && title ? title : object.name || object.id;
}

export function DocumentGridView({
    objects,
    selection,
    isLoading,
    onSelectionChange,
    onRowClick,
    highlightRow,
    selectedObject,
    emptyMessage,
}: ViewProps) {
    const { t } = useUITranslation();
    const origins = useObjectOrigins();
    return (
        // Cards of at least 220px, as many as the list's width holds (it narrows when the preview opens).
        // Selection boxes: on hover or focus, and on every card once one is ticked.
        <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3 [&:has([data-slot=row-select]:checked)_[data-slot=row-select]]:opacity-100">
            {isLoading ? (
                <ObjectLoadingCards cards={16} />
            ) : objects.length === 0 ? (
                <div className="col-span-full py-8 text-center text-muted">
                    {emptyMessage ?? t('store.noObjectsDragAndDrop')}
                </div>
            ) : (
                objects.map((object) => (
                    <ObjectCard
                        key={object.id}
                        object={object}
                        selected={selectedObject?.id === object.id}
                        highlighted={highlightRow?.(object)}
                        onOpen={onRowClick ? () => onRowClick(object) : undefined}
                        select={
                            selection && !isForeignObject(object, origins)
                                ? {
                                      checked: selection.isSelected(object.id),
                                      label: t('store.selectObject', { name: objectLabel(object) }),
                                      onChange: (event) => onSelectionChange(object, event),
                                  }
                                : undefined
                        }
                    />
                ))
            )}
        </div>
    );
}
