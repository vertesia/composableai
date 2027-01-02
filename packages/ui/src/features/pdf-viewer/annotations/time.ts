import { createContext } from 'react';
import { formatDuration } from '../../media-viewer/formats.js';

/** The player of the video or the sound that the annotations are on, for the forms of their times. */
export const PlayerContext = createContext<
    { getTime: () => number /** When it is known, to the millisecond. */; duration?: number } | undefined
>(undefined);

/** To the millisecond: less than the time between two pictures of a video. */
export const roundTime = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** A time as `1:02.5`. It is read back to the same millisecond. */
export function formatTime(seconds: number): string {
    const milliseconds = Math.round(seconds * 1000);
    const fraction = String(milliseconds % 1000)
        .padStart(3, '0')
        .replace(/0+$/, '');
    return `${formatDuration(Math.floor(milliseconds / 1000))}${fraction && `.${fraction}`}`;
}

/** As in a list: to a tenth of a second. */
export const formatShortTime = (seconds: number) => formatTime(Math.floor(roundTime(seconds) * 10 + 1e-6) / 10);

/** As the keyboards of some languages write them: full-width ones, and those of Arabic and Persian. */
const toLatin = (text: string) =>
    text
        .normalize('NFKC')
        .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) & 0xf))
        .replace('\u066b', '.');

/** Reads `1:02:03.5`, `1:02.5` or `62.5`. */
export function parseTime(text: string): number | undefined {
    const match = /^(?:(?:(\d{1,4}):)?(\d{1,2}):)?(\d{1,6}(?:[.,]\d{1,6})?)$/.exec(toLatin(text).trim());
    if (!match) return undefined;
    const [, hours = '0', minutes = '0', seconds] = match;
    return roundTime(Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds.replace(',', '.')));
}
