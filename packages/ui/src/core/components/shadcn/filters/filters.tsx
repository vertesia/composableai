import { type LocaleFormat, useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { X } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import dayjs from '../../../utils/dayjs.js';
import { Button } from '../button';
import { DateCombobox, SelectionCombobox, StringListCombobox, TextCombobox } from './comboBox/comboBox';
import { fullDate } from './filterLabel';
import type { Filter, FilterGroup, FilterOption } from './types';

interface FiltersProps {
    filters: Filter[];
    setFilters: Dispatch<SetStateAction<Filter[]>>;
    filterGroups: FilterGroup[];
}

/** The label of the group of the moment: the filter keeps the one of the language it was made in. */
function labelOf(filter: Filter, filterGroups: FilterGroup[]) {
    const group = filterGroups.find(({ name }) => name === filter.name);
    return group?.placeholder || filter.placeholder || filter.name;
}

function generateComboboxOptions(
    filter: Filter,
    setFilters: Dispatch<SetStateAction<Filter[]>>,
    filterGroups: FilterGroup[],
    format: LocaleFormat,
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
                                                        label: fullDate(format, dayjs(dateValue).toDate()),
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
                    filterType={labelOf(filter, filterGroups)}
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
                    filterType={labelOf(filter, filterGroups)}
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
                    filterType={labelOf(filter, filterGroups)}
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
    const format = useLocaleFormat();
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
                            {labelOf(filter, filterGroups)}
                        </div>
                        {generateComboboxOptions(filter, setFilters, filterGroups, format)}
                        <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t('filter.removeFilter', { name: labelOf(filter, filterGroups) })}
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
