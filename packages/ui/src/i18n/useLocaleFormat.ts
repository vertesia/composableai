import { useMemo } from 'react';
import { useLanguage } from './LanguageProvider.js';
import { withRegion } from './region.js';

type DateInput = Date | string | number | null | undefined;

function toDate(input: DateInput): Date | null {
    if (input == null) return null;
    // A day without a time is that day where the user is. `Date` takes it as midnight UTC: the day before, in America.
    const isDay = typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input);
    const d = input instanceof Date ? input : new Date(isDay ? `${input}T00:00` : input);
    return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Locale-aware formatters bound to the active language. Use these instead of
 * `.toLocaleString()` / `.toLocaleDateString()` so dates and numbers respect
 * the user's chosen UI language (and switch between Latin/Arabic-Indic
 * numerals, 12h/24h clocks, day/month ordering, etc.) rather than picking up
 * whatever the browser default happens to be.
 *
 * All formatters return `'—'` for null / undefined / invalid inputs.
 */
export interface LocaleFormat {
    /** Active language code (e.g. `'en'`, `'ar'`, `'zh-TW'`). */
    language: string;
    /** Date only, locale-appropriate short form by default. */
    formatDate: (date: DateInput, options?: Intl.DateTimeFormatOptions) => string;
    /** Date + time, short forms by default. */
    formatDateTime: (date: DateInput, options?: Intl.DateTimeFormatOptions) => string;
    /** Time only, short form by default. */
    formatTime: (date: DateInput, options?: Intl.DateTimeFormatOptions) => string;
    /** Number, with locale-appropriate digits, separators, and grouping. */
    formatNumber: (value: number | null | undefined, options?: Intl.NumberFormatOptions) => string;
    /** Relative time like "in 2 hours" or "yesterday". */
    formatRelativeTime: (date: DateInput, options?: Intl.RelativeTimeFormatOptions) => string;
    /** List of strings, locale-appropriate conjunction ("a, b, and c"). */
    formatList: (items: string[], options?: Intl.ListFormatOptions) => string;
}

/** The date and time in digits with the seconds, as `toLocaleString` writes them. */
export const NUMERIC_DATE_TIME: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
};

const PLACEHOLDER = '—';

const RELATIVE_UNITS: { unit: Intl.RelativeTimeFormatUnit; seconds: number }[] = [
    { unit: 'year', seconds: 31536000 },
    { unit: 'month', seconds: 2628000 },
    { unit: 'week', seconds: 604800 },
    { unit: 'day', seconds: 86400 },
    { unit: 'hour', seconds: 3600 },
    { unit: 'minute', seconds: 60 },
    { unit: 'second', seconds: 1 },
];

// dateStyle: 'long' so each locale shows its native flavor — Japanese gets 年月日 markers, English gets
// "May 11, 2026", Arabic gets month names, etc. The 'short' style is too aggressively numeric (it renders Japanese
// as "2026/05/11", which is correct per CLDR but doesn't feel localized to users). Call sites that want compact
// numeric output can pass `{ dateStyle: 'short' }` explicitly.
const DATE: Intl.DateTimeFormatOptions = { dateStyle: 'long' };
const DATE_TIME: Intl.DateTimeFormatOptions = { dateStyle: 'long', timeStyle: 'short' };
const TIME: Intl.DateTimeFormatOptions = { timeStyle: 'short' };

export function useLocaleFormat(): LocaleFormat {
    const { language } = useLanguage();

    return useMemo<LocaleFormat>(() => {
        const locale = withRegion(language);
        // The `Intl` objects are made when a text is written: a table has this hook in each cell, and may not use it.
        const writeDate = (date: DateInput, options: Intl.DateTimeFormatOptions) => {
            const d = toDate(date);
            return d ? new Intl.DateTimeFormat(locale, options).format(d) : PLACEHOLDER;
        };
        return {
            language,
            formatDate: (date, options = DATE) => writeDate(date, options),
            formatDateTime: (date, options = DATE_TIME) => writeDate(date, options),
            formatTime: (date, options = TIME) => writeDate(date, options),
            formatNumber: (value, options) => {
                if (value == null || Number.isNaN(value)) return PLACEHOLDER;
                return new Intl.NumberFormat(locale, options).format(value);
            },
            formatRelativeTime: (date, options = { numeric: 'auto' }) => {
                const d = toDate(date);
                if (!d) return PLACEHOLDER;
                const diffSeconds = (d.getTime() - Date.now()) / 1000;
                const abs = Math.abs(diffSeconds);
                const { unit, seconds } =
                    RELATIVE_UNITS.find((u) => abs >= u.seconds) ?? RELATIVE_UNITS[RELATIVE_UNITS.length - 1];
                return new Intl.RelativeTimeFormat(locale, options).format(Math.round(diffSeconds / seconds), unit);
            },
            formatList: (items, options) => {
                const filtered = items.filter((v) => v != null && v !== '');
                return filtered.length === 0 ? '' : new Intl.ListFormat(locale, options).format(filtered);
            },
        };
    }, [language]);
}
