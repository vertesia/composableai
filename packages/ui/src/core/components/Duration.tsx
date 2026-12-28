/**
 * Seconds as a clock reading: "0:06", "3:47", "1:02:15" (hours only from an hour). Rounded to the
 * second. Undefined for a missing, negative or non-finite value, so callers can skip the display.
 */
export function formatDuration(seconds: unknown): string | undefined {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return undefined;
    const total = Math.round(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Seconds as an ISO 8601 duration ("PT6.445S", "PT1H2M15S"), the machine-readable form of `<time>`. */
export function toIsoDuration(seconds: number): string {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.round((seconds % 60) * 1000) / 1000;
    return `PT${h ? `${h}H` : ''}${m ? `${m}M` : ''}${s || (!h && !m) ? `${s}S` : ''}`;
}

interface DurationProps {
    /** The duration, in seconds. */
    seconds: number;
}

/**
 * A duration, shown as a clock reading ("3:47") in a `<time>` element whose `dateTime` holds the exact
 * ISO 8601 value, so assistive technologies and machines read the precise duration.
 * Renders nothing for an invalid value.
 */
export function Duration({ seconds }: DurationProps) {
    const text = formatDuration(seconds);
    if (!text) return null;
    return (
        <time dateTime={toIsoDuration(seconds)} className="tabular-nums">
            {text}
        </time>
    );
}
