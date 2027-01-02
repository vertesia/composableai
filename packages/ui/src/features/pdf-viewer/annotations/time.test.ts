import { expect, it } from 'vitest';
import { formatShortTime, formatTime, parseTime } from './time.js';

it('writes a time that is read back', () => {
    for (const [seconds, text] of [
        [0, '0:00'],
        [12.3, '0:12.3'],
        [62.045, '1:02.045'],
        [3723.5, '1:02:03.5'],
        [59.9996, '1:00'],
    ] as const) {
        expect(formatTime(seconds)).toBe(text);
        expect(parseTime(text)).toBeCloseTo(seconds, 3);
    }
});

it('is short in a list, and never later than the time', () => {
    expect([12.39, 8.2, 16.1, 4.35, 0.999].map(formatShortTime)).toEqual([
        '0:12.3',
        '0:08.2',
        '0:16.1',
        '0:04.3',
        '0:00.9',
    ]);
});

it('reads what a person types, and nothing else', () => {
    expect([' 75 ', '75,5', '1:5', '0:1:2'].map(parseTime)).toEqual([75, 75.5, 65, 62]);
    // With the digits of a Japanese, an Arabic and a Persian keyboard.
    expect(['１：０２．５', '١:٠٢٫٥', '۱:۰۲٫۵'].map(parseTime)).toEqual([62.5, 62.5, 62.5]);
    for (const text of ['', 'abc', '-1', '1:', '1:2:3:4', '1e3']) expect(parseTime(text)).toBeUndefined();
});
