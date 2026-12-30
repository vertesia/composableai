import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../i18n/index.js';
import { type DateText, useDateText } from './useDateText.js';

function dateText(language: string): DateText {
    localStorage.setItem('vertesia-ui-language', language);
    let text!: DateText;
    function Probe() {
        text = useDateText();
        return null;
    }
    render(
        <LanguageProvider>
            <Probe />
        </LanguageProvider>,
    );
    return text;
}

const now = new Date(2026, 0, 3, 0, 30);
// 35 hours earlier: two days ago on the calendar.
const earlier = new Date(2026, 0, 1, 13, 30);

describe('useDateText', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now, toFake: ['Date'] });
    });
    afterEach(() => {
        vi.useRealTimers();
        localStorage.clear();
    });

    it('writes English as dayjs does', () => {
        const text = dateText('en');
        expect(text.fromNow(earlier)).toBe('a day ago');
        expect(text.toNow(earlier)).toBe('in a day');
        expect(text.format(earlier, 'LLL')).toBe('January 1, 2026 1:30 PM');
        expect(text.format('2026-01-05', 'YYYY-MM-DD')).toBe('2026-01-05');
    });

    it('writes the other languages, and does not call "yesterday" what only is a day ago', () => {
        const text = dateText('fr');
        expect(text.fromNow(earlier)).toBe('il y a 1 jour');
        expect(text.toNow(earlier)).toBe('dans 1 jour');
        expect(text.format(earlier, 'LLL')).toBe('1 janvier 2026 à 13:30');
        expect(text.format(earlier, 'YYYY-MM-DD')).toBe('2026-01-01');
    });
});
