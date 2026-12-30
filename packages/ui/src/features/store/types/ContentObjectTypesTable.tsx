import type { ContentObjectTypeItem, ContentObjectTypeStatus } from '@vertesia/common';
import { Badge, Button, CopyButton, Table, TBody, THead, VTooltip } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { NavLink, useNavigate } from '@vertesia/ui/router';
import clsx from 'clsx';
import { Filter } from 'lucide-react';
import dayjs from '../../../core/utils/dayjs.js';
import { useDateText } from '../../../core/utils/useDateText.js';

const ACTION_BTN_CLASS =
    'h-6 w-6 p-0 opacity-0 group-hover/field:opacity-100 text-muted hover:text-foreground transition-opacity shrink-0';

interface ContentObjectTypesTableProps {
    objects?: ContentObjectTypeItem[];
    isLoading: boolean;
    onFilter?: (field: string, value: string) => void;
    selectedIds?: string[];
    onToggleOne?: (id: string, checked: boolean) => void;
    allSelected?: boolean;
    onToggleAll?: (checked: boolean) => void;
}
export function ContentObjectTypesTable({
    objects,
    isLoading,
    onFilter,
    selectedIds,
    onToggleOne,
    allSelected,
    onToggleAll,
}: ContentObjectTypesTableProps) {
    const { t } = useUITranslation();
    const { fromNow } = useDateText();
    const navigate = useNavigate();
    const selectable = !!onToggleOne;

    return (
        <Table className="w-full">
            <THead>
                <tr>
                    {selectable && (
                        <th className="w-[5%]">
                            <input
                                type="checkbox"
                                checked={!!allSelected}
                                aria-label={t('store.actions.selectAllTypes')}
                                onChange={(e) => onToggleAll?.(e.target.checked)}
                            />
                        </th>
                    )}
                    <th>{t('store.name')}</th>
                    <th>{t('store.status')}</th>
                    <th>{t('store.strictMode')}</th>
                    <th>{t('store.semanticChunking')}</th>
                    <th>{t('store.updatedAt')}</th>
                </tr>
            </THead>
            <TBody isLoading={isLoading && (!objects || objects.length === 0)} columns={selectable ? 6 : 5}>
                {objects?.map((obj) => (
                    <tr
                        key={obj.id}
                        onClick={() => navigate(`/types/${obj.id}`)}
                        className="group cursor-pointer hover:bg-muted"
                    >
                        {selectable && (
                            <td className="w-[5%]">
                                <input
                                    type="checkbox"
                                    className={clsx(
                                        'checkbox group-hover:inline-block',
                                        selectedIds?.includes(obj.id) ? 'inline-block' : 'hidden',
                                    )}
                                    checked={selectedIds?.includes(obj.id) ?? false}
                                    aria-label={t('store.actions.selectType', { name: obj.name })}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => onToggleOne?.(obj.id, e.target.checked)}
                                />
                            </td>
                        )}
                        <td className="group/field">
                            <div className="flex items-center gap-2 min-w-0">
                                <NavLink href={`/types/${obj.id}`} className="truncate hover:underline">
                                    {obj.name}
                                </NavLink>
                                <CopyButton content={obj.id} className={ACTION_BTN_CLASS} />
                                {onFilter && (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        title={t('filter.filterBy', { view: obj.name })}
                                        className={ACTION_BTN_CLASS}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onFilter('name', obj.name);
                                        }}
                                    >
                                        <Filter className="size-3" />
                                    </Button>
                                )}
                            </div>
                        </td>
                        <td>
                            <TypeStatusBadge status={obj.status} />
                        </td>
                        <td>{obj.strict_mode ? t('agent.yes') : t('agent.no')}</td>
                        <td>{obj.is_chunkable ? t('agent.yes') : t('agent.no')}</td>
                        <td>
                            <VTooltip description={dayjs(obj.updated_at).format('YYYY-MM-DD HH:mm:ss')}>
                                {fromNow(obj.updated_at)}
                            </VTooltip>
                        </td>
                    </tr>
                ))}
            </TBody>
        </Table>
    );
}

/** A type stored before `status` existed has none; the stored model defaults it to active. */
function TypeStatusBadge({ status = 'active' }: { status?: ContentObjectTypeStatus }) {
    const { t } = useUITranslation();
    if (status === 'active') {
        return <Badge variant="success">{t('store.typeStatus.active')}</Badge>;
    }
    return (
        <VTooltip description={t('store.typeStatus.draftHint')}>
            <Badge variant="attention">{t('store.typeStatus.draft')}</Badge>
        </VTooltip>
    );
}
