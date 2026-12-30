import { type LocaleFormat, useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { type ReactNode, useState } from 'react';
import dayjs from '../../../utils/dayjs.js';
import { Button } from '../button';
import { Popover, PopoverContent, PopoverTrigger, usePopoverContext } from '../popover';
import DateFilter from './filter/dateFilter';
import { FILTER_BUTTON_ATTRIBUTE, useFilterContext, useOwnFilterButton } from './filterBar';
import { FilterTrigger } from './filterTrigger';
import type { Filter, FilterGroup, FilterOption } from './types';

/**
 * One "Date" filter for every date group of the surrounding `FilterProvider` (created, updated…):
 * the menu first picks which date, then its range. Each date takes its own range, so several can apply
 * together (created in March, updated this week).
 *
 * The date groups then leave `FilterBtn` and `FilterBar`. The button writes what is applied ("Date: Updated
 * 10 Dec – 18 Dec", or how many dates when there are several), every range in its tooltip.
 */
export function FilterDateButton() {
    const { filters, filterGroups } = useFilterContext();
    const { t } = useUITranslation();
    const format = useLocaleFormat();
    const dateGroups = filterGroups.filter((group) => group.type === 'date');
    const collapsed = useOwnFilterButton(
        'date',
        dateGroups.map((group) => group.name),
    );

    if (dateGroups.length === 0 || collapsed) return null;

    // Each applied date, in the order of the groups.
    const applied = dateGroups.flatMap((group) => {
        const filter = filters.find((f) => f.name === group.name && f.value?.length > 0);
        return filter ? [{ group, filter }] : [];
    });
    // The field named only when the list has several dates to filter on.
    const describe = ({ group, filter }: (typeof applied)[number], compact: boolean) =>
        `${dateGroups.length > 1 ? `${fieldLabel(group)} ` : ''}${rangeLabel(filter, format, compact)}`;
    const value: ReactNode =
        applied.length === 1 ? (
            describe(applied[0], true)
        ) : applied.length > 1 ? (
            <>
                <span aria-hidden="true">{applied.length}</span>
                <span className="sr-only">{t('filter.selectedCount', { count: applied.length })}</span>
            </>
        ) : undefined;

    return (
        <Popover>
            <PopoverTrigger asChild>
                <FilterTrigger
                    {...{ [FILTER_BUTTON_ATTRIBUTE]: 'date' }}
                    selection={value}
                    tooltip={
                        applied.length > 0
                            ? applied.map((item) => <div key={item.group.name}>{describe(item, false)}</div>)
                            : undefined
                    }
                >
                    {t('filter.date')}
                </FilterTrigger>
            </PopoverTrigger>
            <PopoverContent align="start" sideOffset={8} className="w-auto p-0" aria-label={t('filter.date')}>
                <DateMenu dateGroups={dateGroups} initialField={applied[0]?.group.name ?? dateGroups[0].name} />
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
    const isApplied = (name: string) => filters.some((filter) => filter.name === name && filter.value?.length > 0);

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
                            {/* This date has a range. */}
                            {isApplied(group.name) && (
                                <span
                                    aria-hidden="true"
                                    className="ms-1.5 inline-block size-1.5 rounded-full bg-primary align-middle"
                                />
                            )}
                        </button>
                    ))}
                </div>
            )}
            <DateFilter
                key={field}
                selectedView={field}
                selectedDate={selectedDate}
                setSelectedDate={setSelectedDate}
                // The range replaces this date's, and keeps the other dates'.
                filters={filters.filter((filter) => filter.name !== field)}
                // Opens on this date's range, when it has one.
                initialRange={appliedRange(filters.find((filter) => filter.name === field))}
                setFilters={setFilters}
                handleClose={popover.close}
                filterGroups={filterGroups}
            />
            {isApplied(field) && (
                <Button
                    variant="ghost"
                    size="sm"
                    className="mx-2 mb-2 justify-start text-info"
                    onClick={() => {
                        setFilters((current) => current.filter((filter) => filter.name !== field));
                        popover.close();
                    }}
                >
                    {t('filter.removeFilter', {
                        name: fieldLabel(dateGroups.find((g) => g.name === field) ?? dateGroups[0]),
                    })}
                </Button>
            )}
        </div>
    );
}

/** "Created Date" → "Created": inside the Date menu, the word "Date" is implied. */
function fieldLabel(group: FilterGroup): string {
    const label = group.placeholder ?? group.name;
    // Trimmed after: a leading `\s*` before the anchor backtracks on long runs of spaces.
    return label.replace(/date$/i, '').trimEnd() || label;
}

/** "10 Dec 2026 – 18 Dec 2026"; compact, the current year left out ("10 Dec – 18 Dec"). */
function rangeLabel(filter: Filter, { language, formatDate }: LocaleFormat, compact = false): string {
    const thisYear = dayjs().year();
    const dates = (filter.value as FilterOption[]).map((item) => {
        const date = dayjs(item.value);
        const withYear = !compact || date.year() !== thisYear;
        // The day first in English too, where a locale would put the month first.
        if (language === 'en') return date.format(withYear ? 'D MMM YYYY' : 'D MMM');
        return formatDate(date.toDate(), {
            day: 'numeric',
            month: 'short',
            ...(withYear && { year: 'numeric' }),
        });
    });
    return dates.length > 1 && dates[0] !== dates[1] ? `${dates[0]} – ${dates[1]}` : (dates[0] ?? '');
}

/** A date filter's range as the calendar takes it; none when the filter is not set. */
function appliedRange(filter: Filter | undefined): [Date | null, Date | null] | undefined {
    const values = (filter?.value as FilterOption[] | undefined) ?? [];
    if (!values[0]?.value) return undefined;
    return [new Date(values[0].value), values[1]?.value ? new Date(values[1].value) : null];
}
