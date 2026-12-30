import { type LocaleFormat, withRegion } from '@vertesia/ui/i18n';

/**
 * Leaves out the count a facet's label renderer writes (marked `data-facet-count`): a button or a chip says the
 * value, the list of values gives the counts.
 */
export const HIDE_FACET_COUNT = '[&_[data-facet-count]]:hidden';

/** The language of our calendars: the region decides the first day of the week. */
export function calendarLocale(language: string): string {
    const locale = withRegion(language);
    if (locale === 'en') return 'en-US';
    if (locale === 'pt') return 'pt-BR';
    return locale;
}

/** A day in full, as a date filter shows it ("January 05, 2026"). */
export function fullDate({ language, formatDate }: LocaleFormat, date: Date): string {
    return formatDate(date, { year: 'numeric', month: 'long', day: language === 'en' ? '2-digit' : 'numeric' });
}

/** A facet value's label as a button or a chip writes it: without the count of the facet ("completed (12)" → "completed"). */
export function withoutFacetCount<T>(label: T): T | string {
    return typeof label === 'string' ? label.replace(/\(\d+\)$/, '').trim() : label;
}
