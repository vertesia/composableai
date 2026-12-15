import { useUITranslation } from '@vertesia/ui/i18n';
import { X } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import dayjs from '../../../utils/dayjs.js';
import { Button } from '../button';
import { DateCombobox, SelectionCombobox, StringListCombobox, TextCombobox } from './comboBox/comboBox';
import type { Filter, FilterGroup, FilterOption } from './types';

interface FiltersProps {
    filters: Filter[];
    setFilters: Dispatch<SetStateAction<Filter[]>>;
    filterGroups: FilterGroup[];
}

function generateComboboxOptions(
    filter: Filter,
    setFilters: Dispatch<SetStateAction<Filter[]>>,
    filterGroups: FilterGroup[],
) {
    switch (filter.type) {
        case 'date':
            return (
                <DateCombobox
                    filterValues={
                        Array.isArray(filter.value) && typeof filter.value[0] === 'object'
                            ? (filter.value as FilterOption[]).map((v) => v.value || '')
                            : []
                    }
                    isRange={filter.multiple}
                    setFilterValues={(filterValues) => {
                        setFilters((prev) =>
                            prev.map((f) =>
                                f === filter
                                    ? {
                                          ...f,
                                          value:
                                              filterValues.length > 0
                                                  ? filterValues.map((dateValue) => ({
                                                        value: dateValue,
                                                        label: dayjs(dateValue).format('LLL dd, y'),
                                                    }))
                                                  : [],
                                      }
                                    : f,
                            ),
                        );
                    }}
                />
            );
        case 'text':
            return (
                <TextCombobox
                    filterType={filter.placeholder || filter.name}
                    filterValue={
                        Array.isArray(filter.value) && filter.value[0] && typeof filter.value[0] === 'object'
                            ? filter.value[0].value || ''
                            : ''
                    }
                    setFilterValue={(textValue) => {
                        setFilters((prev) =>
                            prev.map((f) =>
                                f === filter
                                    ? {
                                          ...f,
                                          value: [
                                              {
                                                  value: textValue,
                                                  label: textValue,
                                              },
                                          ],
                                      }
                                    : f,
                            ),
                        );
                    }}
                />
            );
        case 'stringList':
            return (
                <StringListCombobox
                    filterType={filter.placeholder || filter.name}
                    filterValues={
                        Array.isArray(filter.value) && typeof filter.value[0] === 'string'
                            ? (filter.value as string[])
                            : []
                    }
                    setFilterValues={(values) => {
                        setFilters((prev) => prev.map((f) => (f === filter ? { ...f, value: values } : f)));
                    }}
                />
            );
        default: {
            const filterGroup = filterGroups.find((group) => group.name === filter.name);
            return (
                <SelectionCombobox
                    filterType={filter.placeholder || filter.name}
                    filterValues={
                        Array.isArray(filter.value) && typeof filter.value[0] === 'object'
                            ? (filter.value as FilterOption[])
                            : []
                    }
                    setFilterValues={(filterValues) => {
                        setFilters((prev) => prev.map((f) => (f === filter ? { ...f, value: filterValues } : f)));
                    }}
                    options={filterGroup?.options || []}
                    labelRenderer={filterGroup?.labelRenderer}
                    multiple={filter.multiple ?? filterGroup?.multiple}
                />
            );
        }
    }
}

export default function Filters({ filters, setFilters, filterGroups }: FiltersProps) {
    const { t } = useUITranslation();
    return (
        <div className="flex gap-2 flex-wrap justify-start">
            {filters
                .filter((filter) => filter.value?.length > 0)
                .map((filter) => (
                    <div
                        className="flex gap-[1px] items-center text-sm"
                        key={`${filter.name}-${filter.type === 'date' ? 'date' : filter.type === 'stringList' && typeof filter.value[0] === 'string' ? (filter.value as string[]).join(',') : Array.isArray(filter.value) ? (filter.value as FilterOption[]).map((v) => v.value).join(',') : ''}`}
                    >
                        <div className="flex gap-1.5 shrink-0 rounded-s bg-muted p-1.5 h-8 items-center">
                            {filter.placeholder || filter.name}
                        </div>
                        {generateComboboxOptions(filter, setFilters, filterGroups)}
                        <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t('filter.removeFilter', { name: filter.placeholder || filter.name })}
                            onClick={() => {
                                setFilters((prev) => prev.filter((f) => f !== filter));
                            }}
                            className="bg-muted rounded-s-none rounded-e-sm size-8 hover:text-info hover:bg-muted/50 transition shrink-0"
                        >
                            <X className="size-6" aria-hidden="true" />
                        </Button>
                    </div>
                ))}
        </div>
    );
}
