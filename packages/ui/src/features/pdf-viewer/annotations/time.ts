import { createContext } from 'react';
import { formatDuration } from '../../media-viewer/formats.js';

/** The player of the video or the sound that the annotations are on, for the forms of their times. */
export const PlayerContext = createContext<{ getTime: () => number } | undefined>(undefined);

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

/** Reads `1:02:03.5`, `1:02.5` or `62.5`. */
export function parseTime(text: string): number | undefined {
    const match = /^(?:(?:(\d{1,4}):)?(\d{1,2}):)?(\d{1,6}(?:[.,]\d{1,6})?)$/.exec(text.trim());
    if (!match) return undefined;
    const [, hours = '0', minutes = '0', seconds] = match;
    return roundTime(Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds.replace(',', '.')));
}
