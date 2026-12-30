/** Regions that change more than the formats: the script of the text, or the calendar (Hijri, over Gregorian months). */
const OTHER_WRITING = new Set(['zh-TW', 'zh-HK', 'zh-MO', 'ar-SA']);

/**
 * The language with the region of the browser, when the browser has the same language: a user in the United Kingdom who
 * reads English gets the dates, the clock, the calendars and the numbers of the United Kingdom.
 */
export function withRegion(language: string): string {
    const languages = typeof navigator === 'undefined' ? [] : (navigator.languages ?? []);
    const isRegion = new RegExp(`^${language}-(?:[A-Z]{2}|\\d{3})$`);
    return languages.find((candidate) => isRegion.test(candidate) && !OTHER_WRITING.has(candidate)) ?? language;
}
