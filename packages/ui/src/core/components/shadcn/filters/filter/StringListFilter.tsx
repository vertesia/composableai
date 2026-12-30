import { useUITranslation } from '@vertesia/ui/i18n';
import { type Dispatch, type SetStateAction, useState } from 'react';
import { InputList } from '../../../InputList';
import { Button } from '../../button';
import type { Filter, FilterGroup } from '../types';

interface StringListFilterProps {
    selectedView: string;
    setFilters: Dispatch<SetStateAction<Filter[]>>;
    handleClose: () => void;
    filterGroups: FilterGroup[];
}

export default function StringListFilter({
    selectedView,
    setFilters,
    handleClose,
    filterGroups,
}: StringListFilterProps) {
    const { t } = useUITranslation();
    const [tags, setTags] = useState<string[]>([]);

    const selectedGroup = filterGroups.find((g) => g.name === selectedView);

    const handleApply = () => {
        if (tags.length > 0) {
            setFilters((prev) => [
                ...prev.filter((f) => f.name !== selectedView),
                {
                    name: selectedView,
                    placeholder: selectedGroup?.placeholder,
                    value: tags,
                    type: 'stringList' as const,
                },
            ]);
        }
        handleClose();
    };

    return (
        <div className="p-2 space-y-3">
            <div className="space-y-2">
                <InputList
                    value={tags}
                    onChange={setTags}
                    placeholder={selectedGroup?.placeholder || t('filter.addValue', { name: selectedView })}
                    autoFocus
                />
            </div>
            <div className="flex gap-2 justify-end">
                <Button variant="ghost" size="sm" onClick={handleClose}>
                    {t('modal.cancel')}
                </Button>
                <Button size="sm" onClick={handleApply} disabled={tags.length === 0}>
                    {t('filter.apply')}
                </Button>
            </div>
        </div>
    );
}
