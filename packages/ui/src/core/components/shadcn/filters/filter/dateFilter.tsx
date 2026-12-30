import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import type React from 'react';
import { useState } from 'react';
import Calendar from 'react-calendar';
import { Button } from '../../button';
import { calendarStyles } from '../filter-styles';
import { calendarLocale, fullDate } from '../filterLabel';
import type { Filter, FilterGroup } from '../types';

type ValuePiece = Date | null;
type Value = ValuePiece | [ValuePiece, ValuePiece];

interface DateFilterProps {
    selectedView: string | null;
    selectedDate: Date | undefined;
    setSelectedDate: React.Dispatch<React.SetStateAction<Date | undefined>>;
    setFilters: React.Dispatch<React.SetStateAction<Filter[]>>;
    filters: Filter[];
    handleClose: () => void;
    filterGroups: FilterGroup[];
    /** The range already applied, shown when the calendar opens. */
    initialRange?: [Date | null, Date | null];
}

export default function DateFilter({
    selectedView,
    selectedDate,
    setSelectedDate,
    setFilters,
    filters,
    handleClose,
    filterGroups,
    initialRange,
}: DateFilterProps) {
    const { t } = useUITranslation();
    const format = useLocaleFormat();
    const [dateRange, setDateRange] = useState<[Date | null, Date | null]>(initialRange ?? [null, null]);
    const [localDateRange, setLocalDateRange] = useState<[Date | null, Date | null]>([null, null]);

    const selectedGroup = filterGroups.find((g) => g.name === selectedView);
    const isDateRange = selectedGroup?.multiple;

    // Create maxDate set to end of today to ensure today is selectable
    const maxDate = new Date();
    maxDate.setHours(23, 59, 59, 999);

    // Use local state for immediate feedback, fall back to dateRange
    const effectiveDateRange: [Date | null, Date | null] = [
        localDateRange[0] || dateRange[0],
        localDateRange[1] || dateRange[1],
    ];

    const handleDateChange = (value: Value) => {
        if (isDateRange) {
            // Handle date range selection
            if (Array.isArray(value)) {
                // Update local state immediately for visual feedback
                setLocalDateRange([value[0], value[1]]);
                // Also update the main dateRange state
                setDateRange([value[0], value[1]]);
            } else {
                // Single date in range mode
                setLocalDateRange([value, null]);
                setDateRange([value, null]);
            }
        } else {
            // Handle single date selection
            const date = Array.isArray(value) ? value[0] : value;
            setSelectedDate(date || undefined);
            if (date) {
                // Set date to start of day (00:00)
                const selectedDateStart = new Date(date);
                selectedDateStart.setHours(0, 0, 0, 0);

                setFilters([
                    ...filters,
                    {
                        name: selectedView || '',
                        placeholder: selectedGroup?.placeholder,
                        value: [
                            {
                                value: selectedDateStart.toISOString(),
                                label: fullDate(format, selectedDateStart),
                            },
                        ],
                        type: selectedGroup?.type || 'date',
                        multiple: selectedGroup?.multiple || false,
                    } as Filter,
                ]);

                handleClose();
            }
        }
    };

    const handleApplyDateRange = () => {
        if (dateRange[0]) {
            const startDate = new Date(dateRange[0]);
            const endDate = dateRange[1] ? new Date(dateRange[1]) : new Date(dateRange[0]);

            // Set start date to beginning of day
            startDate.setHours(0, 0, 0, 0);
            // Set end date to end of day
            endDate.setHours(23, 59, 59, 999);

            const filterValue = [];
            filterValue.push({
                value: startDate.toISOString(),
                label: fullDate(format, startDate),
            });

            if (dateRange[1] && dateRange[0].getTime() !== dateRange[1].getTime()) {
                filterValue.push({
                    value: endDate.toISOString(),
                    label: fullDate(format, endDate),
                });
            }

            setFilters([
                ...filters,
                {
                    name: selectedView || '',
                    placeholder: selectedGroup?.placeholder,
                    value: filterValue,
                    type: selectedGroup?.type || 'date',
                    multiple: selectedGroup?.multiple || false,
                } as Filter,
            ]);

            handleClose();
        }
    };

    const getDisplayText = () => {
        if (isDateRange) {
            if (effectiveDateRange[0] && effectiveDateRange[1]) {
                return (
                    <span className="flex items-center gap-2">
                        <span className="text-xs text-muted">{t('filter.from')}</span>
                        <span className="text-xs font-medium">{fullDate(format, effectiveDateRange[0])}</span>
                        <span className="text-xs text-muted">{t('filter.to')}</span>
                        <span className="text-xs font-medium">{fullDate(format, effectiveDateRange[1])}</span>
                    </span>
                );
            } else if (effectiveDateRange[0]) {
                return (
                    <span className="flex items-center gap-2">
                        <span className="text-xs text-muted">{t('filter.from')}</span>
                        <span className="text-xs font-medium">{fullDate(format, effectiveDateRange[0])}</span>
                        <span className="text-xs text-muted">{t('filter.selectEndDate')}</span>
                    </span>
                );
            } else {
                return (
                    <span className="text-muted text-xs">
                        {selectedGroup?.placeholder ||
                            selectedGroup?.name ||
                            selectedView ||
                            t('filter.selectDateRange')}
                    </span>
                );
            }
        } else {
            return selectedDate ? fullDate(format, selectedDate) : t('filter.pickDate');
        }
    };

    return (
        <div className="p-2">
            {isDateRange ? (
                <>
                    <div>{getDisplayText()}</div>
                    <div className="calendar-wrapper">
                        <style>{calendarStyles}</style>
                        <Calendar
                            locale={calendarLocale(format.language)}
                            key={`${effectiveDateRange[0]?.getTime()}-${effectiveDateRange[1]?.getTime()}`}
                            value={effectiveDateRange}
                            onChange={handleDateChange}
                            selectRange={true}
                            returnValue="range"
                            maxDate={maxDate}
                            className="mb-2 border-0"
                            tileClassName={({ date, view }) => {
                                if (view === 'month') {
                                    const currentDate = date.getTime();
                                    const today = new Date();
                                    today.setHours(23, 59, 59, 999);

                                    // Check if date is disabled (future date)
                                    if (currentDate > today.getTime()) {
                                        return 'text-muted/20 cursor-not-allowed';
                                    }

                                    // Handle selected date styling
                                    if (effectiveDateRange[0]) {
                                        const startDate = effectiveDateRange[0].getTime();

                                        if (effectiveDateRange[1]) {
                                            // Both dates selected
                                            const endDate = effectiveDateRange[1].getTime();

                                            if (currentDate === startDate) {
                                                return 'bg-primary text-primary-foreground rounded-s-md font-semibold';
                                            }
                                            if (currentDate === endDate) {
                                                return 'bg-primary text-primary-foreground rounded-e-md font-semibold';
                                            }
                                            if (currentDate > startDate && currentDate < endDate) {
                                                return 'bg-info text-info font-medium';
                                            }
                                        } else {
                                            // Only start date selected
                                            if (currentDate === startDate) {
                                                return 'bg-primary text-primary-foreground rounded-md font-semibold';
                                            }
                                        }
                                    }
                                }
                                return '';
                            }}
                        />
                    </div>
                    <div className="border-t pt-2">
                        <div className="flex gap-2 justify-end">
                            <Button variant="ghost" size="sm" onClick={handleClose}>
                                {t('modal.cancel')}
                            </Button>
                            <Button size="sm" onClick={handleApplyDateRange} disabled={!effectiveDateRange[0]}>
                                {t('filter.apply')}
                            </Button>
                        </div>
                    </div>
                </>
            ) : (
                <div className="calendar-wrapper">
                    <style>{calendarStyles}</style>
                    <Calendar
                        locale={calendarLocale(format.language)}
                        value={selectedDate}
                        onChange={handleDateChange}
                        selectRange={false}
                        maxDate={maxDate}
                        className="mb-2 border-0"
                        tileClassName={({ date, view }) => {
                            if (view === 'month') {
                                const currentDate = date.getTime();
                                const today = new Date();
                                today.setHours(23, 59, 59, 999);

                                // Check if date is disabled (future date)
                                if (currentDate > today.getTime()) {
                                    return 'text-muted/20 cursor-not-allowed';
                                }

                                // Handle selected date styling
                                if (selectedDate && currentDate === selectedDate.getTime()) {
                                    return 'bg-primary text-primary-foreground rounded-md font-semibold';
                                }
                            }
                            return '';
                        }}
                    />
                </div>
            )}
        </div>
    );
}
