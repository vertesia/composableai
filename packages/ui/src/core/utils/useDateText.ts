import { useLocaleFormat } from '@vertesia/ui/i18n';
import { useMemo } from 'react';
import dayjs from './dayjs.js';

type DateValue = string | number | Date;

/** The formats of dayjs that a locale decides. The others, such as `YYYY-MM-DD`, say themselves how the date reads. */
const LOCALIZED_FORMATS: Record<string, Intl.DateTimeFormatOptions> = {
    LT: { timeStyle: 'short' },
    LTS: { timeStyle: 'medium' },
    L: { dateStyle: 'short' },
    LL: { dateStyle: 'long' },
    LLL: { dateStyle: 'long', timeStyle: 'short' },
    LLLL: { dateStyle: 'full', timeStyle: 'short' },
    l: { dateStyle: 'short' },
    ll: { dateStyle: 'medium' },
    lll: { dateStyle: 'medium', timeStyle: 'short' },
    llll: { dateStyle: 'full', timeStyle: 'short' },
};

export interface DateText {
    /** "3 hours ago" */
    fromNow: (date: DateValue) => string;
    /** Seen from the date: "in 3 hours" for 3 hours ago. */
    toNow: (date: DateValue) => string;
    /** A format of dayjs: `LLL` reads "January 5, 2026 3:04 PM". */
    format: (date: DateValue, pattern?: string) => string;
}

/** Dates as the lists show them, in the language of the interface. dayjs writes the English ones, `Intl` the others. */
export function useDateText(): DateText {
    const { language, formatDateTime, formatRelativeTime } = useLocaleFormat();
    return useMemo<DateText>(() => {
        if (language === 'en') {
            return {
                fromNow: (date) => dayjs(date).fromNow(),
                toNow: (date) => dayjs(date).toNow(),
                format: (date, pattern) => dayjs(date).format(pattern),
            };
        }
        // In numbers: "yesterday" depends on the hour of the day, not only on the time that has passed.
        const elapsed: Intl.RelativeTimeFormatOptions = { numeric: 'always' };
        return {
            fromNow: (date) => formatRelativeTime(date, elapsed),
            toNow: (date) => formatRelativeTime(2 * Date.now() - dayjs(date).valueOf(), elapsed),
            format: (date, pattern) => {
                const options = pattern ? LOCALIZED_FORMATS[pattern] : undefined;
                return options ? formatDateTime(date, options) : dayjs(date).format(pattern);
            },
        };
    }, [language, formatDateTime, formatRelativeTime]);
}
