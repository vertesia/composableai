import { useUITranslation } from '@vertesia/ui/i18n';
import { useEffect, useState } from 'react';
import dayjs from '../../../utils/dayjs.js';
import { Popover, PopoverContent, PopoverTrigger, usePopoverContext } from '../popover';
import DateFilter from './filter/dateFilter';
import { useFilterContext } from './filterBar';
import { FilterTrigger } from './filterTrigger';
import type { Filter, FilterGroup, FilterOption } from './types';

/**
 * One "Date" filter for every date group of the surrounding `FilterProvider` (created, updated…):
 * the menu first picks which date, then the range. One date filter applies at a time.
 *
 * The date groups then leave `FilterBtn` and `FilterBar`; the button shows the applied range.
 */
export function FilterDateButton() {
    const { filters, filterGroups, registerOwnButton } = useFilterContext();
    const { t } = useUITranslation();
    const dateGroups = filterGroups.filter((group) => group.type === 'date');
    const groupNames = dateGroups.map((group) => group.name).join(',');

    useEffect(() => {
        const unregister = groupNames.split(',').filter(Boolean).map(registerOwnButton);
        return () => {
            for (const undo of unregister) undo();
        };
    }, [groupNames, registerOwnButton]);

    if (dateGroups.length === 0) return null;

    const applied = filters.find((filter) => dateGroups.some((group) => group.name === filter.name));
    const appliedGroup = dateGroups.find((group) => group.name === applied?.name);

    return (
        <Popover>
            <PopoverTrigger asChild>
                {/* The label stays "Date", like the other filters keep theirs; the range is in the tooltip. */}
                <FilterTrigger
                    count={applied ? 1 : 0}
                    tooltip={
                        applied && appliedGroup ? `${fieldLabel(appliedGroup)}: ${rangeLabel(applied)}` : undefined
                    }
                >
                    {t('filter.date')}
                </FilterTrigger>
            </PopoverTrigger>
            <PopoverContent align="start" sideOffset={8} className="w-auto p-0">
                <DateMenu dateGroups={dateGroups} initialField={appliedGroup?.name ?? dateGroups[0].name} />
            </PopoverContent>
        </Popover>
    );
}

function DateMenu({ dateGroups, initialField }: { dateGroups: FilterGroup[]; initialField: string }) {
    const { filters, setFilters, filterGroups } = useFilterContext();
    const { t } = useUITranslation();
    const popover = usePopoverContext();
    const [field, setField] = useState(initialField);
    const [selectedDate, setSelectedDate] = useState<Date | undefined>();
    const isDateFilter = (filter: Filter) => dateGroups.some((group) => group.name === filter.name);

    return (
        <div className="flex flex-col">
            {dateGroups.length > 1 && (
                // Which date to filter on: one choice among a few, so a segmented radio group.
                <div
                    role="radiogroup"
                    aria-label={t('filter.date')}
                    className="m-2 mb-0 flex gap-1 rounded-md bg-muted p-1"
                >
                    {dateGroups.map((group) => (
                        // biome-ignore lint/a11y/useSemanticElements: a segmented control, styled as one bar of buttons.
                        <button
                            key={group.name}
                            type="button"
                            role="radio"
                            aria-checked={field === group.name}
                            onClick={() => setField(group.name)}
                            className="flex-1 cursor-pointer rounded-sm px-3 py-1 text-sm font-medium text-muted aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-xs"
                        >
                            {fieldLabel(group)}
                        </button>
                    ))}
                </div>
            )}
            <DateFilter
                key={field}
                selectedView={field}
                selectedDate={selectedDate}
                setSelectedDate={setSelectedDate}
                // The range replaces any date filter already applied, on either date.
                filters={filters.filter((filter) => !isDateFilter(filter))}
                setFilters={setFilters}
                handleClose={popover.close}
                filterGroups={filterGroups}
            />
        </div>
    );
}

/** "Created Date" → "Created": inside the Date menu, the word "Date" is implied. */
function fieldLabel(group: FilterGroup): string {
    const label = group.placeholder ?? group.name;
    return label.replace(/\s*date$/i, '') || label;
}

function rangeLabel(filter: Filter): string {
    const dates = (filter.value as FilterOption[]).map((item) => dayjs(item.value).format('D MMM YYYY'));
    return dates.length > 1 && dates[0] !== dates[1] ? `${dates[0]} – ${dates[1]}` : (dates[0] ?? '');
}
