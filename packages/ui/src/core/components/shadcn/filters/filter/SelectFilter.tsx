import { useUITranslation } from '@vertesia/ui/i18n';
import type React from 'react';
import { useState } from 'react';
import { Button } from '../../button';
import { CommandItem } from '../../command';
import { DynamicLabel } from '../DynamicLabel';
import type { Filter, FilterGroup, FilterGroupOption, FilterOption } from '../types';

interface SelectFilterProps {
    selectedView: string | null;
    commandInput: string;
    setFilters: React.Dispatch<React.SetStateAction<Filter[]>>;
    handleClose: () => void;
    filterGroups: FilterGroup[];
}

export default function SelectFilter({
    selectedView,
    commandInput,
    setFilters,
    handleClose,
    filterGroups,
}: Readonly<SelectFilterProps>) {
    const { t, i18n } = useUITranslation();
    const [selectedOptions, setSelectedOptions] = useState<FilterOption[]>([]);
    const getFilteredOptions = (groupName: string) => {
        const group = filterGroups.find((g) => g.name === groupName);
        if (!group) {
            return [];
        }
        const filteredOptions = group.options || [];

        if (!commandInput.trim()) {
            return filteredOptions;
        }

        if (group.filterBy) {
            const filterLc = commandInput.toLowerCase();
            const results = filteredOptions.filter((option) => {
                if (option.value === undefined) return false;
                return group.filterBy?.(option.value, filterLc);
            });
            return results;
        }

        // By the rules of the language too: in Turkish, the small letter of "İ" is "i", and that of "I" is "ı".
        const lowerCases = [
            (text: string) => text.toLowerCase(),
            (text: string) => text.toLocaleLowerCase(i18n.language),
        ];
        return filteredOptions.filter((option) =>
            [option.value, option.label].some(
                (text) =>
                    typeof text === 'string' && lowerCases.some((lower) => lower(text).includes(lower(commandInput))),
            ),
        );
    };

    if (!selectedView) {
        return null;
    }

    const options = getFilteredOptions(selectedView);

    const selectedGroup = filterGroups.find((g) => g.name === selectedView);
    const groupTitle = selectedGroup?.placeholder || selectedGroup?.name;

    const handleApply = () => {
        if (selectedOptions.length > 0) {
            setFilters((prev) => [
                ...prev.filter((f) => f.name !== selectedView),
                {
                    name: selectedView || '',
                    placeholder: selectedGroup?.placeholder || '',
                    value: selectedOptions,
                    type: selectedGroup?.type || 'select',
                    multiple: selectedGroup?.multiple || false,
                },
            ]);
        }
        handleClose();
    };

    const handleOptionToggle = (option: FilterGroupOption) => {
        const filterOption = {
            value: option.value,
            label: option.label,
        };

        if (selectedGroup?.multiple) {
            // For multiple selection, toggle the option
            const isSelected = selectedOptions.some((opt) => opt.value === option.value);
            if (isSelected) {
                setSelectedOptions((prev) => prev.filter((opt) => opt.value !== option.value));
            } else {
                setSelectedOptions((prev) => [...prev, filterOption]);
            }
        } else {
            // For single selection, apply immediately
            setFilters((prev: Filter[]) => {
                const existingFilterIndex = prev.findIndex((f) => f.name === selectedView);

                if (existingFilterIndex >= 0) {
                    const updatedFilters = [...prev];
                    updatedFilters[existingFilterIndex] = {
                        ...updatedFilters[existingFilterIndex],
                        value: [filterOption],
                    };
                    return updatedFilters;
                } else {
                    return [
                        ...prev,
                        {
                            name: selectedView || '',
                            placeholder: selectedGroup?.placeholder || '',
                            value: [filterOption],
                            type: selectedGroup?.type || 'select',
                            multiple: selectedGroup?.multiple || false,
                        },
                    ];
                }
            });
            handleClose();
        }
    };

    return (
        <div className="flex flex-col h-full">
            <div className="flex items-center p-1.5 text-xs text-muted shrink-0">
                <span>{groupTitle}</span>
            </div>
            <div className="flex-1 overflow-hidden min-h-0">
                <div className="max-h-[200px] overflow-y-auto">
                    {options.length > 0 &&
                        options.map((option: FilterGroupOption) => {
                            const isSelected = selectedOptions.some((opt) => opt.value === option.value);

                            return (
                                <CommandItem
                                    key={option.value || `option-${Math.random()}`}
                                    className={`group flex gap-2 items-center w-full hover:bg-muted ${
                                        selectedGroup?.multiple && isSelected ? 'bg-muted' : ''
                                    }`}
                                    onSelect={() => handleOptionToggle(option)}
                                >
                                    <DynamicLabel
                                        value={option.value || ''}
                                        labelRenderer={option.labelRenderer || selectedGroup?.labelRenderer}
                                        fallbackLabel={option.label}
                                    />
                                    {selectedGroup?.multiple && isSelected && (
                                        <span className="ms-auto text-xs text-success">✓</span>
                                    )}
                                </CommandItem>
                            );
                        })}
                </div>
            </div>
            {selectedGroup?.multiple && (
                <div className="p-2 border-t shrink-0">
                    <div className="flex gap-2 justify-end">
                        <Button variant="ghost" size="sm" onClick={handleClose}>
                            {t('modal.cancel')}
                        </Button>
                        <Button size="sm" onClick={handleApply} disabled={selectedOptions.length === 0}>
                            {t('filter.apply')}
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}
